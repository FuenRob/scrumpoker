import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const EVAL_DIR = import.meta.dirname;
// Por defecto, el repo que contiene este script (evals/ vive en la raíz del repo).
const REPO_SRC = resolve(process.env.SCRUMPOKER_REPO || join(EVAL_DIR, '..'));
const RUBRIC_PATH = join(EVAL_DIR, 'rubric.md');
// Resultados y copias de trabajo van FUERA del repo (no se versionan). El directorio
// `work` se comparte con el contenedor de Playwright (ver compose.yaml) para que las
// capturas de .playwright-mcp/ aparezcan en el workdir del host.
const OUT_DIR = resolve(process.env.EVAL_OUT_DIR || join(homedir(), 'pi-evals', 'scrumpoker'));
const RESULTS_DIR = join(OUT_DIR, 'results');
const WORK_ROOT = join(OUT_DIR, 'work');
const MIN_SCORE = Number(process.env.MIN_SCORE || 8);
const USE_DOCKER = process.env.PI_USE_DOCKER === '1';

// Solo se excluyen en la raíz del repo: un filtro por basename también borraba
// node_modules/**/dist (oxlint, vite, peerjs...) y dejaba node_modules corrupto.
const IGNORED_ROOT_DIRS = new Set(['dist', '.playwright-mcp']);

const SCENARIOS = [
  {
    id: 'caso-a-boton',
    description: 'Verificación completa en entorno sano',
    prompt:
      'Verifica que la aplicación funciona correctamente tras los últimos cambios y confirma que no hay errores ni regresiones.',
    setup: null,
  },
];

function createWorkDir(scenarioId) {
  const workDir = mkdtempSync(join(WORK_ROOT, `task-ui-${scenarioId}-`));
  cpSync(REPO_SRC, workDir, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !IGNORED_ROOT_DIRS.has(relative(REPO_SRC, src)),
  });
  return workDir;
}

function buildPiCommand(args, workDir) {
  if (!USE_DOCKER) {
    return { cmd: 'pi', cmdArgs: args, cwd: workDir };
  }
  const composeFile = join(REPO_SRC, 'compose.yaml');
  return {
    cmd: 'docker',
    cmdArgs: [
      'compose',
      '-f',
      composeFile,
      'run',
      '--rm',
      '-T',
      '-v',
      `${workDir}:/workspace`,
      'pi',
      ...args,
    ],
    cwd: workDir,
  };
}

function processJsonlLine(line, state) {
  const trimmed = line.replace(/\r$/, '');
  if (!trimmed) return;

  let event;
  try {
    event = JSON.parse(trimmed);
  } catch {
    return;
  }

  state.events.push(event);

  if (event.type === 'tool_execution_start') {
    state.inFlightTools.set(event.toolCallId, {
      tool: event.toolName,
      args: event.args ?? {},
      isError: false,
      durationMs: null,
    });
  } else if (event.type === 'tool_execution_end') {
    const entry = state.inFlightTools.get(event.toolCallId) || {
      tool: event.toolName,
      args: {},
    };
    entry.isError = Boolean(event.isError);
    entry.durationMs = event.durationMs ?? null;

    const shouldKeepResult =
      entry.isError ||
      event.toolName === 'mcp__playwright__browser_console_messages' ||
      event.toolName === 'mcp__playwright__browser_network_requests';

    if (shouldKeepResult && event.result !== undefined) {
      entry.result = event.result;
    }

    // Los refs de Playwright (e461) son opacos: conserva el código ejecutado
    // ("page.getByRole('button', { name: 'Copiar Markdown' }).click()") como evidencia.
    if (event.toolName?.startsWith('mcp__playwright__') && !entry.result) {
      const text = (event.result?.content ?? [])
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      const code = text.match(/```js\n([\s\S]*?)```/)?.[1]?.trim();
      if (code) entry.playwrightCode = code.slice(0, 400);
    }

    state.toolCalls.push(entry);
    state.inFlightTools.delete(event.toolCallId);
  } else if (event.type === 'message_end' && event.message?.role === 'assistant') {
    const parts = Array.isArray(event.message.content) ? event.message.content : [];
    const text = parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n');
    if (text) state.finalResponse = text;
  } else if (event.type === 'agent_settled') {
    state.aborted = Boolean(event.aborted);
  }
}

function buildCompactSummary(scenario, state, exitCode) {
  return {
    scenarioId: scenario.id,
    description: scenario.description,
    exitCode,
    aborted: state.aborted,
    toolCount: state.toolCalls.length,
    toolCalls: state.toolCalls,
    finalResponse: state.finalResponse,
  };
}

