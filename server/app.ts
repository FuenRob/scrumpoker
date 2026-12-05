import express from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createRoom,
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
} from '../src/utils/roomEngine.ts';
import {
  LIMITS,
  isPlainObject,
  sanitizeDeckType,
  sanitizeRoomId,
} from '../src/utils/validation.ts';
import {
  FixedWindowRateLimiter,
  buildContentSecurityPolicy,
  getClientIp,
  getEffectiveHost,
  isOriginAllowed,
  parseAllowedOrigins,
  shouldTrustProxy,
} from './security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === 'production';
const trustProxyEnv = process.env.TRUST_PROXY;
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
const cspHeaderValue = buildContentSecurityPolicy(allowedOrigins);

const MAX_CONNECTIONS_PER_IP = Math.max(1, Number(process.env.MAX_CONNECTIONS_PER_IP) || 30);
const RATE_LIMIT_WINDOW_MS = 5000;
const RATE_LIMIT_MAX_EVENTS = 45;
const ROOM_CREATE_WINDOW_MS = 60_000;
const ROOM_CREATE_MAX_PER_IP = Math.max(1, Number(process.env.MAX_ROOM_CREATIONS_PER_IP) || 20);

const app = express();
app.disable('x-powered-by');

// Security headers for all HTTP responses
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', cspHeaderValue);

  const isHttps =
    req.secure ||
    (shouldTrustProxy(req.socket?.remoteAddress, trustProxyEnv) &&
      req.headers['x-forwarded-proto'] === 'https');
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(
  cors((req, callback) => {
    const allowed = isOriginAllowed(req.headers.origin, {
      allowedOrigins,
      requestHost: getEffectiveHost(req, trustProxyEnv),
      isProduction,
    });
    callback(null, { origin: allowed, methods: ['GET', 'POST'] });
  }),
);
app.use(express.json({ limit: '16kb' }));

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 16 * 1024, // 16 KB max frame size
  cors: {
    origin: (origin, callback) => {
      callback(
        null,
        isOriginAllowed(origin, {
          allowedOrigins,
          isProduction,
        }),
      );
    },
    methods: ['GET', 'POST'],
  },
  allowRequest: (req, callback) => {
    const allowed = isOriginAllowed(req.headers.origin, {
      allowedOrigins,
      requestHost: getEffectiveHost(req, trustProxyEnv),
      isProduction,
    });
    if (!allowed) {
      callback('Origin not allowed', false);
      return;
    }
    callback(null, true);
  },
});

const rooms = new Map<string, InternalRoom>();
const socketToRoom = new Map<string, string>();
const roomCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
const activeSocketsByIp = new Map<string, Set<string>>();

const socketEventLimiter = new FixedWindowRateLimiter(RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_EVENTS);
const roomCreationLimiter = new FixedWindowRateLimiter(
  ROOM_CREATE_WINDOW_MS,
  ROOM_CREATE_MAX_PER_IP,
);

// Periodically prune expired rate-limit entries so maps never grow unbounded
const rateLimitSweepTimer = setInterval(
  () => {
    const now = Date.now();
    socketEventLimiter.prune(now);
    roomCreationLimiter.prune(now);
  },
  5 * 60 * 1000,
);
rateLimitSweepTimer.unref();

function evictEmptyRoomIfNeeded(): boolean {
  if (rooms.size < LIMITS.MAX_ROOMS) return true;
  for (const [id, r] of rooms.entries()) {
    if (r.users.size === 0) {
      const timer = roomCleanupTimers.get(id);
      if (timer) clearTimeout(timer);
      roomCleanupTimers.delete(id);
      rooms.delete(id);
      return true;
    }
  }
  return rooms.size < LIMITS.MAX_ROOMS;
}

function broadcastRoomState(room: InternalRoom) {
  const projector = createRoomStateProjector(room);
  if (room.isRevealed) {
    // When revealed, every participant receives the exact same state payload
    io.to(room.id).emit('room_state', projector.baseState);
    return;
  }

  room.users.forEach((_, socketId) => {
    io.to(socketId).emit('room_state', projector.forRecipient(socketId));
  });
}

