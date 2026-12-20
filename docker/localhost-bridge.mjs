// Reenvía localhost:<puerto> del contenedor de Playwright al host (host.docker.internal),
// para que el navegador headless pueda abrir http://localhost:5173 y :3001 del `pnpm dev` del host.
//
// Docker Desktop tarda un instante en publicar un puerto recién abierto en el host y,
// mientras tanto, cierra la conexión sin enviar nada (ERR_EMPTY_RESPONSE). Para evitarlo,
// se guardan los bytes del cliente y, si el upstream cierra sin responder, se reintenta.
import net from 'node:net';

const TARGET_HOST = process.env.BRIDGE_TARGET_HOST || 'host.docker.internal';
// BRIDGE_PORTS vacío (definido pero sin valor) desactiva el puente; sin definir, usa 3001 y 5173.
const PORTS = (process.env.BRIDGE_PORTS ?? '3001,5173')
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean)
  .map(Number);
const MAX_RETRIES = 20;
const RETRY_DELAY_MS = 500;

function handle(client, port) {
  const pending = [];
  let attempts = 0;
  let upstream = null;
  let gotResponse = false;
  let clientEnded = false;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    client.destroy();
    upstream?.destroy();
  };

  const connect = () => {
    const up = net.connect(port, TARGET_HOST);
    upstream = up;
    let retried = false;
    const retry = () => {
      if (retried || finished) return;
      retried = true;
      up.destroy();
      if (attempts++ < MAX_RETRIES) setTimeout(connect, RETRY_DELAY_MS);
      else finish();
    };
    up.on('connect', () => {
      for (const chunk of pending) up.write(chunk);
      if (clientEnded) up.end();
    });
    up.on('data', (chunk) => {
      gotResponse = true;
      client.write(chunk);
    });
    up.on('end', () => {
      if (!gotResponse && pending.length > 0) {
        retry();
        return;
      }
      client.end();
    });
    up.on('error', () => {
      if (!gotResponse) {
        retry();
        return;
      }
      finish();
    });
    up.on('close', () => {
      if (!gotResponse && pending.length > 0) retry();
    });
  };

  client.on('data', (chunk) => {
    if (!gotResponse) pending.push(chunk);
    if (upstream?.writable && !upstream.connecting) upstream.write(chunk);
  });
  client.on('end', () => {
    clientEnded = true;
    if (gotResponse) upstream?.end();
  });
  client.on('error', finish);
  client.on('close', finish);
  connect();
}

for (const port of PORTS) {
  for (const bindHost of ['127.0.0.1', '::1']) {
    const server = net.createServer((client) => handle(client, port));
    server.on('error', (err) => {
      process.stderr.write(`bridge ${bindHost}:${port} no disponible: ${err.code}\n`);
    });
    server.listen(port, bindHost);
  }
}
