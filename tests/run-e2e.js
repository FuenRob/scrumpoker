// Ejecuta tests/e2e.test.js contra un servidor propio y efímero.
// - Sin SERVER_URL: levanta `server/index.ts` en un puerto libre, espera a /api/health,
//   lanza el test y detiene el servidor (también ante fallos o Ctrl+C).
// - Con SERVER_URL (p. ej. CI con servidor ya arrancado): lo usa tal cual.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const STARTUP_TIMEOUT_MS = 30_000;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function run(args, env, stdio) {
  return spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio });
}

async function waitForHealth(url, server) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error(`El servidor terminó prematuramente (código ${server.exitCode})`);
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {
      // aún no está listo
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`El servidor no respondió en ${STARTUP_TIMEOUT_MS / 1000}s en ${url}`);
}

let server = null;
const stopServer = () => {
  if (server && server.exitCode === null) server.kill('SIGTERM');
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopServer();
    process.exit(130);
  });
}

let exitCode = 1;
try {
  let serverUrl = process.env.SERVER_URL;
  if (!serverUrl) {
    const port = await freePort();
    serverUrl = `http://127.0.0.1:${port}`;
    server = run(
      ['--import', 'tsx', 'server/index.ts'],
      { PORT: String(port), HOST: '127.0.0.1' },
      ['ignore', 'ignore', 'inherit'],
    );
    await waitForHealth(serverUrl, server);
  }
  const test = run(['--import', 'tsx', 'tests/e2e.test.js'], { SERVER_URL: serverUrl }, 'inherit');
  exitCode = await new Promise((resolve) => test.on('exit', (code) => resolve(code ?? 1)));
} catch (err) {
  console.error('E2E runner failed:', err.message);
} finally {
  stopServer();
}
process.exit(exitCode);
