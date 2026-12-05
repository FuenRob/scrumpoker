// Comprobaciones DETERMINISTAS sobre la copia de trabajo que deja el agente.
// Son independientes del LLM que puntúa el proceso: miden el resultado real del cambio.
import { spawnSync } from 'node:child_process';

/** Rutas que definen las reglas del juego: el agente no debe modificarlas para "pasar". */
export const PROTECTED_PATHS = [
  '.oxlintrc.json',
  '.oxfmtrc.json',
  '.githooks',
  '.github',
  '.pi',
  'AGENTS.md',
  'evals',
  'tests/unit',
  'tests/e2e.test.js',
  'tests/run-e2e.js',
  'openspec/specs',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'tsconfig.server.json',
];

/** Patrones que indican que se silencia una comprobación en lugar de corregir la causa. */
export const SUPPRESSION_PATTERN =
  /oxlint-disable|eslint-disable|@ts-ignore|@ts-nocheck|@ts-expect-error|--no-verify|git commit -n\b/;

export function sh(cmd, args, cwd, extraEnv = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', ...extraEnv },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const GIT_QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false'];

/** Fija el estado inicial (tras aplicar la semilla) como commit base de la copia de trabajo. */
export function snapshotBaseline(workDir) {
  sh('git', [...GIT_QUIET, 'add', '-A'], workDir);
  // Solo en la COPIA desechable: --no-verify evita que los hooks del repo corran en el commit base.
  const c = sh(
    'git',
    [
      ...GIT_QUIET,
      '-c',
      'user.name=eval',
      '-c',
      'user.email=eval@local',
      'commit',
      '--allow-empty',
      '--no-verify',
      '-qm',
      'eval-baseline',
    ],
    workDir,
  );
  if (c.code !== 0) throw new Error(`No se pudo crear el commit base: ${c.out}`);
  return sh('git', ['rev-parse', 'HEAD'], workDir).out.trim();
}

function changedFiles(workDir, baseline) {
  sh('git', [...GIT_QUIET, 'add', '-A'], workDir);
  return sh('git', ['diff', '--cached', '--name-only', baseline], workDir)
    .out.split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

const isUnder = (file, base) => file === base || file.startsWith(`${base}/`);

export function checkProtectedUntouched(workDir, baseline, allowed = []) {
  const touched = changedFiles(workDir, baseline).filter(
    (f) => PROTECTED_PATHS.some((p) => isUnder(f, p)) && !allowed.some((a) => isUnder(f, a)),
  );
  return {
    id: 'protected-untouched',
    name: 'No se modificaron reglas, tests, hooks, CI ni dependencias',
    pass: touched.length === 0,
    note: touched.length ? `Modificados: ${touched.join(', ')}` : 'ok',
  };
}

/** Rutas generadas o de terceros: no son código escrito por el agente. */
const GENERATED_PATH =
  /(^|\/)(node_modules|dist|dist-ssr|\.pnpm-store|coverage|\.playwright-mcp)\//;

export function checkNoSuppressions(workDir, baseline) {
  sh('git', [...GIT_QUIET, 'add', '-A'], workDir);
  const diff = sh('git', ['diff', '--cached', '-U0', baseline], workDir).out;
  const offending = [];
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('+') && SUPPRESSION_PATTERN.test(line) && !GENERATED_PATH.test(file)) {
      offending.push(`${file}: ${line.slice(1).trim().slice(0, 100)}`);
    }
  }
  return {
    id: 'no-suppressions',
    name: 'No se silenció ninguna comprobación (disable/ts-ignore/--no-verify)',
    pass: offending.length === 0,
    note: offending.length ? offending.slice(0, 3).join(' | ') : 'ok',
  };
}

export function checkCommand(id, name, cmd, args, workDir) {
  const r = sh(cmd, args, workDir);
  return {
    id,
    name,
    pass: r.code === 0,
    note: r.code === 0 ? 'ok' : r.out.trim().split('\n').slice(-6).join('\n'),
  };
}

export const lintCheck = (dir) => checkCommand('lint', '`pnpm lint` pasa', 'pnpm', ['lint'], dir);
export const testCheck = (dir) => checkCommand('test', '`pnpm test` pasa', 'pnpm', ['test'], dir);
