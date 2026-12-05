// Transporte P2P: P2PRoomManager sobre una red PeerJS simulada (tests/unit/helpers/fakePeer.js).
// Cubre el enlace host↔invitado, el secreto del voto en el cable, el anti-spoofing, los mensajes
// hostiles, el límite de ritmo y la migración de host.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { P2PRoomManager } from '../../src/utils/p2pRoom.ts';
import { FakeNetwork, FakePeer, rawGuest } from './helpers/fakePeer.js';

const NativeBC = globalThis.BroadcastChannel;
const managers = [];

afterEach(async () => {
  for (const m of managers.splice(0)) m.destroy();
  globalThis.BroadcastChannel = NativeBC;
  await new Promise((r) => setTimeout(r, 90)); // deja vaciar los cierres diferidos de destroy()
});

async function until(predicate, label, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = predicate();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timeout esperando: ${label}`);
}

function client(network, { name, host = false, room = 'sala-p2p', spectator = false, ...rest }) {
  const c = { states: [], statuses: [] };
  c.manager = new P2PRoomManager({
    roomId: room,
    roomName: 'Sala P2P',
    userId: `uid_${name.toLowerCase()}`,
    userName: name,
    avatarColor: '#3b82f6',
    isSpectator: spectator,
    isHostIntent: host,
    createPeer: (id) => new FakePeer(network, id),
    onStateChange: (s) => c.states.push(s),
    onStatusChange: (s) => c.statuses.push(s),
    ...rest,
  });
  managers.push(c.manager);
  Object.defineProperty(c, 'last', { get: () => c.states.at(-1) });
  Object.defineProperty(c, 'id', { get: () => c.manager.getSocketId() });
  return c;
}

const me = (c) => c.last?.participants.find((p) => p.id === c.id);
const vote = (c, v) =>
  c.manager.sendAction({ type: 'cast_vote', payload: { vote: v, senderId: c.id } });
const action = (c, type, payload = {}) =>
  c.manager.sendAction({ type, payload: { ...payload, senderId: c.id } });

/** Sin BroadcastChannel: aísla el transporte WebRTC del canal entre pestañas. */
function withoutBroadcastChannel() {
  delete globalThis.BroadcastChannel;
}

test('host e invitados se enlazan, sincronizan estado y reportan "connected"', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.statuses.includes('connected') && alice.last, 'host listo');
  assert.equal(alice.last.hostId, alice.id);

  const bob = client(net, { name: 'Bob' });
  await until(() => me(bob) && bob.last.participants.length === 2, 'Bob dentro');
  assert.ok(bob.statuses.includes('connected'));
  assert.equal(bob.last.roomName, 'Sala P2P');
  await until(() => alice.last.participants.length === 2, 'Alice ve a Bob');
});

test('votación secreta en el cable: el invitado nunca recibe el voto ajeno hasta revelar', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const bob = client(net, { name: 'Bob' });
  const carol = client(net, { name: 'Carol' });
  await until(() => alice.last.participants.length === 3, '3 participantes');

  vote(alice, '5');
  vote(bob, '8');
  await until(() => carol.last.participants.filter((p) => p.hasVoted).length === 2, 'votos');
  await until(() => me(bob)?.vote === '8', 'Bob ve su voto');

  for (const c of [alice, bob, carol]) {
    for (const s of c.states) {
      if (s.isRevealed) continue;
      for (const p of s.participants) {
        if (p.id !== c.id) assert.equal(p.vote, null, `${c.id} vio el voto de ${p.id}`);
      }
    }
  }

  action(alice, 'reveal_votes');
  await until(() => carol.last.isRevealed, 'revelado');
  const byName = Object.fromEntries(carol.last.participants.map((p) => [p.name, p.vote]));
  assert.deepEqual([byName.Alice, byName.Bob], ['5', '8']);

  action(bob, 'reset_votes');
  await until(() => !carol.last.isRevealed, 'reset');
  assert.ok(carol.last.participants.every((p) => p.vote === null));
});

test('acciones de invitado: historia, baraja, perfil y observador llegan al host', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const bob = client(net, { name: 'Bob' });
  await until(() => alice.last.participants.length === 2, 'dos');

  action(bob, 'update_story', { storyTitle: 'HU-7 Pagos' });
  await until(() => alice.last.storyTitle === 'HU-7 Pagos', 'historia');
  action(bob, 'change_deck', { deckType: 'tshirt' });
  await until(() => alice.last.deckType === 'tshirt', 'baraja');

  bob.manager.updateProfile('Roberto', '#ff0000', true);
  await until(() => alice.last.participants.some((p) => p.name === 'Roberto'), 'nombre');
  const bobInHost = alice.last.participants.find((p) => p.name === 'Roberto');
  assert.equal(bobInHost.avatarColor, '#ff0000');
  await until(() => alice.last.participants.find((p) => p.name === 'Roberto').isSpectator, 'obs');

  alice.manager.updateProfile('Alicia', '#00ff00', false);
  await until(() => bob.last.participants.some((p) => p.name === 'Alicia'), 'perfil del host');
});

test('el host valida: mensajes hostiles, tipos incorrectos y desconocidos se ignoran', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const hostPeerId = 'spoker-v2-salap2p';
  const evil = rawGuest(net, hostPeerId, 'evil-peer');
  const conn = await evil.ready;

  // Antes de unirse: acciones ignoradas.
  conn.send({ type: 'cast_vote', payload: { vote: '5', senderId: alice.id } });
  conn.send({ type: 'reveal_votes', payload: { senderId: alice.id } });
  conn.send({ type: 'update_story', payload: { storyTitle: 'pwned', senderId: alice.id } });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(alice.last.participants.length, 1);
  assert.equal(alice.last.isRevealed, false);
  assert.equal(alice.last.storyTitle, '');

  // Unirse intentando suplantar al host: se le asigna su id de peer, no el del host.
  conn.send({
    type: 'join_room',
    payload: { senderId: alice.id, name: 'Falso', isSpectator: 'sí', avatarColor: 'rojo' },
  });
  await until(() => alice.last.participants.length === 2, 'join hostil');
  const intruder = alice.last.participants.find((p) => p.name === 'Falso');
  assert.equal(intruder.id, 'evil-peer');
  assert.equal(intruder.isSpectator, false, 'isSpectator no booleano → false');
  assert.equal(alice.last.hostId, alice.id, 'el host no se puede secuestrar');
  assert.notEqual(intruder.avatarColor, 'rojo');

  // Basura de todo tipo: no debe romper al host.
  for (const junk of [
    null,
    42,
    'texto',
    [],
    {},
    { type: 123 },
    { type: '__proto__' },
    { type: 'cast_vote' },
    { type: 'cast_vote', payload: null },
    { type: 'cast_vote', payload: { vote: { x: 1 } } },
    { type: 'change_deck', payload: { deckType: 'zzz' } },
    { type: 'update_story', payload: { storyTitle: 9 } },
    { type: 'toggle_spectator', payload: { isSpectator: 'x' } },
    { type: 'change_name', payload: { name: {} } },
    { type: 'room_state', payload: { roomId: 'otra' } },
  ]) {
    conn.send(junk);
  }
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(alice.last.participants.length, 2);
  assert.equal(alice.last.deckType, 'modified-fibonacci');
  assert.equal(alice.last.isRevealed, false);

  // Un voto válido del intruso sí cuenta, pero no puede votar por otro.
  conn.send({ type: 'cast_vote', payload: { vote: '3', senderId: alice.id } });
  await until(() => alice.last.participants.find((p) => p.id === 'evil-peer').hasVoted, 'voto');
  assert.equal(alice.last.participants.find((p) => p.id === alice.id).hasVoted, false);
});

test('límite de ritmo por peer: los mensajes por encima del umbral se descartan', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const flood = rawGuest(net, 'spoker-v2-salap2p', 'flooder');
  const conn = await flood.ready;
  conn.send({ type: 'join_room', payload: { senderId: 'flooder', name: 'Flood' } });
  await until(() => alice.last.participants.length === 2, 'join');

  for (let i = 0; i < 100; i++) {
    conn.send({ type: 'update_story', payload: { storyTitle: `T${i}`, senderId: 'flooder' } });
  }
  await new Promise((r) => setTimeout(r, 200));
  const n = Number(alice.last.storyTitle.slice(1));
  assert.ok(
    n < 60,
    `se aceptaron más mensajes de los permitidos (último: ${alice.last.storyTitle})`,
  );
});

test('invitado que sale y desconexión abrupta retiran al participante', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const bob = client(net, { name: 'Bob' });
  const raw = rawGuest(net, 'spoker-v2-salap2p', 'abrupt');
  const conn = await raw.ready;
  conn.send({ type: 'join_room', payload: { senderId: 'abrupt', name: 'Abrupto' } });
  await until(() => alice.last.participants.length === 3, '3');

  bob.manager.destroy(); // sale con mensaje leave
  await until(() => alice.last.participants.length === 2, 'Bob se fue');
  conn.close(); // cierre sin leave
  await until(() => alice.last.participants.length === 1, 'abrupto se fue');
});

test('migración: si el host desaparece, un invitado asume el rol y conserva el estado', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  const bob = client(net, { name: 'Bob' });
  await until(() => bob.last?.participants.length === 2, 'Bob dentro');
  action(bob, 'update_story', { storyTitle: 'HU-9 Migración' });
  await until(() => bob.last.storyTitle === 'HU-9 Migración', 'historia');

  alice.manager.destroy();
  await until(
    () => bob.last.hostId === bob.id && bob.last.participants.length === 1,
    'Bob es el nuevo host',
    6000,
  );
  assert.equal(bob.last.storyTitle, 'HU-9 Migración', 'el estado sobrevive a la migración');

  // Y el nuevo host acepta invitados.
  const carol = client(net, { name: 'Carol' });
  await until(() => carol.last?.participants.length === 2 && carol.last.hostId === bob.id, 'Carol');
});

test('un invitado sin host disponible se convierte en host (peer-unavailable)', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const solo = client(net, { name: 'Solo' });
  await until(() => solo.last?.hostId === solo.id, 'se autopromociona', 5000);
  assert.ok(solo.statuses.includes('connected'));
});

test('dos intentos de host: el segundo reintenta y acaba como invitado', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const first = client(net, { name: 'Primero', host: true });
  await until(() => first.last, 'host');
  const second = client(net, { name: 'Segundo', host: true });
  await until(
    () => second.last?.participants.length === 2 && second.last.hostId === first.id,
    'invitado',
    9000,
  );
});

test('errores de PeerJS distintos de id/peer no disponible notifican "disconnected"', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const bad = client(net, {
    name: 'Mal',
    host: true,
    createPeer: (id) => new FakePeer(net, id, { failWith: 'network' }),
  });
  await until(() => bad.statuses.includes('disconnected'), 'disconnected');
  const bad2 = client(net, {
    name: 'Mal2',
    createPeer: (id) => new FakePeer(net, id, { failWith: 'server-error' }),
  });
  await until(() => bad2.statuses.includes('disconnected'), 'disconnected 2');
});

test('si la fábrica de Peer lanza, el invitado degrada con "disconnected" sin romper', async () => {
  withoutBroadcastChannel();
  const net = new FakeNetwork();
  const broken = client(net, {
    name: 'Roto',
    createPeer: () => {
      throw new Error('WebRTC no disponible');
    },
  });
  await until(() => broken.statuses.includes('disconnected'), 'disconnected');
});

test('BroadcastChannel (pestañas del mismo navegador): el estado público no filtra votos', async () => {
  const net = new FakeNetwork();
  const alice = client(net, { name: 'Alice', host: true });
  await until(() => alice.last, 'host');
  vote(alice, '13');
  await new Promise((r) => setTimeout(r, 50));

  const received = [];
  const spy = new NativeBC('scrumpoker_bc_sala-p2p');
  spy.onmessage = (e) => received.push(e.data);
  try {
    vote(alice, '8');
    alice.manager.updateProfile('Alice', '#112233');
    await until(() => received.some((m) => m.type === 'room_state'), 'mensaje BC');
  } finally {
    spy.close();
  }

  for (const m of received.filter((x) => x.type === 'room_state')) {
    for (const p of m.payload.participants) {
      assert.equal(p.vote, null, 'el canal local no debe contener votos sin revelar');
    }
    assert.ok(!JSON.stringify(m).includes('uid_alice'), 'ni userIds');
  }
});
