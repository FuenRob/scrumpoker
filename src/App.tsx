import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useScrumPoker } from './hooks/useScrumPoker';
import { useTheme } from './hooks/useTheme';
import { getStoredUserName, getStoredCrabMode, setStoredCrabMode } from './utils/storage';
import { generateSecureId } from './utils/validation';
import { Lobby } from './components/Lobby';
import { Header } from './components/Header';
import { PokerTable } from './components/PokerTable';
import { CardDeck } from './components/CardDeck';
import { Toast, type ToastMessage } from './components/Toast';
import type { LegalTab } from './components/LegalModal';
import type { DeckType } from './types';

const StatsPanel = lazy(() =>
  import('./components/StatsPanel').then((m) => ({ default: m.StatsPanel }))
);
const HistoryDrawer = lazy(() =>
  import('./components/HistoryDrawer').then((m) => ({ default: m.HistoryDrawer }))
);
const NameModal = lazy(() =>
  import('./components/NameModal').then((m) => ({ default: m.NameModal }))
);
const LegalModal = lazy(() =>
  import('./components/LegalModal').then((m) => ({ default: m.LegalModal }))
);
const CrabSwarm = lazy(() =>
  import('./components/CrabSwarm').then((m) => ({ default: m.CrabSwarm }))
);

// Extract roomId from URL (?room=xyz or hash /#/room/xyz)
function getRoomIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const queryRoom = params.get('room');
  if (queryRoom) return queryRoom.toLowerCase();

  const hash = window.location.hash;
  if (hash.includes('/room/')) {
    return hash.split('/room/')[1].split('?')[0].toLowerCase();
  }
  return null;
}

