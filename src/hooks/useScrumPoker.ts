import { useState, useEffect, useRef, useCallback } from 'react';
import type { Socket } from 'socket.io-client';
import type { RoomState, DeckType } from '../types';
import {
  STORAGE_KEYS,
  getStoredUserName,
  setStoredUserName,
  getStoredUserId,
  safeGetItem,
  safeSetItem,
} from '../utils/storage';
import type { P2PRoomManager } from '../utils/p2pRoom';
import type { P2PMessage } from '../utils/p2pProtocol';
import { buildHistoryRecord, isParticipantSelf } from '../utils/stats';

interface UseScrumPokerProps {
  initialRoomId?: string | null;
}

export type ConnectionMode = 'socket' | 'p2p' | 'offline';

function resolveServerUrl(): string | null {
  if (import.meta.env.VITE_P2P === 'true') {
    return null;
  }
  if (import.meta.env.VITE_SERVER_URL) {
    return import.meta.env.VITE_SERVER_URL;
  }
  if (typeof window === 'undefined') return null;

  const host = window.location.hostname;

  // GitHub Pages has no backend server
  if (host.endsWith('github.io')) {
    return null;
  }

  // Local development
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.') ||
    host.endsWith('.local')
  ) {
    if (window.location.port === '5173') {
      return `http://${host}:3001`;
    }
    return window.location.origin;
  }

  return window.location.origin;
}

