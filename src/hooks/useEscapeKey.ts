import { useEffect } from 'react';

/** Ejecuta `handler` al pulsar Escape mientras `enabled` sea true. */
export function useEscapeKey(enabled: boolean, handler: (() => void) | undefined): void {
  useEffect(() => {
    if (!enabled || !handler) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, handler]);
}
