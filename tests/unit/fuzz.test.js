// Fuzz determinista (PRNG con semilla): secuencias aleatorias de acciones con payloads hostiles.
// Invariantes: el motor nunca lanza y el estado proyectado respeta las reglas de la sala.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addUserToRoom,
  castVoteInRoom,
  changeDeckInRoom,
  changeNameInRoom,
  createRoom,
  createRoomStateProjector,
  removeUserFromRoom,
  resetVotesInRoom,
  revealVotesInRoom,
  toggleSpectatorInRoom,
  updateStoryInRoom,
} from '../../src/utils/roomEngine.ts';
import { LIMITS } from '../../src/utils/validation.ts';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const JUNK = [
  undefined,
  null,
  0,
  1,
  -1,
  NaN,
  '',
  'x',
  '5',
  '🦀',
  'true',
  true,
  false,
  [],
  {},
  { a: 1 },
  '__proto__',
  'a'.repeat(500),
];
const DECKS = ['modified-fibonacci', 'fibonacci', 't-shirt', 'powers-of-2', 'bogus'];

function runSeed(seed) {
  const rnd = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const ids = Array.from({ length: 8 }, (_, i) => `s${i}`);
  const room = createRoom('fuzz', 'Fuzz', pick(DECKS), 's0');

  for (let step = 0; step < 300; step++) {
    const id = pick(ids);
    const junk = () => pick(JUNK);
    switch (Math.floor(rnd() * 9)) {
      case 0:
        addUserToRoom(room, {
          socketId: id,
          userId: junk(),
          name: junk(),
          avatarColor: junk(),
          isSpectator: junk(),
          vote: junk(),
        });
        break;
      case 1:
        castVoteInRoom(room, id, junk());
        break;
      case 2:
        revealVotesInRoom(room);
        break;
      case 3:
        resetVotesInRoom(room);
        break;
      case 4:
        updateStoryInRoom(room, junk());
        break;
      case 5:
        changeDeckInRoom(room, rnd() < 0.5 ? pick(DECKS) : junk());
        break;
      case 6:
        toggleSpectatorInRoom(room, id, junk());
        break;
      case 7:
        changeNameInRoom(room, id, junk(), junk());
        break;
      default:
        removeUserFromRoom(room, id);
    }

    assert.ok(room.users.size <= LIMITS.MAX_USERS_PER_ROOM);
    assert.equal(typeof room.isRevealed, 'boolean');
    if (room.users.size > 0) {
      assert.ok(room.users.has(room.hostSocketId), `host inexistente (seed ${seed}, paso ${step})`);
    }
    for (const u of room.users.values()) {
      assert.equal(typeof u.isSpectator, 'boolean');
      if (u.isSpectator) assert.equal(u.vote, null, 'un observador no puede tener voto');
    }

    const projector = createRoomStateProjector(room);
    for (const recipient of room.users.keys()) {
      const view = projector.forRecipient(recipient);
      for (const p of view.participants) {
        if (!room.isRevealed && p.id !== recipient) {
          assert.equal(p.vote, null, `fuga de voto (seed ${seed}, paso ${step})`);
        }
      }
    }
  }
}

test('fuzz: 50 semillas x 300 acciones hostiles respetan las invariantes', () => {
  for (let seed = 1; seed <= 50; seed++) runSeed(seed);
});
