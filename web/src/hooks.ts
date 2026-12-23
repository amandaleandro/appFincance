import { useCallback, useEffect, useState, useRef } from 'react';
import { errorMessage } from './api';

interface LoadState<T> {
  data?: T;
  error?: string;
  loading: boolean;
}

/** Carrega dados e recarrega quando `deps` mudam. Ignora respostas de requisições antigas. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): LoadState<T> & { reload: () => void } {
  const [state, setState] = useState<LoadState<T>>({ loading: true });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    load()
      .then((data) => live && setState({ data, loading: false }))
      .catch((err) => live && setState((s) => ({ ...s, error: errorMessage(err), loading: false })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { ...state, reload };
}

/** Faz um número "contar" até o valor novo. Sem animação para quem pediu menos movimento. */
export function useCountUp(target: number | undefined, ms = 800): number | undefined {
  const [shown, setShown] = useState<number | undefined>(undefined);
  const from = useRef(0);
  useEffect(() => {
    if (target === undefined) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setShown(target);
      from.current = target;
      return;
    }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = Math.round(start + (target - start) * eased);
      setShown(v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}
