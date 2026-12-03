import { Peer, type DataConnection } from 'peerjs';
import type { DeckType, RoomState } from '../types';
import {
  createRoom,
  hydrateRoomFromState,
  createRoomStateProjector,
  addUserToRoom,
  removeUserFromRoom,
  castVoteInRoom,
  revealVotesInRoom,
  resetVotesInRoom,
  updateStoryInRoom,
  changeDeckInRoom,
  toggleSpectatorInRoom,
  changeNameInRoom,
  type InternalRoom,
} from './roomEngine';
import {
  LIMITS,
  generateSecureId,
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

const MAX_HOST_RETRIES = 3;
const P2P_RATE_LIMIT_WINDOW_MS = 5000;
const P2P_RATE_LIMIT_MAX_EVENTS = 60;

function sanitizeIncomingRoomState(raw: unknown): RoomState | null {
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
        timestamp: typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : Date.now(),
        average: typeof item.average === 'number' && Number.isFinite(item.average) ? item.average : null,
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

export interface P2PRoomOptions {
  roomId: string;
  roomName?: string;
  userId?: string;
  userName: string;
  avatarColor: string;
  isSpectator: boolean;
  deckType?: DeckType;
  isHostIntent?: boolean;
  initialState?: RoomState | null;
  onStateChange: (state: RoomState) => void;
  onStatusChange: (status: 'connected' | 'connecting' | 'disconnected') => void;
}

export class P2PRoomManager {
  private cleanRoomId: string;
  private roomName?: string;
  private userId: string;
  private userName: string;
  private avatarColor: string;
  private isSpectator: boolean;
  private deckType: DeckType;
  private isHostIntent: boolean;
  private lastKnownState: RoomState | null = null;
  private currentVote: string | null = null;
  private onStateChange: (state: RoomState) => void;
  private onStatusChange: (status: 'connected' | 'connecting' | 'disconnected') => void;

  private peer: Peer | null = null;
  private isHost = false;
  private internalRoom: InternalRoom | null = null;
  private connections = new Map<string, DataConnection>();
  private peerToSocketId = new Map<string, string>();
  private peerRateLimits = new Map<string, { count: number; resetAt: number }>();
  private hostConnection: DataConnection | null = null;
  private broadcastChannel: BroadcastChannel | null = null;
  private localSocketId: string;
  private isDestroyed = false;
  private hostRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private hostRetryCount = 0;

  private handleBeforeUnload = () => {
    this.destroy();
  };

  constructor(options: P2PRoomOptions) {
    this.cleanRoomId = sanitizeRoomId(options.roomId) || 'default';
    this.roomName = options.roomName;
    this.userId = sanitizeUserId(options.userId) || `u_${generateSecureId(12)}`;
    this.userName = options.userName;
    this.avatarColor = options.avatarColor;
    this.isSpectator = options.isSpectator;
    this.deckType = options.deckType || 'modified-fibonacci';
    this.isHostIntent = !!options.isHostIntent;
    this.lastKnownState = options.initialState || null;
    this.onStateChange = (state: RoomState) => {
      this.lastKnownState = state;
      options.onStateChange(state);
    };
    this.onStatusChange = options.onStatusChange;

    this.localSocketId = `p2p_${generateSecureId(10)}`;

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.handleBeforeUnload);
    }

    this.initBroadcastChannel();
    this.startP2P();
  }

  public getSocketId(): string {
    return this.localSocketId;
  }

  private initBroadcastChannel() {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.broadcastChannel = new BroadcastChannel(`scrumpoker_bc_${this.cleanRoomId}`);
        this.broadcastChannel.onmessage = (event) => {
          if (this.isDestroyed) return;
          const msg = event.data as P2PMessage;
          this.handleIncomingMessage(msg, 'local-bc');
        };
      } catch {
        // BroadcastChannel unavailable
      }
    }
  }

  private getHostPeerId(): string {
    // Alphanumeric with hyphens for PeerJS compatibility
    const safeRoom = this.cleanRoomId.replace(/[^a-z0-9]/g, '') || 'default';
    return `spoker-v2-${safeRoom}`;
  }

  private startP2P() {
    this.onStatusChange('connecting');

    if (this.isHostIntent) {
      this.tryBecomeHost();
    } else {
      this.connectAsGuest();
    }
  }

  private tryBecomeHost() {
    const hostId = this.getHostPeerId();

    try {
      this.peer = new Peer(hostId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:global.stun.twilio.com:3478' },
          ],
        },
      });

      this.peer.on('open', () => {
        if (this.isDestroyed) return;
        this.isHost = true;
        this.hostRetryCount = 0;
        this.onStatusChange('connected');

        // Setup or hydrate host internal room preserving previous state on host migration
        if (this.lastKnownState && this.lastKnownState.roomId === this.cleanRoomId) {
          this.internalRoom = hydrateRoomFromState(this.lastKnownState, this.localSocketId);
        } else {
          this.internalRoom = createRoom(
            this.cleanRoomId,
            this.roomName,
            this.deckType,
            this.localSocketId
          );
        }

        addUserToRoom(this.internalRoom, {
          socketId: this.localSocketId,
          userId: this.userId,
          name: this.userName,
          avatarColor: this.avatarColor,
          isSpectator: this.isSpectator,
          vote: this.currentVote,
        });
        this.internalRoom.hostSocketId = this.localSocketId;

        this.broadcastHostState();
      });

      this.peer.on('connection', (conn) => {
        if (this.isDestroyed || !this.isHost) return;
        this.setupHostGuestConnection(conn);
      });

      this.peer.on('error', (err: unknown) => {
        if (this.isDestroyed) return;
        const errType = isPlainObject(err) && typeof err.type === 'string' ? err.type : '';
        // If ID is already taken, retry briefly (e.g. host page reloaded) up to MAX_HOST_RETRIES, then connect as guest
        if (errType === 'unavailable-id') {
          this.peer?.destroy();
          this.peer = null;
          if (this.isHostIntent && !this.hostRetryTimer && this.hostRetryCount < MAX_HOST_RETRIES) {
            this.hostRetryCount += 1;
            this.hostRetryTimer = setTimeout(() => {
              this.hostRetryTimer = null;
              if (!this.isDestroyed && !this.peer) {
                this.tryBecomeHost();
              }
            }, 600);
          } else {
            this.hostRetryCount = 0;
            this.connectAsGuest();
          }
        } else {
          this.onStatusChange('disconnected');
        }
      });
    } catch {
      this.connectAsGuest();
    }
  }

  private connectAsGuest() {
    const guestId = `sp-guest-${this.cleanRoomId}-${generateSecureId(8)}`;

    try {
      this.peer = new Peer(guestId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:global.stun.twilio.com:3478' },
          ],
        },
      });

      this.peer.on('open', () => {
        if (this.isDestroyed) return;
        const hostId = this.getHostPeerId();
        const conn = this.peer!.connect(hostId, { reliable: true });
        this.setupGuestHostConnection(conn);
      });

      this.peer.on('error', (err: unknown) => {
        if (this.isDestroyed) return;
        const errType = isPlainObject(err) && typeof err.type === 'string' ? err.type : '';
        // If host was not found, become the host!
        if (errType === 'peer-unavailable') {
          this.peer?.destroy();
          this.peer = null;
          this.tryBecomeHost();
        } else {
          this.onStatusChange('disconnected');
        }
      });
    } catch {
      this.onStatusChange('disconnected');
    }
  }

  private isPeerRateLimited(peerKey: string): boolean {
    const now = Date.now();
    const entry = this.peerRateLimits.get(peerKey);
    if (!entry || now >= entry.resetAt) {
      this.peerRateLimits.set(peerKey, { count: 1, resetAt: now + P2P_RATE_LIMIT_WINDOW_MS });
      return false;
    }
    entry.count += 1;
    return entry.count > P2P_RATE_LIMIT_MAX_EVENTS;
  }

  private setupHostGuestConnection(conn: DataConnection) {
    let disconnected = false;

    conn.on('open', () => {
      this.connections.set(conn.peer, conn);
    });

    conn.on('data', (data) => {
      if (this.isDestroyed || this.isPeerRateLimited(conn.peer)) return;
      this.handleIncomingMessage(data, conn.peer);
    });

    const handleGuestDisconnect = () => {
      if (disconnected) return;
      disconnected = true;
      const socketId = this.peerToSocketId.get(conn.peer) || conn.peer;
      this.connections.delete(conn.peer);
      this.peerToSocketId.delete(conn.peer);
      this.peerRateLimits.delete(conn.peer);
      if (!this.isDestroyed && this.internalRoom) {
        if (removeUserFromRoom(this.internalRoom, socketId)) {
          this.broadcastHostState();
        }
      }
    };

    conn.on('close', handleGuestDisconnect);
    conn.on('error', handleGuestDisconnect);
  }

  private setupGuestHostConnection(conn: DataConnection) {
    this.hostConnection = conn;
    let connectedHostSocketId: string | null = null;
    let disconnected = false;

    conn.on('open', () => {
      if (this.isDestroyed) return;
      this.onStatusChange('connected');

      // Send join_room to host
      conn.send({
        type: 'join_room',
        payload: {
          roomId: this.cleanRoomId,
          roomName: this.roomName,
          userId: this.userId,
          name: this.userName,
          avatarColor: this.avatarColor,
          isSpectator: this.isSpectator,
          deckType: this.deckType,
          vote: this.currentVote,
          senderId: this.localSocketId,
        },
      });
    });

    conn.on('data', (data) => {
      if (this.isDestroyed || !isPlainObject(data)) return;
      if (data.type === 'room_state') {
        const sanitized = sanitizeIncomingRoomState(data.payload);
        if (!sanitized || sanitized.roomId !== this.cleanRoomId) return;
        if (!connectedHostSocketId && sanitized.hostId) {
          connectedHostSocketId = sanitized.hostId;
        }
        this.onStateChange(sanitized);
      }
    });

    const handleHostDisconnect = () => {
      if (this.isDestroyed || disconnected) return;
      disconnected = true;
      const hostToRemove = connectedHostSocketId || this.lastKnownState?.hostId;
      if (hostToRemove && this.lastKnownState) {
        const remaining = this.lastKnownState.participants.filter((p) => p.id !== hostToRemove);
        const nextHostId = remaining[0]?.id || this.localSocketId;
        this.lastKnownState = {
          ...this.lastKnownState,
          hostId: nextHostId,
          participants: remaining.map((p) => ({
            ...p,
            isHost: p.id === nextHostId,
          })),
        };
        this.onStateChange(this.lastKnownState);
      }
      this.hostConnection = null;
      // Host disconnected: try to promote self to host
      this.peer?.destroy();
      this.peer = null;
      this.tryBecomeHost();
    };

    conn.on('close', handleHostDisconnect);
    conn.on('error', handleHostDisconnect);
  }

  private broadcastHostState(notifySelf = true) {
    if (!this.internalRoom) return;

    const projector = createRoomStateProjector(this.internalRoom);

    // Notify local host
    if (notifySelf && !this.isDestroyed) {
      this.onStateChange(projector.forRecipient(this.localSocketId));
    }

    // Send to WebRTC connections
    this.connections.forEach((conn, peerId) => {
      if (conn.open) {
        const targetSocketId = this.peerToSocketId.get(peerId) || peerId;
        conn.send({ type: 'room_state', payload: projector.forRecipient(targetSocketId) });
      }
    });

    // Mirror sanitized state to BroadcastChannel (never expose secret unrevealed votes or userIds)
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({
          type: 'room_state',
          payload: projector.baseState,
        });
      } catch {
        // Ignore
      }
    }
  }

  private resolveVerifiedSenderId(msg: P2PMessage, senderPeerId: string): string | null {
    // 1. Direct local host dispatch
    if (senderPeerId === this.localSocketId) {
      return this.localSocketId;
    }

    // 2. Local BroadcastChannel tab (prevent spoofing the host's own socketId)
    if (senderPeerId === 'local-bc') {
      const payload = 'payload' in msg && isPlainObject(msg.payload) ? msg.payload : null;
      const candidate = payload ? sanitizeUserId(payload.senderId) : undefined;
      if (!candidate || candidate === this.localSocketId) return null;
      return candidate;
    }

    // 3. Remote WebRTC peer: strictly bind peer connection to a single socketId on join_room
    if (msg.type === 'join_room') {
      const existingBound = this.peerToSocketId.get(senderPeerId);
      if (existingBound) return existingBound;

      const requestedId = sanitizeUserId(msg.payload?.senderId);
      const safeId =
        requestedId &&
        requestedId !== this.localSocketId &&
        !Array.from(this.peerToSocketId.values()).includes(requestedId)
          ? requestedId
          : senderPeerId;

      this.peerToSocketId.set(senderPeerId, safeId);
      return safeId;
    }

    // Subsequent actions MUST use the socketId bound to this WebRTC DataConnection
    return this.peerToSocketId.get(senderPeerId) || null;
  }

  private handleIncomingMessage(msg: unknown, senderPeerId: string) {
    if (!isPlainObject(msg) || typeof msg.type !== 'string') return;
    const typedMsg = msg as P2PMessage;

    // If I am the Host, process action in roomEngine and broadcast!
    if (this.isHost && this.internalRoom) {
      const senderId = this.resolveVerifiedSenderId(typedMsg, senderPeerId);
      if (!senderId) return;

      // Require room membership for all actions except join_room
      if (typedMsg.type !== 'join_room' && !this.internalRoom.users.has(senderId)) {
        return;
      }

      switch (typedMsg.type) {
        case 'join_room': {
          if (!isPlainObject(typedMsg.payload)) return;
          const p = typedMsg.payload;
          if (
            addUserToRoom(this.internalRoom, {
              socketId: senderId,
              userId: typeof p.userId === 'string' ? p.userId : undefined,
              name: typeof p.name === 'string' ? p.name : 'Anónimo',
              avatarColor: typeof p.avatarColor === 'string' ? p.avatarColor : undefined,
              isSpectator: typeof p.isSpectator === 'boolean' ? p.isSpectator : false,
              vote: p.vote,
            })
          ) {
            this.broadcastHostState();
          }
          break;
        }

        case 'cast_vote': {
          if (!isPlainObject(typedMsg.payload)) return;
          if (castVoteInRoom(this.internalRoom, senderId, typedMsg.payload.vote)) {
            this.broadcastHostState();
          }
          break;
        }

        case 'reveal_votes': {
          if (!this.internalRoom.isRevealed) {
            revealVotesInRoom(this.internalRoom);
            this.broadcastHostState();
          }
          break;
        }

        case 'reset_votes': {
          resetVotesInRoom(this.internalRoom);
          this.broadcastHostState();
          break;
        }

        case 'update_story': {
          if (!isPlainObject(typedMsg.payload)) return;
          if (updateStoryInRoom(this.internalRoom, typedMsg.payload.storyTitle)) {
            this.broadcastHostState();
          }
          break;
        }

        case 'change_deck': {
          if (!isPlainObject(typedMsg.payload)) return;
          if (changeDeckInRoom(this.internalRoom, typedMsg.payload.deckType)) {
            this.broadcastHostState();
          }
          break;
        }

        case 'toggle_spectator': {
          if (!isPlainObject(typedMsg.payload)) return;
          if (toggleSpectatorInRoom(this.internalRoom, senderId, typedMsg.payload.isSpectator)) {
            this.broadcastHostState();
          }
          break;
        }

        case 'change_name': {
          if (!isPlainObject(typedMsg.payload)) return;
          if (
            changeNameInRoom(
              this.internalRoom,
              senderId,
              typedMsg.payload.name,
              typedMsg.payload.avatarColor
            )
          ) {
            this.broadcastHostState();
          }
          break;
        }

        case 'leave': {
          if (removeUserFromRoom(this.internalRoom, senderId)) {
            this.broadcastHostState();
          }
          break;
        }
      }
    } else if (!this.isHost) {
      if (typedMsg.type === 'room_state') {
        const incomingState = sanitizeIncomingRoomState(typedMsg.payload);
        if (!incomingState || incomingState.roomId !== this.cleanRoomId) return;
        if (!incomingState.isRevealed && this.currentVote !== null) {
          const hydratedParticipants = incomingState.participants.map((p) =>
            p.id === this.localSocketId ? { ...p, vote: this.currentVote, hasVoted: true } : p
          );
          this.onStateChange({ ...incomingState, participants: hydratedParticipants });
        } else {
          this.onStateChange(incomingState);
        }
      } else if (typedMsg.type === 'leave' && isPlainObject(typedMsg.payload) && this.lastKnownState) {
        const leavingId = typedMsg.payload.senderId;
        const remaining = this.lastKnownState.participants.filter((p) => p.id !== leavingId);
        if (remaining.length !== this.lastKnownState.participants.length) {
          const wasHost = this.lastKnownState.hostId === leavingId;
          const nextHostId = wasHost ? remaining[0]?.id : this.lastKnownState.hostId;
          this.lastKnownState = {
            ...this.lastKnownState,
            hostId: nextHostId,
            participants: remaining.map((p) => ({
              ...p,
              isHost: p.id === nextHostId,
            })),
          };
          this.onStateChange(this.lastKnownState);
        }
      }
    }
  }

  // Guest actions dispatched to host (and broadcast channel fallback)
  public sendAction(action: P2PMessage) {
    if (action.type === 'cast_vote') {
      this.currentVote = action.payload.vote;
    } else if (action.type === 'reset_votes' || action.type === 'change_deck') {
      this.currentVote = null;
    }

    if (this.isHost) {
      this.handleIncomingMessage(action, this.localSocketId);
    } else if (this.hostConnection && this.hostConnection.open) {
      this.hostConnection.send(action);
    } else if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage(action);
      } catch {
        // Ignore
      }
    }
  }

  public updateProfile(name: string, color?: string, spectator?: boolean) {
    this.userName = name;
    if (color) this.avatarColor = color;
    if (spectator !== undefined) {
      this.isSpectator = spectator;
      if (spectator) this.currentVote = null;
    }

    if (this.isHost && this.internalRoom) {
      changeNameInRoom(this.internalRoom, this.localSocketId, name, color);
      if (spectator !== undefined) {
        toggleSpectatorInRoom(this.internalRoom, this.localSocketId, spectator);
      }
      this.broadcastHostState();
    } else {
      this.sendAction({
        type: 'change_name',
        payload: { name, avatarColor: color, senderId: this.localSocketId },
      });
      if (spectator !== undefined) {
        this.sendAction({
          type: 'toggle_spectator',
          payload: { isSpectator: spectator, senderId: this.localSocketId },
        });
      }
    }
  }

  public destroy() {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    const leaveMessage: P2PMessage = {
      type: 'leave',
      payload: { senderId: this.localSocketId },
    };

    // Notify peers and local tabs that this user has left the room
    if (this.isHost && this.internalRoom) {
      removeUserFromRoom(this.internalRoom, this.localSocketId);
      this.broadcastHostState(false);
    } else if (this.hostConnection && this.hostConnection.open) {
      try {
        this.hostConnection.send(leaveMessage);
      } catch {
        // Ignore
      }
    }

    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage(leaveMessage);
        this.broadcastChannel.close();
      } catch {
        // Ignore
      }
      this.broadcastChannel = null;
    }

    if (this.hostRetryTimer) {
      clearTimeout(this.hostRetryTimer);
      this.hostRetryTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.handleBeforeUnload);
    }

    const activeConnections = Array.from(this.connections.values());
    const activeHostConn = this.hostConnection;
    const activePeer = this.peer;

    this.connections.clear();
    this.peerToSocketId.clear();
    this.peerRateLimits.clear();
    this.hostConnection = null;
    this.peer = null;

    // Allow outgoing leave / room_state frames to flush over WebRTC before tearing down PeerJS
    setTimeout(() => {
      activeConnections.forEach((conn) => {
        try {
          conn.close();
        } catch {
          // Ignore
        }
      });

      if (activeHostConn) {
        try {
          activeHostConn.close();
        } catch {
          // Ignore
        }
      }

      if (activePeer) {
        try {
          activePeer.destroy();
        } catch {
          // Ignore
        }
      }
    }, 60);
  }
}
