// Paridad Socket.IO <-> P2P y secreto del voto.
// Ambos modos usan el mismo roomEngine; lo que cambia es el "cable":
//  - Socket.IO: el servidor emite JSON de createRoomStateProjector().forRecipient().
//  - P2P: el host envía el mismo JSON y el invitado lo pasa por sanitizeIncomingRoomState().
// Si el estado que reconstruye el invitado P2P difiere del que recibiría un cliente Socket.IO,
// los dos modos se desincronizarían.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addUserToRoom,
  castVoteInRoom,
  changeDeckInRoom,
  createRoom,
  createRoomStateProjector,
  removeUserFromRoom,
  resetVotesInRoom,
  revealVotesInRoom,
  toggleSpectatorInRoom,
  updateStoryInRoom,
} from '../../src/utils/roomEngine.ts';
import { sanitizeIncomingRoomState } from '../../src/utils/p2pProtocol.ts';

const wire = (value) => JSON.parse(JSON.stringify(value));

function buildRoom(idPrefix) {
  const room = createRoom('parity-1', 'Paridad', 'modified-fibonacci', `${idPrefix}_alice`);
  for (const [key, name, spectator] of [
    ['alice', 'Alice', false],
    ['bob', 'Bob', false],
    ['carol', 'Carol', false],
    ['dave', 'Dave', true],
  ]) {
    addUserToRoom(room, {
      socketId: `${idPrefix}_${key}`,
      userId: `uid_${key}`,
      name,
      avatarColor: '#3b82f6',
      isSpectator: spectator,
    });
  }
  return room;
}

// Misma secuencia de acciones para ambos modos.
function scenario(idPrefix) {
  const id = (k) => `${idPrefix}_${k}`;
  return [
    (r) => updateStoryInRoom(r, 'HU-123 Login'),
    (r) => castVoteInRoom(r, id('alice'), '5'),
    (r) => castVoteInRoom(r, id('bob'), '8'),
    (r) => castVoteInRoom(r, id('dave'), '5'), // observador: ignorado
    (r) => revealVotesInRoom(r),
    (r) => resetVotesInRoom(r),
    (r) => castVoteInRoom(r, id('carol'), '🦀'),
    (r) => toggleSpectatorInRoom(r, id('bob'), true),
    (r) => changeDeckInRoom(r, 'fibonacci'),
    (r) => castVoteInRoom(r, id('alice'), '13'),
    (r) => removeUserFromRoom(r, id('carol')),
    (r) => revealVotesInRoom(r),
  ];
}

for (const idPrefix of ['p2p', 'sock']) {
  test(`estado del invitado P2P == estado de cliente Socket.IO (ids "${idPrefix}_*")`, () => {
    const room = buildRoom(idPrefix);
    const steps = scenario(idPrefix);
    for (const [i, step] of steps.entries()) {
      step(room);
      const projector = createRoomStateProjector(room);
      for (const recipient of room.users.keys()) {
        const socketView = wire(projector.forRecipient(recipient));
        const p2pView = sanitizeIncomingRoomState(wire(projector.forRecipient(recipient)));
        assert.deepEqual(p2pView, socketView, `paso ${i + 1}, receptor ${recipient}`);
      }
    }
  });
}

test('votación secreta: antes de revelar nadie ve el voto de otro; tras revelar, todos', () => {
  const room = buildRoom('sock');
  castVoteInRoom(room, 'sock_alice', '5');
  castVoteInRoom(room, 'sock_bob', '8');
  const projector = createRoomStateProjector(room);

  for (const recipient of room.users.keys()) {
    const view = wire(projector.forRecipient(recipient));
    for (const p of view.participants) {
      if (p.id === recipient) continue;
      assert.equal(p.vote, null, `${recipient} no debe ver el voto de ${p.id}`);
    }
    // El valor tampoco debe aparecer en ningún otro punto del JSON del receptor ajeno.
    const raw = JSON.stringify(view);
    if (recipient !== 'sock_alice') assert.ok(!raw.includes('"vote":"5"'));
    if (recipient !== 'sock_bob') assert.ok(!raw.includes('"vote":"8"'));
  }
  // hasVoted sí es público.
  const base = projector.baseState;
  assert.equal(base.participants.find((p) => p.id === 'sock_alice').hasVoted, true);
  assert.equal(base.participants.find((p) => p.id === 'sock_carol').hasVoted, false);

  revealVotesInRoom(room);
  const revealed = wire(createRoomStateProjector(room).forRecipient('sock_carol'));
  assert.equal(revealed.participants.find((p) => p.id === 'sock_alice').vote, '5');
  assert.equal(revealed.participants.find((p) => p.id === 'sock_bob').vote, '8');
});
