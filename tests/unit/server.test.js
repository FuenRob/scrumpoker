// Pruebas del servidor HTTP + Socket.IO en el mismo proceso (sin mocks de red): cubre
// server/app.ts (cabeceras, CORS, límites, validación de payloads y secreto del voto).
// Cada cliente simula una IP distinta con `x-forwarded-for` (loopback es proxy de confianza).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io as connectClient } from 'socket.io-client';

const staticDir = mkdtempSync(join(tmpdir(), 'scrumpoker-static-'));
writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>spa</title>');
process.env.STATIC_DIR = staticDir;
process.env.ALLOWED_ORIGINS = 'https://poker.example.com';
process.env.MAX_CONNECTIONS_PER_IP = '3';
process.env.MAX_ROOM_CREATIONS_PER_IP = '3';
process.env.MAX_HTTP_REQUESTS_PER_MIN = '40';
delete process.env.NODE_ENV;
delete process.env.TRUST_PROXY;

const { server, io } = await import('../../server/app.ts');
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const clients = [];
let ipCounter = 0;
const nextIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

function connect({ ip = nextIp(), origin } = {}) {
  const headers = { 'x-forwarded-for': ip };
  if (origin) headers.origin = origin;
  const socket = connectClient(base, {
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
    extraHeaders: headers,
  });
  socket.states = [];
  socket.errors = [];
  socket.on('room_state', (s) => socket.states.push(s));
  socket.on('room_join_error', (e) => socket.errors.push(e));
  clients.push(socket);
  return socket;
}