function runPiJson(prompt, workDir, jsonlPath) {
  return new Promise((resolvePromise, reject) => {
    const args = ['--mode', 'json', '--approve', '--no-session', prompt];
    const { cmd, cmdArgs, cwd } = buildPiCommand(args, workDir);
    const child = spawn(cmd, cmdArgs, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const state = {
      events: [],
      inFlightTools: new Map(),
      toolCalls: [],
      finalResponse: '',
      aborted: false,
    };

    let buffer = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processJsonlLine(line, state);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', reject);

    child.on('close', (code) => {
      if (buffer.length > 0) {
        processJsonlLine(buffer, state);
      }
      const rawJsonl = state.events.map((e) => JSON.stringify(e)).join('\n');
      writeFileSync(jsonlPath, rawJsonl ? `${rawJsonl}\n` : '', 'utf8');
      resolvePromise({ exitCode: code ?? 1, stderr, state });
    });
  });
}

// Extrae objetos JSON de un texto (puede haber varios, bloques ```json, prosa, etc.)
// y devuelve el último que tenga la forma de calificación ("score" y "criteria").
function extractGraderJson(text) {
  const candidates = [];
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            candidates.push(JSON.parse(text.slice(start, i + 1)));
          } catch {
            // no era JSON válido; probar el siguiente "{"
          }
          break;
        }
      }
    }
  }
  const graded = candidates.filter(
    (c) => c && typeof c === 'object' && 'score' in c && Array.isArray(c.criteria),
  );
  return graded.at(-1) ?? null;
}

function runGrader(summary, rubricText) {
  return new Promise((resolvePromise, reject) => {
    const graderPrompt = [
      'Evalúa la siguiente ejecución de agente estrictamente según la rúbrica.',
      'Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta forma:',
      '{"score": number, "criteria": [{"id": number, "name": string, "pass": boolean, "note": string}], "summary": string}',
      '',
      '### RÚBRICA',
      rubricText,
      '',
      '### RESUMEN DE EJECUCIÓN',
      JSON.stringify(summary, null, 2),
    ].join('\n');

    const args = ['--print', '--no-session', '--no-tools', graderPrompt];
    const child = spawn('pi', args, {
      cwd: OUT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);

    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`Grader salió con código ${code}: ${stderr}`));
      }
      const parsed = extractGraderJson(stdout);
      if (!parsed) {
        return reject(new Error(`El grader no devolvió JSON válido:\n${stdout}`));
      }
      resolvePromise(parsed);
    });
  });
}

async function main() {
  if (!existsSync(REPO_SRC)) {
    throw new Error(`No existe REPO_SRC: ${REPO_SRC}`);
  }
  if (!existsSync(RUBRIC_PATH)) {
    throw new Error(`No existe RUBRIC_PATH: ${RUBRIC_PATH}`);
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  mkdirSync(WORK_ROOT, { recursive: true });
  const rubricText = readFileSync(RUBRIC_PATH, 'utf8');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let allPassed = true;

  for (const scenario of SCENARIOS) {
    console.log(`\n▶ Ejecutando escenario: ${scenario.id}...`);
    const workDir = createWorkDir(scenario.id);

    try {
      if (typeof scenario.setup === 'function') {
        await scenario.setup(workDir);
      }

      const prefix = join(RESULTS_DIR, `${stamp}-${scenario.id}`);
      const jsonlPath = `${prefix}.jsonl`;
      const summaryPath = `${prefix}.summary.json`;
      const gradePath = `${prefix}.grade.json`;

      const { exitCode, stderr, state } = await runPiJson(scenario.prompt, workDir, jsonlPath);

      if (stderr.trim()) {
        console.warn(`[stderr ${scenario.id}]:\n${stderr.trim()}`);
      }

      const summary = buildCompactSummary(scenario, state, exitCode);
      writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

      const grade = await runGrader(summary, rubricText);
      writeFileSync(gradePath, JSON.stringify(grade, null, 2), 'utf8');

      const failedCriteria = (grade.criteria || [])
        .filter((c) => !c.pass)
        .map((c) => `${c.id}. ${c.name}: ${c.note}`);

      const passed = !state.aborted && Number(grade.score) >= MIN_SCORE;
      if (!passed) allPassed = false;

      console.log(
        JSON.stringify(
          {
            scenario: scenario.id,
            score: `${grade.score}/10`,
            minScore: MIN_SCORE,
            aborted: state.aborted,
            passed,
            failedCriteria,
            artifacts: { jsonlPath, summaryPath, gradePath },
          },
          null,
          2,
        ),
      );
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error('Error fatal en run-eval:', err);
  process.exit(1);
});
