import { useCallback, useEffect, useState } from 'react';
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