async function connected(socket) {
  if (socket.connected) return socket;
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

async function until(predicate, label, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timeout esperando: ${label}`);
}

const last = (socket) => socket.states.at(-1);
const me = (socket, state = last(socket)) => state?.participants.find((p) => p.id === socket.id);
const roomName = () => `room-${Math.random().toString(36).slice(2, 10)}`;

async function joinRoom(socket, roomId, name, extra = {}) {
  await connected(socket);
  socket.emit('join_room', { roomId, name, ...extra });
  await until(() => me(socket), `${name} ve su participante`);
}

after(async () => {
  for (const c of clients) c.close();
  await io.close();
  server.closeAllConnections?.();
});

test('HTTP: cabeceras de seguridad, health, 404 JSON en /api y SPA como fallback', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'ok');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(res.headers.get('content-security-policy')?.includes("script-src 'self'"));
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('strict-transport-security'), null);

  const api404 = await fetch(`${base}/api/nope`);
  assert.equal(api404.status, 404);
  assert.deepEqual(await api404.json(), { error: 'Not found' });

  const spa = await fetch(`${base}/ruta/cliente`);
  assert.equal(spa.status, 200);
  assert.match(await spa.text(), /<title>spa<\/title>/);
});

test('HTTP: HSTS solo cuando el proxy de confianza indica HTTPS', async () => {
  const res = await fetch(`${base}/api/health`, { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
});

test('CORS HTTP: origen no permitido no recibe cabecera Access-Control-Allow-Origin', async () => {
  const evil = await fetch(`${base}/api/health`, { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const ok = await fetch(`${base}/api/health`, {
    headers: { origin: 'https://poker.example.com' },
  });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://poker.example.com');
});

test('Socket.IO: handshake desde origen no confiable es rechazado; el permitido conecta', async () => {
  const evil = connect({ origin: 'https://evil.example' });
  await assert.rejects(connected(evil));
  const good = connect({ origin: 'https://poker.example.com' });
  await connected(good);
  assert.equal(good.connected, true);
});

test('flujo completo: voto secreto para terceros, revelación, reset y estado compartido', async () => {
  const room = roomName();
  const alice = connect();
  const bob = connect();
  const carol = connect();
  await joinRoom(alice, room, 'Alice', { userId: 'uid_alice', roomName: 'Sala test' });
  await joinRoom(bob, room, 'Bob', { userId: 'uid_bob' });
  await joinRoom(carol, room, 'Carol', { userId: 'uid_carol', isSpectator: true });

  await until(() => last(alice).participants.length === 3, '3 participantes');
  assert.equal(last(alice).roomName, 'Sala test');
  assert.equal(last(alice).hostId, alice.id, 'el primero en entrar es host');
  assert.equal(me(carol).isSpectator, true);

  alice.emit('cast_vote', { vote: '5' });
  bob.emit('cast_vote', { vote: '8' });
  carol.emit('cast_vote', { vote: '3' }); // observador: ignorado
  await until(() => last(bob).participants.filter((p) => p.hasVoted).length === 2, 'votos');

  // Cada cliente solo ve su propio voto; el resto de valores nunca viaja antes de revelar.
  for (const client of [alice, bob, carol]) {
    for (const state of client.states) {
      if (state.isRevealed) continue;
      for (const p of state.participants) {
        if (p.id !== client.id) assert.equal(p.vote, null, `fuga de voto a ${client.id}`);
      }
    }
  }
  assert.equal(me(alice).vote, '5');
  assert.equal(me(bob).vote, '8');
  assert.equal(me(carol).hasVoted, false);

  alice.emit('reveal_votes');
  await until(() => last(carol).isRevealed, 'revelado');
  const byName = Object.fromEntries(last(carol).participants.map((p) => [p.name, p.vote]));
  assert.equal(byName.Alice, '5');
  assert.equal(byName.Bob, '8');
  assert.equal(last(carol).history.length, 1);

  bob.emit('reset_votes');
  await until(() => !last(alice).isRevealed, 'reset');
  assert.ok(last(alice).participants.every((p) => p.vote === null && !p.hasVoted));
});

test('acciones de sala: historia, baraja, observador y nombre se propagan y se sanean', async () => {
  const room = roomName();
  const alice = connect();
  const bob = connect();
  await joinRoom(alice, room, 'Alice');
  await joinRoom(bob, room, 'Bob');

  alice.emit('update_story', { storyTitle: '  HU-1\u0007 Login  ' });
  await until(() => last(bob).storyTitle === 'HU-1 Login', 'story saneada');

  alice.emit('cast_vote', { vote: '5' });
  await until(() => me(alice).hasVoted, 'voto');
  alice.emit('change_deck', { deckType: 'fibonacci' });
  await until(() => last(bob).deckType === 'fibonacci', 'cambio de baraja');
  assert.equal(me(alice).hasVoted, false, 'cambiar baraja reinicia los votos');
  alice.emit('change_deck', { deckType: 'inexistente' });
  alice.emit('cast_vote', { vote: 'CARTA_FALSA' });

  bob.emit('toggle_spectator', { isSpectator: true });
  await until(() => me(bob, last(alice))?.isSpectator === true, 'observador');
  bob.emit('toggle_spectator', { isSpectator: 'sí' }); // no booleano: ignorado

  bob.emit('change_name', { name: 'Roberto', avatarColor: '#ff0000' });
  await until(() => me(bob, last(alice)).name === 'Roberto', 'nombre');
  assert.equal(me(bob, last(alice)).avatarColor, '#ff0000');
  bob.emit('change_name', { name: 12345 });
  bob.emit('change_name', { name: 'Rob', avatarColor: 'rojo' });
  await until(() => me(bob, last(alice)).name === 'Rob', 'nombre 2');
  assert.notEqual(me(bob, last(alice)).avatarColor, 'rojo');
  assert.equal(last(alice).deckType, 'fibonacci');
  assert.equal(me(alice).vote, null);
});

test('refrescar la página con el mismo userId conserva el voto y la identidad', async () => {
  const room = roomName();
  const first = connect();
  await joinRoom(first, room, 'Dana', { userId: 'uid_dana' });
  first.emit('cast_vote', { vote: '13' });
  await until(() => me(first).hasVoted, 'voto');
  // Una recarga abre el socket nuevo antes de que el servidor note el cierre del viejo.
  const again = connect();
  await joinRoom(again, room, 'Dana', { userId: 'uid_dana' });
  first.close();
  await until(() => last(again).participants.length === 1, 'el socket viejo se retira');
  assert.equal(last(again).participants.filter((p) => p.name === 'Dana').length, 1);
  assert.equal(me(again).vote, '13');
});

test('leave_room y desconexión retiran al participante para los demás', async () => {
  const room = roomName();
  const a = connect();
  const b = connect();
  const c = connect();
  await joinRoom(a, room, 'A');
  await joinRoom(b, room, 'B');
  await joinRoom(c, room, 'C');
  await until(() => last(a).participants.length === 3, '3');

  b.emit('leave_room');
  await until(() => last(a).participants.length === 2, 'leave');
  c.close();
  await until(() => last(a).participants.length === 1, 'disconnect');
  assert.equal(last(a).hostId, a.id);
  // Un socket que ya salió no puede actuar sobre la sala.
  b.emit('reveal_votes');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(last(a).isRevealed, false);
});

test('el host pasa al siguiente participante cuando el host se va', async () => {
  const room = roomName();
  const a = connect();
  const b = connect();
  await joinRoom(a, room, 'A');
  await joinRoom(b, room, 'B');
  await until(() => last(b).participants.length === 2, '2');
  a.emit('leave_room');
  await until(() => last(b).hostId === b.id, 'nuevo host');
});

test('payloads inválidos devuelven error explícito y no tumban el servidor', async () => {
  const s = connect();
  await connected(s);
  s.emit('join_room', null);
  s.emit('join_room', 'texto');
  s.emit('join_room', { roomId: '!!!' });
  s.emit('join_room', { roomId: 12 });
  await until(() => s.errors.length >= 4, 'errores');
  assert.deepEqual(
    s.errors.map((e) => e.code),
    ['invalid_payload', 'invalid_payload', 'invalid_room_id', 'invalid_room_id'],
  );

  // Sin estar en una sala, el resto de eventos se ignoran en silencio.
  for (const ev of [
    'cast_vote',
    'reveal_votes',
    'reset_votes',
    'update_story',
    'change_deck',
    'toggle_spectator',
    'change_name',
  ]) {
    s.emit(ev, null);
    s.emit(ev, { vote: '5', storyTitle: 'x', deckType: 'fibonacci', isSpectator: true, name: 'x' });
  }
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(s.states.length, 0);
});

test('sala llena: el participante 51 recibe room_full', async () => {
  const room = roomName();
  const sockets = [];
  for (let i = 0; i < 50; i++) {
    const s = connect();
    sockets.push(s);
    await joinRoom(s, room, `U${i}`, { userId: `uid_full_${i}` });
  }
  const extra = connect();
  await connected(extra);
  extra.emit('join_room', { roomId: room, name: 'Sobra', userId: 'uid_full_extra' });
  await until(() => extra.errors.some((e) => e.code === 'room_full'), 'room_full');
  assert.equal(last(sockets[0]).participants.length, 50);
});

test('límite de eventos por socket: se responde rate_limited', async () => {
  const s = connect();
  await connected(s);
  for (let i = 0; i < 60; i++) s.emit('join_room', { roomId: '!!!' });
  await until(() => s.errors.some((e) => e.code === 'rate_limited'), 'rate_limited');
});

test('límite de conexiones simultáneas por IP', async () => {
  const ip = nextIp();
  const open = [connect({ ip }), connect({ ip }), connect({ ip })];
  for (const s of open) await connected(s);
  const fourth = connect({ ip });
  await assert.rejects(connected(fourth), /too_many_connections/);
  open[0].close();
  await until(() => !open[0].connected, 'cierre');
  await new Promise((r) => setTimeout(r, 50));
  const again = connect({ ip });
  await connected(again);
  assert.equal(again.connected, true);
});

test('límite de creación de salas por IP', async () => {
  const ip = nextIp();
  const s = connect({ ip });
  await connected(s);
  for (let i = 0; i < 3; i++) {
    s.emit('join_room', { roomId: roomName(), name: 'Creador' });
    await until(() => s.states.length >= i + 1, `sala ${i + 1}`);
  }
  s.emit('join_room', { roomId: roomName(), name: 'Creador' });
  await until(() => s.errors.some((e) => e.code === 'rate_limited'), 'límite de salas');
});

test('HTTP: límite de peticiones por IP al servir la SPA y los estáticos (429)', async () => {
  const headers = { 'x-forwarded-for': '203.0.113.77' };
  const statuses = [];
  for (let i = 0; i < 45; i++) {
    statuses.push((await fetch(`${base}/ruta/${i}`, { headers })).status);
  }
  assert.equal(statuses.filter((s) => s === 200).length, 40);
  assert.ok(
    statuses.slice(40).every((s) => s === 429),
    'las peticiones sobrantes reciben 429',
  );
  // Otra IP no se ve afectada.
  const other = await fetch(`${base}/ruta/x`, { headers: { 'x-forwarded-for': '203.0.113.78' } });
  assert.equal(other.status, 200);
});
