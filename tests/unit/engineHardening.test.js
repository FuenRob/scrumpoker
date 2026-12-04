// Defensa en profundidad: el motor de salas recibe datos de la red (Socket.IO o peers P2P),
// y los tipos de TypeScript no existen en runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addUserToRoom, createRoom, hydrateRoomFromState } from '../../src/utils/roomEngine.ts';

test('addUserToRoom normaliza isSpectator no booleano a booleano', () => {
  const room = createRoom('hardening', 'Hardening', 'modified-fibonacci', 'u1');
  for (const [i, bad] of ['x', 1, {}, [], 'true'].entries()) {
    addUserToRoom(room, { socketId: `u${i}`, userId: `id${i}`, name: `U${i}`, isSpectator: bad });
    assert.equal(room.users.get(`u${i}`).isSpectator, false, `valor ${JSON.stringify(bad)}`);
  }
  addUserToRoom(room, { socketId: 'ok', userId: 'idok', name: 'Ok', isSpectator: true });
  assert.equal(room.users.get('ok').isSpectator, true);
});

test('hydrateRoomFromState normaliza isRevealed/isSpectator no booleanos', () => {
  const hostile = {
    roomId: 'hardening',
    roomName: 'x',
    storyTitle: 'x',
    deckType: 'modified-fibonacci',
    isRevealed: 'yes',
    hostId: 'a',
    history: [],
    participants: [
      { id: 'a', name: 'A', avatarColor: '#fff', isSpectator: 'x', hasVoted: false, vote: '5' },
      {
        id: 'b',
        name: 'B',
        avatarColor: '#ffffff',
        isSpectator: true,
        hasVoted: false,
        vote: null,
      },
    ],
  };
  const room = hydrateRoomFromState(hostile, 'a');
  assert.equal(room.isRevealed, false);
  assert.equal(room.users.get('a').isSpectator, false);
  assert.equal(room.users.get('b').isSpectator, true);
  assert.equal(typeof room.isRevealed, 'boolean');
});

test('hydrateRoomFromState tolera participantes basura sin lanzar', () => {
  const room = hydrateRoomFromState(
    {
      roomId: 'r',
      roomName: 'r',
      storyTitle: 5,
      deckType: 'nope',
      isRevealed: null,
      hostId: undefined,
      history: 'no',
      participants: [null, 3, { id: 7 }, { id: 'ok', name: 5, vote: {} }],
    },
    'ok',
  );
  assert.equal(room.users.size, 1);
  assert.equal(room.users.get('ok').vote, null);
});
