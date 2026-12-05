import { useEffect } from 'react';

interface AutoJoinParams {
  urlRoomId: string | null;
  roomId: string | null;
  hasRoomState: boolean;
  isJoining: boolean;
  joinError: string | null;
  userName: string;
  joinRoom: (roomId: string) => void;
}

/** Si llegamos por enlace compartido y ya hay nombre guardado, entra a la sala directamente. */
export function useAutoJoin({
  urlRoomId,
  roomId,
  hasRoomState,
  isJoining,
  joinError,
  userName,
  joinRoom,
}: AutoJoinParams): void {
  useEffect(() => {
    if (
      urlRoomId &&
      userName &&
      (roomId !== urlRoomId || (!hasRoomState && !isJoining && !joinError))
    ) {
      joinRoom(urlRoomId);
    }
  }, [urlRoomId, roomId, hasRoomState, isJoining, joinError, userName, joinRoom]);
}
