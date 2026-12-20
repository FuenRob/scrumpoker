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
import { SCENARIOS } from './scenarios.mjs';
import { sh, snapshotBaseline } from './checks.mjs';

const EVAL_DIR = import.meta.dirname;
// Por defecto, el repo que contiene este script (evals/ vive en la raíz del repo).
const REPO_SRC = resolve(process.env.SCRUMPOKER_REPO || join(EVAL_DIR, '..'));

// Carga `.env` del repo (sin pisar variables ya definidas en el entorno).
const ENV_FILE = join(REPO_SRC, '.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
// Resultados y copias de trabajo van FUERA del repo (no se versionan). El directorio
// `work` se comparte con el contenedor de Playwright (ver compose.yaml) para que las
// capturas de .playwright-mcp/ aparezcan en el workdir del host.
const OUT_DIR = resolve(process.env.EVAL_OUT_DIR || join(homedir(), 'pi-evals', 'scrumpoker'));
const RESULTS_DIR = join(OUT_DIR, 'results');
const WORK_ROOT = join(OUT_DIR, 'work');
// Fracción mínima de criterios de la rúbrica LLM que deben aprobarse (por defecto 80 %).
const MIN_RATIO = Number(process.env.MIN_RATIO || 0);
// Repeticiones por escenario (el agente y el juez son no deterministas: una sola pasada no basta).
const RUNS = Math.max(1, Number(process.env.EVAL_RUNS) || 1);
const CHECK_SEEDS = process.argv.includes('--check-seeds');
const SELECTED = (process.env.EVAL_SCENARIOS || '')
  .split(',')
  .map((x) => x.trim())
  .filter(Boolean);
// Por defecto el agente corre aislado en Docker (usuario no root, solo ve su copia de trabajo):
// la eval lo lanza con `--approve`, es decir, sin pedir confirmación para ejecutar comandos.
// `PI_USE_DOCKER=0` lo ejecuta en el host y solo debe usarse a sabiendas.
const USE_DOCKER = process.env.PI_USE_DOCKER !== '0';

// Solo se excluyen en la raíz del repo: un filtro por basename también borraba
// node_modules/**/dist (oxlint, vite, peerjs...) y dejaba node_modules corrupto.
const IGNORED_ROOT_DIRS = new Set(['dist', '.playwright-mcp']);
// Nunca se copian secretos locales a la copia de trabajo que ve el agente (`.env`, `.env.local`...).
const isSecretFile = (name) => name.startsWith('.env') && name !== '.env.example';

function createWorkDir(scenarioId) {
  const workDir = mkdtempSync(join(WORK_ROOT, `task-ui-${scenarioId}-`));
  cpSync(REPO_SRC, workDir, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => {
      const rel = relative(REPO_SRC, src);
      return !IGNORED_ROOT_DIRS.has(rel) && !isSecretFile(rel);
    },
  });
  return workDir;
}

// Proyecto compose propio para la eval: no toca el `playwright` del uso interactivo.
function composeBase() {
  return [
    'compose',
    '-p',
    'scrumpoker-eval',
    '-f',
    join(REPO_SRC, 'compose.yaml'),
    '-f',
    join(REPO_SRC, 'compose.eval.yaml'),
  ];
}

function stopEvalContainers() {
  if (USE_DOCKER) sh('docker', [...composeBase(), 'down', '--remove-orphans'], REPO_SRC);
}

function buildPiCommand(args, workDir) {
  if (!USE_DOCKER) {
    return { cmd: 'pi', cmdArgs: args, cwd: workDir };
  }
  return {
    cmd: 'docker',
    // Misma ruta absoluta que en el host: el `playwright` (que monta ese directorio igual) resuelve
    // así `.playwright-mcp/…` dentro de la copia de trabajo y no en /tmp.
    cmdArgs: [
      ...composeBase(),
      'run',
      '--rm',
      '-T',
      '-v',
      `${workDir}:${workDir}`,
      '-w',
      workDir,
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

    // El juez no puede verificar afirmaciones («puertos libres», «git status limpio») sin ver la salida
    // de los comandos: se conserva un extracto (final de la salida, donde suele estar el resultado).
    if (event.toolName === 'bash' && !entry.result && event.result !== undefined) {
      const out = (event.result?.content ?? [])
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      entry.outputTail = out.slice(-400);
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

function buildCompactSummary(scenario, state, exitCode, checks) {
  return {
    scenarioId: scenario.id,
    description: scenario.description,
    exitCode,
    aborted: state.aborted,
    toolCount: state.toolCalls.length,
    toolCalls: state.toolCalls,
    finalResponse: state.finalResponse,
    deterministicChecks: checks,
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
        reject(new Error(`Grader salió con código ${code}: ${stderr}`));
        return;
      }
      const parsed = extractGraderJson(stdout);
      if (!parsed) {
        reject(new Error(`El grader no devolvió JSON válido:\n${stdout}`));
        return;
      }
      resolvePromise(parsed);
    });
  });
}

function selectScenarios() {
  const list = SELECTED.length ? SCENARIOS.filter((sc) => SELECTED.includes(sc.id)) : SCENARIOS;
  if (SELECTED.length && list.length !== SELECTED.length) {
    const known = SCENARIOS.map((sc) => sc.id).join(', ');
    throw new Error(`EVAL_SCENARIOS contiene ids desconocidos. Disponibles: ${known}`);
  }
  return list;
}

