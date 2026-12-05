// Integridad de las "reglas del juego": si alguien (persona o agente) relaja el lint, quita pasos
// de CI/hooks o rompe la alineación local↔CI, este test falla. Y como `tests/unit/`, `.oxlintrc.json`,
// `.githooks/` y `.github/` están protegidos (CODEOWNERS + guardrails.yml + checks de la eval),
// debilitar el test exige además una aprobación humana explícita.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PROTECTED_PATHS } from '../../evals/checks.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const json = (p) => JSON.parse(read(p));

test('oxlint: configuración estricta intacta', () => {
  const cfg = json('.oxlintrc.json');
  assert.equal(cfg.options.maxWarnings, 0);
  assert.equal(cfg.options.typeAware, true);
  assert.equal(cfg.categories.correctness, 'error');
  assert.equal(cfg.categories.suspicious, 'error');
  for (const rule of [
    'no-console',
    'no-alert',
    'typescript/no-explicit-any',
    'import/no-cycle',
    'no-warning-comments',
  ]) {
    assert.equal(cfg.rules[rule], 'error', `regla ${rule} debe seguir en error`);
  }
  const restricted = JSON.stringify(cfg.rules['no-restricted-imports']);
  assert.ok(restricted.includes('useEffect'), 'useEffect debe seguir restringido en componentes');
  assert.ok(restricted.includes('server'), 'el cliente no debe poder importar server/');
});

test('oxlint: los overrides no desactivan reglas para el código de producto', () => {
  const cfg = json('.oxlintrc.json');
  const allowedScopes = [
    'server/',
    'scripts/',
    'docker/',
    'evals/',
    'tests/',
    '.test.',
    'src/hooks/',
    'src/utils/p2pRoom.ts',
  ];
  for (const override of cfg.overrides ?? []) {
    for (const file of override.files) {
      assert.ok(
        allowedScopes.some((s) => file.includes(s)),
        `override sobre «${file}» fuera de los ámbitos permitidos`,
      );
    }
  }
});

test('scripts: `verify` encadena todas las comprobaciones y `test` exige cobertura', () => {
  const { scripts, engines } = json('package.json');
  for (const step of ['lint', 'format:check', 'build', 'test', 'test:e2e']) {
    assert.ok(scripts.verify.includes(`pnpm ${step}`), `verify debe incluir pnpm ${step}`);
  }
  assert.match(scripts.test, /--test-coverage-lines=\d+/);
  assert.match(scripts.test, /--test-coverage-branches=\d+/);
  assert.match(scripts.test, /--test-coverage-functions=\d+/);
  assert.equal(scripts.lint, 'oxlint');
  assert.ok(engines?.node, 'engines.node debe seguir declarado');
});

test('hooks: no se omiten comprobaciones', () => {
  const prePush = read('.githooks/pre-push');
  const preCommit = read('.githooks/pre-commit');
  assert.match(prePush, /^pnpm verify$/m, 'pre-push debe ejecutar pnpm verify');
  for (const cmd of ['pnpm lint', 'pnpm format:check', 'pnpm typecheck']) {
    assert.ok(preCommit.includes(cmd), `pre-commit debe ejecutar ${cmd}`);
  }
  for (const hook of [prePush, preCommit]) {
    assert.ok(!/\|\|\s*true/.test(hook.replace(/#.*$/gm, '')), 'un hook no debe ignorar fallos');
  }
});

test('las evals con LLM no se ejecutan en los hooks (solo manual o workflow_dispatch)', () => {
  for (const hook of ['.githooks/pre-push', '.githooks/pre-commit']) {
    const src = read(hook).replace(/#.*$/gm, '');
    assert.ok(!/run-eval|pnpm evals(?!:check-seeds)/.test(src), `${hook} no debe lanzar la eval`);
  }
  const wf = read('.github/workflows/evals.yml');
  assert.ok(/workflow_dispatch/.test(wf));
  assert.ok(/environment:\s*evals/.test(wf), 'la eval real exige aprobación del environment');
  assert.ok(
    /if:\s*github\.event_name == 'workflow_dispatch'/.test(wf),
    'la eval real solo en ejecución manual',
  );
});

test('CI: ejecuta las mismas comprobaciones que el entorno local', () => {
  const ci = read('.github/workflows/deploy.yml');
  assert.ok(ci.includes('--frozen-lockfile'));
  for (const cmd of [
    'pnpm lint',
    'pnpm format:check',
    'pnpm typecheck',
    'pnpm test',
    'pnpm test:e2e',
    'pnpm run build',
    'pnpm audit',
  ]) {
    assert.ok(ci.includes(cmd), `CI debe ejecutar ${cmd}`);
  }
  assert.ok(ci.includes('p2pRoom-'), 'CI debe comprobar el build P2P (conectividad dual)');
  assert.ok(/pull_request:/.test(ci), 'CI debe ejecutarse en pull requests');
});

test('todos los workflows fijan sus actions por SHA y limitan permisos', () => {
  const dir = new URL('../../.github/workflows/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.yml'));
  for (const required of [
    'deploy.yml',
    'guardrails.yml',
    'codeql.yml',
    'secrets-scan.yml',
    'evals.yml',
  ]) {
    assert.ok(files.includes(required), `falta el workflow ${required}`);
  }
  for (const file of files) {
    const wf = read(`.github/workflows/${file}`);
    assert.match(wf, /^permissions:/m, `${file} debe declarar permissions`);
    for (const [, ref] of wf.matchAll(/uses:\s*[^\s@]+@(\S+)/g)) {
      assert.match(ref, /^[0-9a-f]{40}$/, `${file}: action sin fijar por SHA (${ref})`);
    }
  }
});

test('guardrails.yml cubre todas las rutas protegidas y usa pull_request_target', () => {
  const wf = read('.github/workflows/guardrails.yml');
  assert.ok(wf.includes('pull_request_target'));
  assert.ok(!/actions\/checkout/.test(wf), 'no debe hacer checkout del código del PR');
  const source = wf.match(/PROTECTED='([^']+)'/)?.[1];
  assert.ok(source, 'guardrails.yml debe definir PROTECTED');
  const protectedRe = new RegExp(source);
  for (const path of PROTECTED_PATHS) {
    // Un fichero (`AGENTS.md`) o un fichero dentro de un directorio (`.github/x`).
    assert.ok(
      protectedRe.test(path) || protectedRe.test(`${path}/x`),
      `guardrails.yml no cubre la ruta protegida ${path}`,
    );
  }
});

test('la protección de rama y CODEOWNERS existen y exigen los checks', () => {
  assert.ok(existsSync(new URL('../../.github/CODEOWNERS', import.meta.url)));
  const rs = json('.github/rulesets/main.json');
  const types = rs.rules.map((r) => r.type);
  for (const t of ['pull_request', 'required_status_checks', 'non_fast_forward', 'deletion']) {
    assert.ok(types.includes(t), `ruleset debe incluir ${t}`);
  }
  assert.equal(rs.enforcement, 'active');
  assert.deepEqual(rs.bypass_actors, []);
  const contexts = rs.rules
    .find((r) => r.type === 'required_status_checks')
    .parameters.required_status_checks.map((c) => c.context);
  assert.ok(contexts.includes('build') && contexts.includes('guardrails'));
});

test('AGENTS.md mantiene las reglas intocables y las invariantes', () => {
  const agents = read('AGENTS.md');
  for (const needle of ['--no-verify', 'Invariantes de arquitectura', 'guardrails-approved']) {
    assert.ok(agents.includes(needle), `AGENTS.md debe mencionar «${needle}»`);
  }
});
