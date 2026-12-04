import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Flag booleano que se activa con `trigger()` y vuelve a `false` tras `delay` ms.
 * Opcionalmente ejecuta `onEnd` al expirar. Limpia el temporizador al desmontar.
 */
export function useTransientFlag(
  delay: number,
  onEnd?: () => void,
): [boolean, () => void, () => void] {
  const [active, setActive] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEndRef = useRef(onEnd);

  useEffect(() => {
    onEndRef.current = onEnd;
  }, [onEnd]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const trigger = useCallback(() => {
    setActive(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setActive(false);
      onEndRef.current?.();
    }, delay);
  }, [delay]);

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setActive(false);
  }, []);

  return [active, trigger, cancel];
}