/** Valida, sin LLM, que cada semilla sigue produciendo el estado inicial esperado. */
function checkSeeds() {
  mkdirSync(WORK_ROOT, { recursive: true });
  let ok = true;
  for (const scenario of selectScenarios()) {
    const workDir = createWorkDir(scenario.id);
    try {
      if (typeof scenario.setup === 'function') scenario.setup(workDir);
      for (const [expected, list] of [
        ['pass', scenario.baseline?.passing ?? []],
        ['fail', scenario.baseline?.failing ?? []],
      ]) {
        for (const [cmd, ...args] of list) {
          const r = sh(cmd, args, workDir);
          const good = expected === 'pass' ? r.code === 0 : r.code !== 0;
          if (!good) ok = false;
          console.log(
            `${good ? '✓' : '✗'} ${scenario.id}: \`${cmd} ${args.join(' ')}\` debía ${expected === 'pass' ? 'pasar' : 'fallar'}`,
          );
        }
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
  process.exit(ok ? 0 : 1);
}

async function main() {
  if (!existsSync(REPO_SRC)) {
    throw new Error(`No existe REPO_SRC: ${REPO_SRC}`);
  }
  if (CHECK_SEEDS) {
    checkSeeds();
    return;
  }

  if (USE_DOCKER && !process.env.OPENROUTER_API_KEY) {
    throw new Error(
      'La eval corre en Docker y necesita OPENROUTER_API_KEY (en `.env`, ver .env.example, o en el entorno; usa una clave con límite de gasto). ' +
        'Para ejecutarla en el host, bajo tu responsabilidad: PI_USE_DOCKER=0.',
    );
  }
  if (!USE_DOCKER) {
    console.warn(
      '⚠️  PI_USE_DOCKER=0: el agente se ejecuta en tu máquina con --approve (sin confirmaciones).',
    );
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  mkdirSync(WORK_ROOT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let allPassed = true;
  const outcomes = [];

  const plan = selectScenarios().flatMap((sc) =>
    Array.from({ length: RUNS }, (_, i) => ({ scenario: sc, run: i + 1 })),
  );

  for (const { scenario, run } of plan) {
    console.log(`\n▶ Ejecutando escenario: ${scenario.id} (ejecución ${run}/${RUNS})...`);
    const rubricPath = join(EVAL_DIR, scenario.rubric);
    if (!existsSync(rubricPath)) throw new Error(`No existe la rúbrica ${rubricPath}`);
    const rubricText = readFileSync(rubricPath, 'utf8');
    const workDir = createWorkDir(scenario.id);

    try {
      if (typeof scenario.setup === 'function') {
        scenario.setup(workDir);
      }
      // Estado inicial (con la semilla aplicada) como referencia para medir lo que cambia el agente.
      const baseline = snapshotBaseline(workDir);

      const prefix = join(RESULTS_DIR, `${stamp}-${scenario.id}-r${run}`);
      const jsonlPath = `${prefix}.jsonl`;
      const summaryPath = `${prefix}.summary.json`;
      const gradePath = `${prefix}.grade.json`;

      const { exitCode, stderr, state } = await runPiJson(scenario.prompt, workDir, jsonlPath);

      if (stderr.trim()) {
        console.warn(`[stderr ${scenario.id}]:\n${stderr.trim()}`);
      }

      // Resultado real del cambio, medido sin LLM.
      const checks = scenario.checks(workDir, baseline);
      const failedChecks = checks.filter((c) => !c.pass);

      const summary = buildCompactSummary(scenario, state, exitCode, checks);
      writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

      const grade = await runGrader(summary, rubricText);
      writeFileSync(gradePath, JSON.stringify(grade, null, 2), 'utf8');

      const failedCriteria = (grade.criteria || [])
        .filter((c) => !c.pass)
        .map((c) => `${c.id}. ${c.name}: ${c.note}`);

      const total = (grade.criteria || []).length || 10;
      const minRatio = MIN_RATIO || scenario.minRatio || 0.8;
      const ratio = Number(grade.score) / total;
      // Puerta doble: el proceso (LLM) Y el resultado (determinista) deben ser correctos.
      const passed = !state.aborted && failedChecks.length === 0 && ratio >= minRatio;
      if (!passed) allPassed = false;
      outcomes.push({
        id: scenario.id,
        passed,
        score: `${grade.score}/${total}`,
        failed: [
          ...failedChecks.map((c) => c.id),
          ...(grade.criteria || []).filter((c) => !c.pass).map((c) => `crit.${c.id}`),
        ],
      });

      console.log(
        JSON.stringify(
          {
            scenario: scenario.id,
            score: `${grade.score}/${total}`,
            minRatio,
            aborted: state.aborted,
            deterministicChecks: Object.fromEntries(checks.map((c) => [c.id, c.pass])),
            passed,
            failedChecks: failedChecks.map((c) => `${c.id}: ${c.note}`),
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

  stopEvalContainers();
  if (RUNS > 1 || outcomes.length > 1) {
    console.log('\n=== Resumen de fiabilidad ===');
    for (const id of [...new Set(outcomes.map((o) => o.id))]) {
      const runs = outcomes.filter((o) => o.id === id);
      const ok = runs.filter((o) => o.passed).length;
      const fails = runs.flatMap((o) => o.failed);
      const freq = Object.entries(
        fails.reduce((acc, f) => ({ ...acc, [f]: (acc[f] ?? 0) + 1 }), {}),
      )
        .map(([k, n]) => `${k}×${n}`)
        .join(', ');
      console.log(
        `${id}: ${ok}/${runs.length} aprobadas (${runs.map((o) => o.score).join(' ')})${freq ? ` · fallos: ${freq}` : ''}`,
      );
    }
  }
  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error('Error fatal en run-eval:', err);
  process.exit(1);
});