function getRoomForMemberSocket(socketId: string): InternalRoom | undefined {
  const roomId = socketToRoom.get(socketId);
  if (!roomId) return undefined;
  const room = rooms.get(roomId);
  if (!room || !room.users.has(socketId)) return undefined;
  return room;
}

function handleSocketLeaveRoom(socket: Socket) {
  const roomId = socketToRoom.get(socket.id);
  if (!roomId) return;
  socketToRoom.delete(socket.id);
  void socket.leave(roomId);

  const room = rooms.get(roomId);
  if (!room) return;

  removeUserFromRoom(room, socket.id);

  if (room.users.size === 0) {
    // Clean up empty room after 5 minutes
    const existingTimer = roomCleanupTimers.get(roomId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(
      () => {
        roomCleanupTimers.delete(roomId);
        const checkRoom = rooms.get(roomId);
        if (checkRoom && checkRoom.users.size === 0) {
          rooms.delete(roomId);
        }
      },
      5 * 60 * 1000,
    );
    timer.unref();
    roomCleanupTimers.set(roomId, timer);
  } else {
    broadcastRoomState(room);
  }
}

// Enforce concurrent connection limit per IP before accepting Socket.IO sessions
io.use((socket, next) => {
  const clientIp = getClientIp(socket.request, trustProxyEnv);
  const existing = activeSocketsByIp.get(clientIp);
  if (existing && existing.size >= MAX_CONNECTIONS_PER_IP) {
    next(new Error('too_many_connections'));
    return;
  }
  next();
});

io.on('connection', (socket: Socket) => {
  const clientIp = getClientIp(socket.request, trustProxyEnv);
  let ipSockets = activeSocketsByIp.get(clientIp);
  if (!ipSockets) {
    ipSockets = new Set<string>();
    activeSocketsByIp.set(clientIp, ipSockets);
  }
  if (ipSockets.size >= MAX_CONNECTIONS_PER_IP) {
    socket.disconnect(true);
    return;
  }
  ipSockets.add(socket.id);

  // Join Room
  socket.on('join_room', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id)) {
      socket.emit('room_join_error', {
        code: 'rate_limited',
        message: 'Demasiados intentos. Vuelve a probar en unos segundos.',
      });
      return;
    }
    if (!isPlainObject(payload)) {
      socket.emit('room_join_error', {
        code: 'invalid_payload',
        message: 'Los datos de acceso a la sala no son válidos.',
      });
      return;
    }

    const cleanRoomId = sanitizeRoomId(payload.roomId);
    if (!cleanRoomId) {
      socket.emit('room_join_error', {
        code: 'invalid_room_id',
        message: 'El enlace o código de sala no es válido.',
      });
      return;
    }

    const previousRoomId = socketToRoom.get(socket.id);
    if (previousRoomId && previousRoomId !== cleanRoomId) {
      handleSocketLeaveRoom(socket);
    }

    let room = rooms.get(cleanRoomId);

    const pendingTimer = roomCleanupTimers.get(cleanRoomId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      roomCleanupTimers.delete(cleanRoomId);
    }

    if (!room) {
      if (roomCreationLimiter.isLimited(clientIp)) {
        socket.emit('room_join_error', {
          code: 'rate_limited',
          message:
            'Has creado demasiadas salas recientemente. Espera un minuto e inténtalo de nuevo.',
        });
        return;
      }
      if (!evictEmptyRoomIfNeeded()) {
        socket.emit('room_join_error', {
          code: 'room_limit',
          message: 'El servidor ha alcanzado el límite de salas. Prueba más tarde.',
        });
        return;
      }
      room = createRoom(
        cleanRoomId,
        typeof payload.roomName === 'string' ? payload.roomName : undefined,
        sanitizeDeckType(payload.deckType),
        socket.id,
      );
      rooms.set(cleanRoomId, room);
    }

    const previousSocketIds = new Set(room.users.keys());
    const added = addUserToRoom(room, {
      socketId: socket.id,
      userId: typeof payload.userId === 'string' ? payload.userId : undefined,
      name: typeof payload.name === 'string' ? payload.name : 'Anónimo',
      avatarColor: typeof payload.avatarColor === 'string' ? payload.avatarColor : undefined,
      isSpectator: typeof payload.isSpectator === 'boolean' ? payload.isSpectator : false,
    });

    if (!added) {
      socket.emit('room_join_error', {
        code: 'room_full',
        message: 'Esta sala ha alcanzado el máximo de participantes.',
      });
      return;
    }

    void socket.join(cleanRoomId);
    socketToRoom.set(socket.id, cleanRoomId);

    // Clean up socketToRoom if an old socket entry was replaced on rejoin
    for (const oldSocketId of previousSocketIds) {
      if (!room.users.has(oldSocketId)) {
        socketToRoom.delete(oldSocketId);
      }
    }

    broadcastRoomState(room);
  });

  // Cast vote
  socket.on('cast_vote', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id) || !isPlainObject(payload)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    if (castVoteInRoom(room, socket.id, payload.vote)) {
      broadcastRoomState(room);
    }
  });

  // Reveal votes
  socket.on('reveal_votes', () => {
    if (socketEventLimiter.isLimited(socket.id)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room || room.isRevealed) return;

    revealVotesInRoom(room);
    broadcastRoomState(room);
  });

  // Reset votes for next round
  socket.on('reset_votes', () => {
    if (socketEventLimiter.isLimited(socket.id)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    resetVotesInRoom(room);
    broadcastRoomState(room);
  });

  // Update story / topic
  socket.on('update_story', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id) || !isPlainObject(payload)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    if (updateStoryInRoom(room, payload.storyTitle)) {
      broadcastRoomState(room);
    }
  });

  // Change deck type
  socket.on('change_deck', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id) || !isPlainObject(payload)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    if (changeDeckInRoom(room, payload.deckType)) {
      broadcastRoomState(room);
    }
  });

  // Toggle spectator mode
  socket.on('toggle_spectator', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id) || !isPlainObject(payload)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    if (toggleSpectatorInRoom(room, socket.id, payload.isSpectator)) {
      broadcastRoomState(room);
    }
  });

  // Change user name / avatar color
  socket.on('change_name', (payload: unknown) => {
    if (socketEventLimiter.isLimited(socket.id) || !isPlainObject(payload)) return;
    const room = getRoomForMemberSocket(socket.id);
    if (!room) return;

    if (changeNameInRoom(room, socket.id, payload.name, payload.avatarColor)) {
      broadcastRoomState(room);
    }
  });

  // Explicit leave room (when user clicks "Leave room" or navigates back to Lobby)
  socket.on('leave_room', () => {
    handleSocketLeaveRoom(socket);
  });

  // Disconnect
  socket.on('disconnect', () => {
    socketEventLimiter.delete(socket.id);
    const tracked = activeSocketsByIp.get(clientIp);
    if (tracked) {
      tracked.delete(socket.id);
      if (tracked.size === 0) {
        activeSocketsByIp.delete(clientIp);
      }
    }
    handleSocketLeaveRoom(socket);
  });
});

// API health endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Return JSON 404 for unknown API routes instead of falling through to SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Límite de peticiones HTTP por IP (protege el acceso al sistema de ficheros al servir la SPA y
// los estáticos). La IP respeta la lógica de proxy de confianza de getClientIp().
const httpLimiter = rateLimit({
  windowMs: 60_000,
  limit: Math.max(1, Number(process.env.MAX_HTTP_REQUESTS_PER_MIN) || 300),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req, trustProxyEnv)),
  message: { error: 'Too many requests' },
});

// Serve frontend in production
const distPath = process.env.STATIC_DIR
  ? path.resolve(process.env.STATIC_DIR)
  : path.resolve(__dirname, '../dist');
app.use(httpLimiter);
app.use(express.static(distPath));
app.use((_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'), (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: 'Not found' });
    }
  });
});

export { server, io, app, rooms, isProduction };
