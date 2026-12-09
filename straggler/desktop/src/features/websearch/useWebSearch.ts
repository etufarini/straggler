import { useCallback, useEffect, useState } from 'react';
import { invoke, isTauri, listen } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import type { UiPreferences } from '../../domain/types';
import { DIRECT_SEARCH_NOTICE_VERSION, enabledDirectEngines } from '../../domain/webSearch';
import type { WebQuota, WebSearchStatus } from '../../domain/webSearch';

export function useWebSearch(
  preferences: UiPreferences,
  onPreferences: (patch: Partial<UiPreferences>) => Promise<void>,
  onKeyChanged: () => void,
) {
  const [status, setStatus] = useState<WebSearchStatus | null>(null);
  const [error, setError] = useState('');
  const [engineError, setEngineError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (remote = false) => {
    if (!isTauri()) return;
    try {
      setStatus(await invoke<WebSearchStatus>('web_search_status', { refresh: remote }));
      setError('');
    } catch (failure) {
      setError(errorDetail(failure).message);
    }
  }, []);
  async function acknowledge(provider: string) {
    setBusy(true);
    setError('');
    try {
      await onPreferences(
        provider === 'direct'
          ? { directSearchNoticeVersion: DIRECT_SEARCH_NOTICE_VERSION }
          : { webSearchNoticeSeen: true },
      );
    } catch (failure) {
      setError(errorDetail(failure).message);
      throw failure;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const pending = listen<{ provider: string; quota: WebQuota }>(
      'web_search:quota',
      ({ payload }) => {
        if (payload.provider === 'tavily' || payload.provider === 'mock')
          setStatus((previous) =>
            previous?.saved ? { ...previous, quota: payload.quota } : previous,
          );
      },
    );
    return () => {
      void pending.then((unlisten) => unlisten());
    };
  }, []);
  async function selectProvider(provider: string) {
    setBusy(true);
    setError('');
    try {
      await onPreferences({ webSearchProvider: provider });
      onKeyChanged();
      await refresh();
    } catch (failure) {
      setError(errorDetail(failure).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveKey(key: string | null) {
    setBusy(true);
    setError('');
    try {
      const updated = await invoke<WebSearchStatus>('web_search_key_save', { key });
      if (key !== null && status?.selected === 'direct' && updated.selected !== status.selected) {
        await onPreferences({ webSearchProvider: status.selected });
      }
      setStatus(updated);
      onKeyChanged();
      await refresh(key !== null);
      return true;
    } catch (failure) {
      setError(errorDetail(failure).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function saveDirectEngines(engines: string[]) {
    // Drop any search armed with the previous recipients while saving the new set.
    onKeyChanged();
    setBusy(true);
    setEngineError('');
    try {
      await onPreferences({
        directSearchEngines: engines,
        directSearchParallel: engines.includes('parallel'),
      });
    } catch (failure) {
      setEngineError(errorDetail(failure).message);
    } finally {
      setBusy(false);
    }
  }
  const engines = enabledDirectEngines(preferences, status?.directEngines ?? []);
  return {
    status,
    engines,
    available: status?.selected === 'direct' ? engines.length > 0 : !!status?.available,
    error,
    engineError,
    busy,
    acknowledge,
    refresh,
    saveKey,
    saveDirectEngines,
    selectProvider,
    preferences,
    onPreferences,
    provider: status?.providers.find((provider) => provider.id === status.selected),
    maxSearches: preferences.webSearchMaxSearches ?? 3,
  };
}
export type WebSearchController = ReturnType<typeof useWebSearch>;
