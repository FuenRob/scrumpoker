import { useEffect } from 'react';

/** Programa `callback` tras `delay` ms mientras `enabled` sea true; se cancela al cambiar o desmontar. */
export function useTimeoutEffect(
  enabled: boolean,
  delay: number,
  callback: (() => void) | undefined,
): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => callback?.(), delay);
    return () => clearTimeout(timer);
  }, [enabled, delay, callback]);
}
