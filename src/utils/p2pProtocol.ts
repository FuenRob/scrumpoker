import type { DeckType, RoomState } from '../types';
import {
  LIMITS,
  isPlainObject,
  isValidVoteForDeck,
  sanitizeAvatarColor,
  sanitizeDeckType,
  sanitizeRoomId,
  sanitizeRoomName,
  sanitizeStoryTitle,
  sanitizeUserId,
  sanitizeUserName,
} from './validation';

/** Protocolo P2P puro (sin PeerJS): mensajes y saneamiento del estado entrante. Testeable en Node. */

export function sanitizeIncomingRoomState(raw: unknown): RoomState | null {
  if (!isPlainObject(raw)) return null;
  const roomId = sanitizeRoomId(raw.roomId);
  if (!roomId) return null;

  const deckType = sanitizeDeckType(raw.deckType);
  const isRevealed = Boolean(raw.isRevealed);
  const participants: RoomState['participants'] = [];

  if (Array.isArray(raw.participants)) {
    for (const item of raw.participants.slice(0, LIMITS.MAX_USERS_PER_ROOM)) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
      const safeId = sanitizeUserId(item.id);
      if (!safeId) continue;
      const isSpectator = Boolean(item.isSpectator);
      const rawVote = isValidVoteForDeck(item.vote, deckType) ? item.vote : null;
      participants.push({
        id: safeId,
        name: sanitizeUserName(item.name),
        avatarColor: sanitizeAvatarColor(item.avatarColor),
        isSpectator,
        hasVoted: !isSpectator && Boolean(item.hasVoted || rawVote !== null),
        vote: isSpectator ? null : rawVote,
        isHost: Boolean(item.isHost),
      });
    }
  }

  const history: RoomState['history'] = [];
  if (Array.isArray(raw.history)) {
    for (const item of raw.history.slice(0, 20)) {
      if (!isPlainObject(item) || typeof item.id !== 'string') continue;
      const votes: { name: string; vote: string }[] = [];
      if (Array.isArray(item.votes)) {
        for (const v of item.votes.slice(0, LIMITS.MAX_USERS_PER_ROOM)) {
          if (!isPlainObject(v) || typeof v.vote !== 'string') continue;
          votes.push({
            name: sanitizeUserName(v.name),
            vote: v.vote.slice(0, 10),
          });
        }
      }
      history.push({
        id: item.id.slice(0, 64),
        storyTitle: sanitizeStoryTitle(item.storyTitle) || 'Estimación sin título',
        timestamp:
          typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
            ? item.timestamp
            : Date.now(),
        average:
          typeof item.average === 'number' && Number.isFinite(item.average) ? item.average : null,
        agreementPercentage:
          typeof item.agreementPercentage === 'number' && Number.isFinite(item.agreementPercentage)
            ? Math.max(0, Math.min(100, Math.round(item.agreementPercentage)))
            : 0,
        votes,
      });
    }
  }

  return {
    roomId,
    roomName: sanitizeRoomName(raw.roomName, roomId),
    storyTitle: sanitizeStoryTitle(raw.storyTitle),
    deckType,
    isRevealed,
    participants,
    history,
    hostId: sanitizeUserId(raw.hostId),
  };
}

export type P2PMessage =
  | {
      type: 'join_room';
      payload: {
        roomId: string;
        roomName?: string;
        userId?: string;
        name: string;
        avatarColor?: string;
        isSpectator?: boolean;
        deckType?: DeckType;
        vote?: string | null;
        senderId: string;
      };
    }
  | { type: 'room_state'; payload: RoomState }
  | { type: 'cast_vote'; payload: { vote: string | null; senderId: string } }
  | { type: 'reveal_votes'; payload: { senderId: string } }
  | { type: 'reset_votes'; payload: { senderId: string } }
  | { type: 'update_story'; payload: { storyTitle: string; senderId: string } }
  | { type: 'change_deck'; payload: { deckType: DeckType; senderId: string } }
  | { type: 'toggle_spectator'; payload: { isSpectator: boolean; senderId: string } }
  | { type: 'change_name'; payload: { name: string; avatarColor?: string; senderId: string } }
  | { type: 'leave'; payload: { senderId: string } };

export const P2P_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'join_room',
  'room_state',
  'cast_vote',
  'reveal_votes',
  'reset_votes',
  'update_story',
  'change_deck',
  'toggle_spectator',
  'change_name',
  'leave',
]);

/** Comprueba que `msg` es un objeto con un `type` de mensaje P2P conocido; el payload se valida en cada manejador. */
export function isP2PMessage(msg: unknown): msg is P2PMessage {
  return isPlainObject(msg) && typeof msg.type === 'string' && P2P_MESSAGE_TYPES.has(msg.type);
}