export function useScrumPoker({ initialRoomId }: UseScrumPokerProps) {
  const [roomId, setRoomId] = useState<string | null>(
    initialRoomId ? initialRoomId.trim().toLowerCase() : null,
  );
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isJoining, setIsJoining] = useState<boolean>(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('offline');
  const [socketId, setSocketId] = useState<string>('user-self');
  const [userName, setUserName] = useState<string>(getStoredUserName);
  const [avatarColor, setAvatarColor] = useState<string>(() => {
    return safeGetItem(STORAGE_KEYS.AVATAR_COLOR) || '#6366f1';
  });
  const [isSpectator, setIsSpectator] = useState<boolean>(() => {
    return safeGetItem(STORAGE_KEYS.IS_SPECTATOR) === 'true';
  });
  const [selectedCard, setSelectedCard] = useState<string | null>(null);
  const [isSimulated, setIsSimulated] = useState<boolean>(false);
  const [showCrabSwarm, setShowCrabSwarm] = useState<boolean>(false);

  const socketRef = useRef<Socket | null>(null);
  const p2pManagerRef = useRef<P2PRoomManager | null>(null);
  const p2pSessionIdRef = useRef<number>(0);
  const prevRevealedRef = useRef<boolean>(false);
  const socketJoinedRoomRef = useRef<boolean>(false);

  // Consolidated ref for accessing latest state inside socket/P2P listeners
  const sessionRef = useRef({
    roomId,
    roomState,
    userName,
    avatarColor,
    isSpectator,
    isSimulated,
  });

  useEffect(() => {
    sessionRef.current = {
      roomId,
      roomState,
      userName,
      avatarColor,
      isSpectator,
      isSimulated,
    };
  }, [roomId, roomState, userName, avatarColor, isSpectator, isSimulated]);

  const getActiveSocketId = useCallback((): string => {
    return socketRef.current?.id || p2pManagerRef.current?.getSocketId() || 'user-self';
  }, []);

  // Unified transport dispatcher for room actions
  const dispatchRoomAction = useCallback(
    (
      socketEvent: string,
      socketPayload: Record<string, unknown> | undefined,
      buildP2PMessage: (senderId: string) => P2PMessage,
    ) => {
      if (sessionRef.current.isSimulated) return;

      if (socketRef.current?.connected) {
        if (socketPayload !== undefined) {
          socketRef.current.emit(socketEvent, socketPayload);
        } else {
          socketRef.current.emit(socketEvent);
        }
      } else if (p2pManagerRef.current) {
        p2pManagerRef.current.sendAction(buildP2PMessage(p2pManagerRef.current.getSocketId()));
      }
    },
    [],
  );

  // Handle revelation animations (confetti & crab easter egg)
  const handleRevealSideEffects = useCallback((state: RoomState) => {
    if (!prevRevealedRef.current && state.isRevealed) {
      const hasCrab = state.participants.some((p) => !p.isSpectator && p.vote === '🦀');
      if (hasCrab) {
        setShowCrabSwarm(true);
      }

      const votes = state.participants.filter((p) => !p.isSpectator && p.vote);
      if (votes.length > 1) {
        const first = votes[0].vote;
        const allSame = votes.every((v) => v.vote === first);
        if (allSame) {
          void import('canvas-confetti').then(({ default: confetti }) => {
            void confetti({
              particleCount: 100,
              spread: 70,
              origin: { y: 0.6 },
              colors: ['#6366f1', '#a855f7', '#ec4899', '#22c55e', '#eab308'],
            });
          });
        }
      }
    } else if (!state.isRevealed) {
      setShowCrabSwarm(false);
    }
    prevRevealedRef.current = state.isRevealed;
  }, []);

  const syncIncomingRoomState = useCallback(
    (state: RoomState, activeId?: string) => {
      if (
        sessionRef.current.isSimulated ||
        !sessionRef.current.roomId ||
        state.roomId !== sessionRef.current.roomId
      ) {
        return;
      }
      setRoomState(state);
      setIsJoining(false);
      setJoinError(null);
      const self = state.participants.find((p) =>
        isParticipantSelf(p, activeId, sessionRef.current.userName),
      );
      if (self) {
        if (self.vote !== null) {
          setSelectedCard(self.vote);
        } else if (!self.hasVoted) {
          setSelectedCard(null);
        }
      }
      handleRevealSideEffects(state);
    },
    [handleRevealSideEffects],
  );

  // Start P2P mode lazily only when P2P transport is actually needed (avoids bundling peerjs in Socket.IO mode)
  const startP2PMode = useCallback(
    (targetRoomId: string, roomName?: string, deckType?: DeckType, isHostIntent = false) => {
      if (socketRef.current?.connected) return;

      const sessionId = ++p2pSessionIdRef.current;
      p2pManagerRef.current?.destroy();
      p2pManagerRef.current = null;

      void Promise.all([import('../utils/p2pRoom'), import('../utils/p2pPeer')])
        .then(([{ P2PRoomManager }, { createPeer }]) => {
          if (p2pSessionIdRef.current !== sessionId || socketRef.current?.connected) return;

          const {
            userName: curName,
            avatarColor: curColor,
            isSpectator: curSpectator,
            roomState: curState,
          } = sessionRef.current;

          const manager = new P2PRoomManager({
            roomId: targetRoomId,
            roomName,
            userId: getStoredUserId(),
            userName: curName || 'Tú',
            avatarColor: curColor,
            isSpectator: curSpectator,
            deckType: deckType || 'modified-fibonacci',
            isHostIntent,
            initialState: curState && curState.roomId === targetRoomId ? curState : null,
            createPeer,
            onStateChange: (state: RoomState) => {
              syncIncomingRoomState(state, p2pManagerRef.current?.getSocketId());
            },
            onStatusChange: (status) => {
              if (socketRef.current?.connected) return;
              setIsConnected(status === 'connected');
              setConnectionMode(status === 'connected' ? 'p2p' : 'offline');
              if (status === 'disconnected') {
                setIsJoining(false);
                setJoinError(
                  'No se ha podido establecer la conexión P2P. Comprueba tu red o inténtalo de nuevo.',
                );
              }
              if (status === 'connected' && p2pManagerRef.current) {
                setSocketId(p2pManagerRef.current.getSocketId());
              }
            },
          });
          p2pManagerRef.current = manager;
          setSocketId(manager.getSocketId());
        })
        .catch(() => {
          if (p2pSessionIdRef.current !== sessionId) return;
          setIsJoining(false);
          setJoinError(
            'No se ha podido cargar el módulo P2P. Recarga la página e inténtalo de nuevo.',
          );
        });
    },
    [syncIncomingRoomState],
  );

  // Initialize socket or P2P ONCE on mount
  useEffect(() => {
    let cancelled = false;
    const serverUrl = resolveServerUrl();

    if (!serverUrl) {
      // Direct P2P mode (e.g. on GitHub Pages)
      if (sessionRef.current.roomId) {
        startP2PMode(sessionRef.current.roomId);
      }
      return () => {
        cancelled = true;
        p2pSessionIdRef.current += 1;
        p2pManagerRef.current?.destroy();
        p2pManagerRef.current = null;
      };
    }

    void import('socket.io-client')
      .then(({ io }) => {
        if (cancelled) return;

        const socket = io(serverUrl, {
          // Polling is more compatible with restrictive corporate proxies; upgrade to WebSocket when possible.
          transports: ['polling', 'websocket'],
          reconnectionAttempts: 10,
          reconnectionDelay: 1000,
          timeout: 10000,
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          setJoinError(null);
          setIsConnected(true);
          setConnectionMode('socket');
          setSocketId(socket.id || 'user-self');

          // Stop P2P fallback if socket connects
          p2pSessionIdRef.current += 1;
          if (p2pManagerRef.current) {
            p2pManagerRef.current.destroy();
            p2pManagerRef.current = null;
          }

          // Auto-rejoin if room and username are present
          const {
            roomId: curRoomId,
            userName: curName,
            avatarColor: curColor,
            isSpectator: curSpectator,
          } = sessionRef.current;
          if (curRoomId && curName) {
            setIsJoining(true);
            socket.emit('join_room', {
              roomId: curRoomId,
              userId: getStoredUserId(),
              name: curName,
              avatarColor: curColor,
              isSpectator: curSpectator,
            });
            socketJoinedRoomRef.current = true;
          }
        });

        socket.on('disconnect', () => {
          setIsConnected(false);
          setConnectionMode('offline');
          socketJoinedRoomRef.current = false;
        });

        socket.on('connect_error', () => {
          // Never fall back silently: P2P and Socket.IO rooms have independent state.
          // Mixed transports would strand participants in different rooms with the same link.
          setIsConnected(false);
          setIsJoining(false);
          setJoinError(
            'No se puede conectar con el servidor de votación. Comprueba tu conexión e inténtalo de nuevo.',
          );
        });

        socket.on('room_join_error', (payload: { code?: string; message?: string }) => {
          setIsJoining(false);
          setRoomState(null);
          setJoinError(payload?.message || 'El servidor no ha podido añadirte a la sala.');
        });

        socket.on('room_state', (state: RoomState) => {
          syncIncomingRoomState(state, socket.id);
        });
      })
      .catch(() => {
        if (cancelled) return;
        setIsConnected(false);
        setIsJoining(false);
        setJoinError('No se pudo inicializar el cliente de conexión en tiempo real.');
      });

    return () => {
      cancelled = true;
      p2pSessionIdRef.current += 1;
      socketRef.current?.disconnect();
      socketRef.current = null;
      p2pManagerRef.current?.destroy();
      p2pManagerRef.current = null;
    };
  }, [startP2PMode, syncIncomingRoomState]);

  // Join Room
  const joinRoom = useCallback(
    (targetRoomId: string, roomName?: string, deckType?: DeckType, userNameOverride?: string) => {
      const cleanId = targetRoomId.trim().toLowerCase();
      setRoomId(cleanId);
      sessionRef.current.roomId = cleanId;
      setIsJoining(true);
      setJoinError(null);
      // Do not pretend to be in a shared room until the authoritative state arrives.
      setRoomState(null);

      // Save to recent rooms
      try {
        const recent = JSON.parse(localStorage.getItem(STORAGE_KEYS.RECENT_ROOMS) || '[]');
        const updated = [cleanId, ...recent.filter((id: string) => id !== cleanId)].slice(0, 5);
        localStorage.setItem(STORAGE_KEYS.RECENT_ROOMS, JSON.stringify(updated));
      } catch {
        // Ignore storage error
      }

      const effectiveName = userNameOverride || sessionRef.current.userName || 'Tú';
      const effectiveAvatar = sessionRef.current.avatarColor;
      const effectiveSpectator = sessionRef.current.isSpectator;

      // Send to Socket.IO if connected
      if (socketRef.current?.connected) {
        socketRef.current.emit('join_room', {
          roomId: cleanId,
          roomName,
          userId: getStoredUserId(),
          name: effectiveName,
          avatarColor: effectiveAvatar,
          isSpectator: effectiveSpectator,
          deckType,
        });
        socketJoinedRoomRef.current = true;
      } else if (!resolveServerUrl()) {
        // Explicit P2P-only deployment (e.g. GitHub Pages).
        startP2PMode(cleanId, roomName, deckType, !!roomName);
      } else {
        // Socket.IO deployment: wait for connect and automatic join; never fork into P2P.
        socketRef.current?.connect();
      }
    },
    [startP2PMode],
  );

  // Leave room
  const leaveRoom = useCallback(() => {
    setRoomId(null);
    sessionRef.current.roomId = null;
    setRoomState(null);
    setIsJoining(false);
    setJoinError(null);
    sessionRef.current.roomState = null;
    setSelectedCard(null);
    setIsSimulated(false);
    sessionRef.current.isSimulated = false;
    setShowCrabSwarm(false);
    socketJoinedRoomRef.current = false;

    if (socketRef.current?.connected) {
      socketRef.current.emit('leave_room');
    }

    p2pSessionIdRef.current += 1;
    if (p2pManagerRef.current) {
      p2pManagerRef.current.destroy();
      p2pManagerRef.current = null;
    }
  }, []);

  // Cast vote (instant optimistic update)
  const castVote = useCallback(
    (card: string) => {
      if (roomState?.isRevealed) return;
      const newVote = selectedCard === card ? null : card;
      setSelectedCard(newVote);

      const currentSocketId = getActiveSocketId();
      const currentName = sessionRef.current.userName;

      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.map((p) =>
            isParticipantSelf(p, currentSocketId, currentName)
              ? { ...p, vote: newVote, hasVoted: newVote !== null }
              : p,
          ),
        };
      });

      dispatchRoomAction('cast_vote', { vote: newVote }, (senderId) => ({
        type: 'cast_vote',
        payload: { vote: newVote, senderId },
      }));
    },
    [selectedCard, roomState?.isRevealed, getActiveSocketId, dispatchRoomAction],
  );

  // Reveal votes
  const revealVotes = useCallback(() => {
    const currentState = sessionRef.current.roomState;
    if (currentState) {
      const hasCrab =
        selectedCard === '🦀' ||
        currentState.participants.some((p) => !p.isSpectator && p.vote === '🦀');
      if (hasCrab) {
        setShowCrabSwarm(true);
      }
    }

    setRoomState((prev) => {
      if (!prev) return prev;

      if (isSimulated || (!socketRef.current?.connected && !p2pManagerRef.current)) {
        const newRecord = buildHistoryRecord(prev.storyTitle, prev.participants);

        return {
          ...prev,
          isRevealed: true,
          history: newRecord ? [newRecord, ...prev.history].slice(0, 20) : prev.history,
        };
      }

      return { ...prev, isRevealed: true };
    });

    dispatchRoomAction('reveal_votes', undefined, (senderId) => ({
      type: 'reveal_votes',
      payload: { senderId },
    }));
  }, [isSimulated, selectedCard, dispatchRoomAction]);

  // Reset votes
  const resetVotes = useCallback(() => {
    setSelectedCard(null);
    setShowCrabSwarm(false);

    setRoomState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        isRevealed: false,
        participants: prev.participants.map((p) => ({
          ...p,
          vote: null,
          hasVoted: false,
        })),
      };
    });

    dispatchRoomAction('reset_votes', undefined, (senderId) => ({
      type: 'reset_votes',
      payload: { senderId },
    }));
  }, [dispatchRoomAction]);

  // Update story
  const updateStory = useCallback(
    (storyTitle: string) => {
      setRoomState((prev) => (prev ? { ...prev, storyTitle } : prev));

      dispatchRoomAction('update_story', { storyTitle }, (senderId) => ({
        type: 'update_story',
        payload: { storyTitle, senderId },
      }));
    },
    [dispatchRoomAction],
  );

  // Change deck
  const changeDeck = useCallback(
    (deckType: DeckType) => {
      setSelectedCard(null);
      setRoomState((prev) =>
        prev
          ? {
              ...prev,
              deckType,
              isRevealed: false,
              participants: prev.participants.map((p) => ({ ...p, vote: null, hasVoted: false })),
            }
          : prev,
      );

      dispatchRoomAction('change_deck', { deckType }, (senderId) => ({
        type: 'change_deck',
        payload: { deckType, senderId },
      }));
    },
    [dispatchRoomAction],
  );

  // Toggle spectator
  const toggleSpectator = useCallback(
    (spectator: boolean) => {
      setIsSpectator(spectator);
      sessionRef.current.isSpectator = spectator;
      safeSetItem(STORAGE_KEYS.IS_SPECTATOR, String(spectator));
      if (spectator) {
        setSelectedCard(null);
      }

      const currentSocketId = getActiveSocketId();
      const currentName = sessionRef.current.userName;

      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.map((p) =>
            isParticipantSelf(p, currentSocketId, currentName)
              ? {
                  ...p,
                  isSpectator: spectator,
                  vote: spectator ? null : p.vote,
                  hasVoted: spectator ? false : p.hasVoted,
                }
              : p,
          ),
        };
      });

      dispatchRoomAction('toggle_spectator', { isSpectator: spectator }, (senderId) => ({
        type: 'toggle_spectator',
        payload: { isSpectator: spectator, senderId },
      }));
    },
    [getActiveSocketId, dispatchRoomAction],
  );

  // Save / Update user name
  const saveUserName = useCallback(
    (name: string, color?: string, spectator?: boolean) => {
      const cleanName = name.trim();
      if (!cleanName) return;

      const previousName = sessionRef.current.userName;
      const currentSocketId = getActiveSocketId();

      setUserName(cleanName);
      sessionRef.current.userName = cleanName;
      setStoredUserName(cleanName);

      if (color) {
        setAvatarColor(color);
        sessionRef.current.avatarColor = color;
        safeSetItem(STORAGE_KEYS.AVATAR_COLOR, color);
      }
      if (spectator !== undefined) {
        setIsSpectator(spectator);
        sessionRef.current.isSpectator = spectator;
        safeSetItem(STORAGE_KEYS.IS_SPECTATOR, String(spectator));
      }

      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.map((p) =>
            isParticipantSelf(p, currentSocketId, previousName || cleanName)
              ? {
                  ...p,
                  name: cleanName,
                  avatarColor: color || p.avatarColor,
                  isSpectator: spectator !== undefined ? spectator : p.isSpectator,
                }
              : p,
          ),
        };
      });

      if (socketRef.current?.connected) {
        if (socketJoinedRoomRef.current) {
          socketRef.current.emit('change_name', {
            name: cleanName,
            avatarColor: color || sessionRef.current.avatarColor,
          });
          if (spectator !== undefined) {
            socketRef.current.emit('toggle_spectator', { isSpectator: spectator });
          }
        } else if (sessionRef.current.roomId) {
          socketRef.current.emit('join_room', {
            roomId: sessionRef.current.roomId,
            userId: getStoredUserId(),
            name: cleanName,
            avatarColor: color || sessionRef.current.avatarColor,
            isSpectator: spectator !== undefined ? spectator : sessionRef.current.isSpectator,
          });
          socketJoinedRoomRef.current = true;
        }
      }

      if (p2pManagerRef.current) {
        p2pManagerRef.current.updateProfile(cleanName, color, spectator);
      }
    },
    [getActiveSocketId],
  );

  // Add demo bots for simulation (loaded lazily; cleanly detaches from network room)
  const addDemoBots = useCallback(
    (demoRoomIdOverride?: string, userNameOverride?: string) => {
      setIsSimulated(true);
      sessionRef.current.isSimulated = true;
      setIsJoining(false);
      setJoinError(null);

      // Leave any active remote room so incoming server/P2P frames cannot overwrite demo mode
      if (socketRef.current?.connected && socketJoinedRoomRef.current) {
        socketRef.current.emit('leave_room');
        socketJoinedRoomRef.current = false;
      }
      p2pSessionIdRef.current += 1;
      if (p2pManagerRef.current) {
        p2pManagerRef.current.destroy();
        p2pManagerRef.current = null;
      }

      const targetRoomId = demoRoomIdOverride || sessionRef.current.roomId || 'demo-room';
      if (demoRoomIdOverride) {
        setRoomId(targetRoomId);
        sessionRef.current.roomId = targetRoomId;
      }

      const currentSocketId = getActiveSocketId();
      const {
        userName: curName,
        avatarColor: curColor,
        isSpectator: curSpectator,
      } = sessionRef.current;

      void import('../utils/demoBots').then(({ buildSimulatedRoomState }) => {
        if (!sessionRef.current.isSimulated) return;
        setRoomState((prev) =>
          buildSimulatedRoomState(demoRoomIdOverride ? null : prev, {
            roomId: targetRoomId,
            socketId: currentSocketId,
            userName: userNameOverride || curName || 'Tú (Scrum Master)',
            avatarColor: curColor,
            isSpectator: curSpectator,
            selectedCard,
          }),
        );
      });
    },
    [getActiveSocketId, selectedCard],
  );

  const resetLocalProfile = useCallback(() => {
    setUserName('');
    sessionRef.current.userName = '';
    setAvatarColor('#6366f1');
    sessionRef.current.avatarColor = '#6366f1';
    setIsSpectator(false);
    sessionRef.current.isSpectator = false;
  }, []);

  const closeCrabSwarm = useCallback(() => {
    setShowCrabSwarm(false);
  }, []);

  return {
    roomId,
    roomState,
    isConnected,
    isJoining,
    joinError,
    connectionMode,
    socketId,
    userName,
    avatarColor,
    isSpectator,
    selectedCard,
    joinRoom,
    leaveRoom,
    castVote,
    revealVotes,
    resetVotes,
    updateStory,
    changeDeck,
    toggleSpectator,
    saveUserName,
    addDemoBots,
    resetLocalProfile,
    isSimulated,
    showCrabSwarm,
    closeCrabSwarm,
  };
}
