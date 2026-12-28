import { useCallback, useEffect, useRef, useState } from 'react';
import { fileSearch } from '../../services/desktop';
import type { SearchRequest, SearchStatus } from '../../domain/fileSearch';

export function useFileSearch(active: boolean) {
  const [status, setStatus] = useState<SearchStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const run = useCallback(async (request: SearchRequest) => {
    const current = ++sequence.current;
    const edit = request.action !== 'status';
    if (edit) {
      setBusy(true);
      setError('');
    }
    try {
      const next = await fileSearch(request);
      if (current === sequence.current) setStatus(next);
    } catch (e) {
      if (current === sequence.current) setError(String(e));
    } finally {
      if (edit) setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!busy && active) void run({ action: 'status' });
  }, [active, busy, run]);
  useEffect(() => {
    if (busy || !status || (!active && status.phase !== 'loading')) return;
    if (status.phase !== 'loading' && !status.indexing && status.phase !== 'ready') return;
    const timer = setTimeout(
      () => void run({ action: 'status' }),
      status.phase === 'loading' ? 750 : 3000,
    );
    return () => clearTimeout(timer);
  }, [active, busy, status, run]);
  return { status, busy, error, run };
}
export type SearchController = ReturnType<typeof useFileSearch>;