function getLegalTabFromUrl(): LegalTab | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const legalParam = params.get('legal')?.toLowerCase();

  if (legalParam === 'privacy' || legalParam === 'privacidad') return 'privacy';
  if (legalParam === 'cookies') return 'cookies';
  if (legalParam === 'terms' || legalParam === 'terminos') return 'terms';
  if (legalParam === 'notice' || legalParam === 'aviso' || legalParam === 'legal') return 'notice';

  if (hash.includes('privacidad') || hash.includes('privacy')) return 'privacy';
  if (hash.includes('cookies') || hash.includes('cookie')) return 'cookies';
  if (hash.includes('terminos') || hash.includes('terms')) return 'terms';
  if (hash.includes('aviso') || hash.includes('legal-notice') || hash.includes('aviso-legal')) return 'notice';

  return null;
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [urlRoomId, setUrlRoomId] = useState<string | null>(getRoomIdFromUrl);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(getLegalTabFromUrl);
  const [isNameModalOpen, setIsNameModalOpen] = useState<boolean>(() => !getStoredUserName());
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [crabMode, setCrabMode] = useState<boolean>(getStoredCrabMode);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const addToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    const id = `toast_${Date.now()}_${generateSecureId(4)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
    toastTimersRef.current.set(id, timer);
  }, []);

  const toggleCrabMode = useCallback(() => {
    const next = !crabMode;
    setCrabMode(next);
    setStoredCrabMode(next);
    if (next) {
      addToast('success', '🦀 ¡Modo cangrejo activado! Tu carta de café ahora es un cangrejo.');
    } else {
      addToast('info', '☕ Modo cangrejo desactivado. Has vuelto al café tradicional.');
    }
  }, [crabMode, addToast]);

  const removeToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const {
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
  } = useScrumPoker({ initialRoomId: urlRoomId });

  // Listen for browser back/forward buttons
  useEffect(() => {
    const handlePopState = () => {
      const current = getRoomIdFromUrl();
      setUrlRoomId(current);
      if (current && current !== roomId) {
        joinRoom(current);
      } else if (!current && roomId) {
        leaveRoom();
      }
      setLegalTab(getLegalTabFromUrl());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [roomId, joinRoom, leaveRoom]);

  // If user arrives directly via a shared link and already has a name, enter immediately
  useEffect(() => {
    if (
      urlRoomId &&
      userName &&
      (roomId !== urlRoomId || (!roomState && !isJoining && !joinError))
    ) {
      joinRoom(urlRoomId);
    }
  }, [urlRoomId, roomId, roomState, isJoining, joinError, userName, joinRoom]);

  // Sync URL when roomId changes
  const updateUrl = useCallback((newRoomId: string | null) => {
    const url = new URL(window.location.href);
    if (newRoomId) {
      url.searchParams.set('room', newRoomId);
      window.history.pushState({}, '', url.toString());
    } else {
      url.searchParams.delete('room');
      window.history.pushState({}, '', url.pathname);
    }
  }, []);

  const handleOpenHistory = useCallback(() => setIsHistoryOpen(true), []);
  const handleCloseHistory = useCallback(() => setIsHistoryOpen(false), []);
  const handleOpenProfile = useCallback(() => setIsNameModalOpen(true), []);
  const handleCloseNameModal = useCallback(() => setIsNameModalOpen(false), []);
  const handleOpenLegal = useCallback((tab: LegalTab) => setLegalTab(tab), []);
  const handleCloseLegal = useCallback(() => setLegalTab(null), []);

  const handleCreateRoom = useCallback(
    (newRoomId: string, roomName: string, deckType: DeckType) => {
      if (!userName) {
        setUrlRoomId(newRoomId);
        setIsNameModalOpen(true);
        return;
      }
      updateUrl(newRoomId);
      joinRoom(newRoomId, roomName, deckType);
      addToast('success', '¡Sala privada creada! Comparte el enlace con tu equipo.');
    },
    [userName, updateUrl, joinRoom, addToast]
  );

  const handleJoinRoom = useCallback(
    (targetRoomId: string) => {
      if (!userName) {
        setUrlRoomId(targetRoomId);
        setIsNameModalOpen(true);
        return;
      }
      updateUrl(targetRoomId);
      joinRoom(targetRoomId);
    },
    [userName, updateUrl, joinRoom]
  );

  const handleLeaveRoom = useCallback(() => {
    updateUrl(null);
    leaveRoom();
    setUrlRoomId(null);
    addToast('info', 'Has salido de la sala.');
  }, [updateUrl, leaveRoom, addToast]);

  const handleCopyLink = useCallback(() => {
    if (!roomId) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${roomId}`;
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        addToast('success', '¡Enlace copiado al portapapeles! Compártelo con tu equipo.');
      })
      .catch(() => {
        addToast('info', `Enlace de la sala: ${shareUrl}`);
      });
  }, [roomId, addToast]);

  const handleSaveProfile = useCallback(
    (name: string, color: string, spectator: boolean) => {
      saveUserName(name, color, spectator);
      setIsNameModalOpen(false);
      addToast('success', `Perfil actualizado: ¡Hola, ${name}!`);

      // If joining a room via link or pending room, join immediately "de golpe"
      const targetRoom = urlRoomId || roomId;
      if (targetRoom) {
        updateUrl(targetRoom);
        joinRoom(targetRoom, undefined, undefined, name);
      }
    },
    [saveUserName, addToast, urlRoomId, roomId, updateUrl, joinRoom]
  );

  const handleAddBotsInRoom = useCallback(() => {
    addDemoBots();
  }, [addDemoBots]);

  const handleDemoWithBots = useCallback(() => {
    const effectiveName = userName || 'Tú (Scrum Master)';
    if (!userName) {
      saveUserName(effectiveName, '#6366f1', false);
    }
    const demoId = `demo-${generateSecureId(4)}`;
    updateUrl(demoId);
    addDemoBots(demoId, effectiveName);
    addToast('info', '¡Modo de demostración activado con 3 compañeros bots!');
  }, [userName, saveUserName, updateUrl, addDemoBots, addToast]);

  const handleDataCleared = useCallback(() => {
    resetLocalProfile();
    setIsNameModalOpen(true);
    addToast('info', 'Se han restablecido y eliminado todos los datos de almacenamiento local.');
  }, [resetLocalProfile, addToast]);

  const isActiveRoom = Boolean(roomId && roomState);

  return (
    <>
      {isActiveRoom && roomState ? (
        <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col justify-between selection:bg-zinc-200 dark:selection:bg-zinc-800 selection:text-zinc-900 dark:selection:text-white font-sans transition-colors duration-150 overflow-x-hidden">
          {/* Header */}
          <Header
            roomState={roomState}
            userName={userName}
            avatarColor={avatarColor}
            isSpectator={isSpectator}
            isConnected={isConnected}
            connectionMode={connectionMode}
            theme={theme}
            crabMode={crabMode}
            onToggleTheme={toggleTheme}
            onCopyLink={handleCopyLink}
            onOpenHistory={handleOpenHistory}
            onOpenProfile={handleOpenProfile}
            onLeaveRoom={handleLeaveRoom}
            onChangeDeck={changeDeck}
            onUpdateStory={updateStory}
            onAddBots={handleAddBotsInRoom}
            isSimulated={isSimulated}
            onToggleCrabMode={toggleCrabMode}
            onOpenLegal={handleOpenLegal}
          />

          {/* Main Content Area */}
          <main
            className={`flex-1 flex flex-col justify-center items-center py-4 w-full transition-[padding] duration-500 ease-in-out ${
              roomState.isRevealed ? 'pb-8' : 'pb-36 sm:pb-44'
            }`}
          >
            {/* Poker Table */}
            <PokerTable
              roomState={roomState}
              currentUserId={socketId}
              currentUserName={userName}
              selectedCard={selectedCard}
              onRevealVotes={revealVotes}
              onResetVotes={resetVotes}
            />

            {/* Stats Panel (when revealed) */}
            {roomState.isRevealed && (
              <Suspense fallback={null}>
                <StatsPanel participants={roomState.participants} />
              </Suspense>
            )}
          </main>

          {/* Card Deck Tray */}
          <CardDeck
            deckType={roomState.deckType}
            selectedCard={selectedCard}
            isRevealed={roomState.isRevealed}
            isSpectator={isSpectator}
            crabMode={crabMode}
            onSelectCard={castVote}
            onToggleSpectator={toggleSpectator}
          />

          {/* History Drawer */}
          {isHistoryOpen && (
            <Suspense fallback={null}>
              <HistoryDrawer
                isOpen={isHistoryOpen}
                history={roomState.history}
                onClose={handleCloseHistory}
              />
            </Suspense>
          )}
        </div>
      ) : roomId && userName && !isNameModalOpen ? (
        <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 p-6">
          <div className="w-full max-w-md text-center space-y-5">
            <h1 className="text-2xl font-semibold">
              {joinError ? 'No se pudo entrar en la sala' : 'Conectando con la sala...'}
            </h1>
            <p role={joinError ? 'alert' : 'status'} className="text-zinc-600 dark:text-zinc-400">
              {joinError || 'Esperando confirmación de los participantes conectados.'}
            </p>
            <p className="text-xs font-mono text-zinc-500">Sala #{roomId}</p>
            <div className="flex justify-center gap-3">
              {joinError && (
                <button
                  onClick={() => joinRoom(roomId)}
                  className="rounded-lg px-4 py-2 bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  Reintentar
                </button>
              )}
              <button
                onClick={handleLeaveRoom}
                className="rounded-lg px-4 py-2 border border-zinc-300 dark:border-zinc-700"
              >
                Volver al inicio
              </button>
            </div>
          </div>
        </div>
      ) : (
        <Lobby
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onDemoWithBots={handleDemoWithBots}
          userName={userName}
          theme={theme}
          crabMode={crabMode}
          onToggleTheme={toggleTheme}
          onOpenNameModal={handleOpenProfile}
          onToggleCrabMode={toggleCrabMode}
          onOpenLegal={handleOpenLegal}
        />
      )}

      {/* Name Modal */}
      {isNameModalOpen && (
        <Suspense fallback={null}>
          <NameModal
            isOpen={isNameModalOpen}
            initialName={userName}
            initialColor={avatarColor}
            initialIsSpectator={isSpectator}
            isClosable={!!userName}
            targetRoomId={urlRoomId || (!roomState ? roomId : null)}
            onSave={handleSaveProfile}
            onClose={handleCloseNameModal}
          />
        </Suspense>
      )}

      {/* Legal & Compliance Modal */}
      {legalTab && (
        <Suspense fallback={null}>
          <LegalModal
            isOpen={Boolean(legalTab)}
            initialTab={legalTab}
            onClose={handleCloseLegal}
            onDataCleared={handleDataCleared}
          />
        </Suspense>
      )}

      {/* Crab Easter Egg Swarm */}
      {showCrabSwarm && (
        <Suspense fallback={null}>
          <CrabSwarm active={showCrabSwarm} onComplete={closeCrabSwarm} />
        </Suspense>
      )}

      {/* Floating Toasts */}
      <Toast toasts={toasts} onDismiss={removeToast} />
    </>
  );
}

export default App;
