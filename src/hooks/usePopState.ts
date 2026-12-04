import { useEffect } from 'react';

/** Suscribe `handler` al evento `popstate` (botones atrás/adelante del navegador). */
export function usePopState(handler: () => void): void {
  useEffect(() => {
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [handler]);
}
