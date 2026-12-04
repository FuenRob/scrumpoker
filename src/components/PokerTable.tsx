import React from 'react';
import {
  Eye,
  RotateCcw,
  Crown,
  CheckCircle2,
  Coffee,
  HelpCircle,
  Loader2,
  Lock,
} from 'lucide-react';
import { CrabIcon } from './CrabIcon';
import type { RoomState } from '../types';
import { isParticipantSelf } from '../utils/stats';

interface PokerTableProps {
  roomState: RoomState;
  currentUserId?: string;
  currentUserName?: string;
  selectedCard?: string | null;
  onRevealVotes: () => void;
  onResetVotes: () => void;
}

export const PokerTable: React.FC<PokerTableProps> = React.memo(
  ({ roomState, currentUserId, currentUserName, selectedCard, onRevealVotes, onResetVotes }) => {
    const voters = roomState.participants.filter((p) => !p.isSpectator);
    const votedCount = voters.filter((p) => p.hasVoted).length;
    const allVoted = voters.length > 0 && votedCount === voters.length;

    return (
      <div className="w-full flex flex-col items-center justify-center py-4 sm:py-6 px-3 sm:px-4 md:px-6 font-sans">
        <div className="w-full max-w-5xl lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[1440px] relative transition-all duration-300">
          {/* Minimalist Felt Table */}
          <div className="w-full min-h-[360px] sm:min-h-[400px] rounded-3xl bg-white/70 dark:bg-zinc-900/30 border border-zinc-200/90 dark:border-zinc-800/80 p-5 sm:p-7 md:p-9 flex flex-col items-center justify-between relative overflow-hidden backdrop-blur-sm shadow-sm dark:shadow-none transition-colors duration-150">
            {/* Subtle minimal center accent */}
            <div className="absolute inset-x-8 sm:inset-x-12 top-1/2 -translate-y-1/2 h-44 rounded-full border border-zinc-200/80 dark:border-zinc-800/40 pointer-events-none" />

            {/* Table Center: Actions & Status */}
            <div className="my-auto z-10 flex flex-col items-center text-center max-w-md py-4">
              {!roomState.isRevealed ? (
                <div className="flex flex-col items-center gap-2.5">
                  {/* Counter status pill */}
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-100 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {voters.length === 0 ? (
                      <span>Esperando participantes...</span>
                    ) : allVoted ? (
                      <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 stroke-[1.8]" />
                        Todos han votado ({votedCount}/{voters.length})
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                        Han votado {votedCount} de {voters.length}
                      </span>
                    )}
                  </div>

                  <h2 className="text-xl sm:text-2xl font-normal text-zinc-900 dark:text-zinc-100 tracking-tight">
                    {allVoted ? '¿Revelar estimaciones?' : 'Votación en curso'}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 font-light max-w-xs mb-5 sm:mb-6">
                    {selectedCard
                      ? 'Tu carta está registrada. Pulsa en Revelar cuando todos hayan votado.'
                      : 'Selecciona una carta en la barra inferior para registrar tu estimación.'}
                  </p>

                  {/* Primary Action Button */}
                  <button
                    onClick={onRevealVotes}
                    disabled={votedCount === 0}
                    className={`mt-2 flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium text-xs sm:text-sm transition-all cursor-pointer shadow-sm ${
                      votedCount > 0
                        ? 'bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-white dark:hover:bg-zinc-200 dark:text-zinc-950 active:scale-95'
                        : 'bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-400 dark:text-zinc-600 cursor-not-allowed opacity-60'
                    }`}
                  >
                    <Eye className="w-4 h-4 stroke-[1.8]" />
                    <span>Revelar cartas</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2.5 animate-fade-in">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 stroke-[1.8]" />
                    <span>Cartas desveladas</span>
                  </div>

                  <h2 className="text-xl sm:text-2xl font-normal text-zinc-900 dark:text-zinc-100 tracking-tight">
                    Resultado de la ronda
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 font-light max-w-xs mb-5 sm:mb-6">
                    Revisa las estadísticas abajo e inicia una nueva votación cuando queráis.
                  </p>

                  {/* Reset Button */}
                  <button
                    onClick={onResetVotes}
                    className="mt-2 flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium text-xs sm:text-sm bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100 border border-zinc-300 dark:border-zinc-700 active:scale-95 transition-all cursor-pointer shadow-sm"
                  >
                    <RotateCcw className="w-4 h-4 stroke-[1.8]" />
                    <span>Nueva votación</span>
                  </button>
                </div>
              )}
            </div>

            {/* Participants Seats */}
            <div className="w-full z-10 pt-4">
              <div className="flex flex-wrap items-start justify-center gap-x-3 sm:gap-x-4 md:gap-5 lg:gap-6 gap-y-4 sm:gap-y-6 transition-all duration-200">
                {roomState.participants.map((participant) => {
                  const isHost = participant.id === roomState.hostId;
                  const isCurrentPlayer = isParticipantSelf(
                    participant,
                    currentUserId,
                    currentUserName,
                  );

                  const displayVote =
                    isCurrentPlayer && selectedCard !== null ? selectedCard : participant.vote;
                  const hasVoted = participant.hasVoted || (isCurrentPlayer && !!selectedCard);

                  return (
                    <div
                      key={participant.id}
                      className="flex flex-col items-center w-24 sm:w-28 shrink-0 transition-transform duration-200 hover:scale-[1.02]"
                    >
                      {/* Card container - strictly identical fixed size for all players */}
                      <div className="w-16 h-24 sm:w-20 sm:h-28 shrink-0 perspective-1000 flex items-center justify-center">
                        {participant.isSpectator ? (
                          /* Spectator Slot */
                          <div className="w-full h-full rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800/80 bg-zinc-100/40 dark:bg-zinc-950/40 flex flex-col items-center justify-center text-zinc-400 dark:text-zinc-600">
                            <Eye className="w-4 h-4 mb-0.5 stroke-[1.5]" />
                            <span className="text-[10px] uppercase tracking-wider font-medium">
                              Mira
                            </span>
                          </div>
                        ) : !hasVoted ? (
                          /* Empty Slot (Waiting to vote) */
                          <div
                            className={`w-full h-full rounded-2xl border border-dashed flex flex-col items-center justify-center gap-1.5 transition-colors ${
                              isCurrentPlayer
                                ? 'border-zinc-400 dark:border-zinc-600 bg-zinc-100/50 dark:bg-zinc-900/40 text-zinc-600 dark:text-zinc-300'
                                : 'border-zinc-300 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-950/30 text-zinc-400 dark:text-zinc-600'
                            }`}
                          >
                            {isCurrentPlayer ? (
                              <>
                                <span className="text-base">🃏</span>
                                <span className="text-[10px] font-medium text-center text-zinc-600 dark:text-zinc-400">
                                  Tu carta
                                </span>
                              </>
                            ) : (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin text-zinc-400 dark:text-zinc-700" />
                                <span className="text-[10px] font-light text-zinc-400 dark:text-zinc-500">
                                  Pensando
                                </span>
                              </>
                            )}
                          </div>
                        ) : !roomState.isRevealed ? (
                          /* Voted but HIDDEN: Identical dimensions and 1px border */
                          isCurrentPlayer ? (
                            /* Current Player: Face-up to user with lock */
                            <div className="w-full h-full rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-between p-2 sm:p-2.5 shadow-sm animate-zoom-in">
                              <div className="w-full flex justify-between items-center text-[10px] font-bold text-zinc-400 dark:text-zinc-500">
                                <span>
                                  {displayVote === '🦀' ? (
                                    <CrabIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                                  ) : (
                                    displayVote
                                  )}
                                </span>
                                <Lock className="w-3 h-3 text-zinc-400 dark:text-zinc-500 stroke-[1.8]" />
                              </div>
                              <div className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-white tracking-tight flex items-center justify-center">
                                {displayVote === '🦀' ? (
                                  <CrabIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                                ) : displayVote === '☕' ? (
                                  <Coffee className="w-6 h-6 text-amber-600 dark:text-amber-400" />
                                ) : displayVote === '?' ? (
                                  <HelpCircle className="w-6 h-6 text-zinc-500 dark:text-zinc-400" />
                                ) : (
                                  displayVote
                                )}
                              </div>
                              <div className="w-full flex justify-end text-[10px] font-bold text-zinc-400 dark:text-zinc-500 rotate-180">
                                {displayVote === '🦀' ? (
                                  <CrabIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                                ) : (
                                  displayVote
                                )}
                              </div>
                            </div>
                          ) : (
                            /* Other Players: Card Face Down with identical dimensions */
                            <div className="w-full h-full rounded-2xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 flex flex-col items-center justify-between p-2 sm:p-2.5 relative shadow-sm">
                              <div className="w-full flex justify-between text-[9px] font-mono text-zinc-400 dark:text-zinc-600">
                                <span>•</span>
                                <span>•</span>
                              </div>
                              <div className="w-6 h-6 rounded-full bg-zinc-200 dark:bg-zinc-800/80 border border-zinc-300 dark:border-zinc-700/60 flex items-center justify-center text-zinc-600 dark:text-zinc-300 text-xs font-medium">
                                ✓
                              </div>
                              <div className="w-full flex justify-between text-[9px] font-mono text-zinc-400 dark:text-zinc-600">
                                <span>•</span>
                                <span>•</span>
                              </div>
                            </div>
                          )
                        ) : (
                          /* Revealed for ALL players */
                          <div className="w-full h-full rounded-2xl bg-white text-zinc-950 border border-zinc-200 shadow-sm flex flex-col items-center justify-between p-2 sm:p-2.5 animate-zoom-in">
                            <div className="w-full flex justify-start text-[10px] font-bold text-zinc-500">
                              {displayVote === '🦀' ? (
                                <CrabIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                              ) : (
                                displayVote
                              )}
                            </div>
                            <div className="text-2xl sm:text-3xl font-bold text-zinc-950 tracking-tight flex items-center justify-center">
                              {displayVote === '🦀' ? (
                                <CrabIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                              ) : displayVote === '☕' ? (
                                <Coffee className="w-6 h-6 text-amber-600" />
                              ) : displayVote === '?' ? (
                                <HelpCircle className="w-6 h-6 text-zinc-600" />
                              ) : (
                                displayVote
                              )}
                            </div>
                            <div className="w-full flex justify-end text-[10px] font-bold text-zinc-500 rotate-180">
                              {displayVote === '🦀' ? (
                                <CrabIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                              ) : (
                                displayVote
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Participant Avatar & Name Section */}
                      <div className="flex flex-col items-center text-center w-full mt-2.5">
                        <div className="relative">
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-white font-bold text-[11px] shadow-sm ${
                              isCurrentPlayer
                                ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950'
                                : ''
                            }`}
                            style={{ backgroundColor: participant.avatarColor }}
                          >
                            {participant.name ? participant.name.charAt(0).toUpperCase() : '?'}
                          </div>
                          {isHost && (
                            <div
                              title="Anfitrión de la sala"
                              className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-amber-500 flex items-center justify-center shadow-xs"
                            >
                              <Crown className="w-2 h-2" />
                            </div>
                          )}
                        </div>

                        {/* Participant Name: Full name displayed without truncation */}
                        <div className="min-h-[2.25rem] flex flex-col items-center justify-start mt-1.5 w-full">
                          <span
                            title={participant.name}
                            className="text-xs font-medium text-zinc-800 dark:text-zinc-200 break-words leading-snug w-full px-0.5"
                          >
                            {participant.name}
                            {isCurrentPlayer && (
                              <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-normal ml-1 whitespace-nowrap">
                                (Tú)
                              </span>
                            )}
                          </span>

                          {participant.isSpectator && (
                            <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-light mt-0.5">
                              Observador
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  },
);
