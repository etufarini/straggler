import { useCallback, useEffect, useState } from 'react';
import { invoke, isTauri, listen } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import type { UiPreferences } from '../../domain/types';
import { DIRECT_SEARCH_NOTICE_VERSION, enabledDirectEngines } from '../../domain/webSearch';
import type { WebQuota, WebSearchStatus } from '../../domain/webSearch';

export const defaultSearchLimit = 3;

function directEnginePreferences(engines: string[]) {
  return { directSearchEngines: engines, directSearchParallel: engines.includes('parallel') };
}

export function useWebSearch(
  preferences: UiPreferences,
  onPreferences: (patch: Partial<UiPreferences>) => Promise<void>,
) {
  const [status, setStatus] = useState<WebSearchStatus | null>(null);
  const [error, setError] = useState('');
  const [engineError, setEngineError] = useState('');
  const [busy, setBusy] = useState(false);
  const [disableError, setDisableError] = useState('');
  const provider = status?.providers.find((item) => item.id === status.selected);
  const engines = enabledDirectEngines(preferences, status?.directEngines ?? []);
  const available = provider?.id === 'direct' ? engines.length > 0 : !!status?.available;
  // A legacy one-message notice or an automatic fallback to another service
  // must never enable persistent searches.
  const noticeSeen =
    !!provider &&
    preferences.webSearchEnabled != null &&
    preferences.webSearchProvider === provider.id &&
    (provider.id === 'direct'
      ? (preferences.directSearchNoticeVersion ?? 0) >= DIRECT_SEARCH_NOTICE_VERSION
      : preferences.webSearchNoticeSeen === true);
  const activeProvider =
    available && noticeSeen && preferences.webSearchEnabled && !disableError && !engineError
      ? provider.id
      : undefined;
  const refresh = useCallback(async (remote = false) => {
    if (!isTauri()) return;
    try {
      setStatus(await invoke<WebSearchStatus>('web_search_status', { refresh: remote }));
      setError('');
    } catch (failure) {
      setError(errorDetail(failure).message);
    }
  }, []);
  async function setEnabled(enabled: boolean, initialEngines?: string[]) {
    if (!provider || busy) return false;
    setBusy(true);
    setError('');
    try {
      // Save recipients, the disclosure and the toggle in one preference write.
      await onPreferences({
        webSearchEnabled: enabled,
        ...(enabled && {
          webSearchProvider: provider.id,
          ...(provider.id === 'direct'
            ? { directSearchNoticeVersion: DIRECT_SEARCH_NOTICE_VERSION }
            : { webSearchNoticeSeen: true }),
          ...(initialEngines && directEnginePreferences(initialEngines)),
        }),
      });
      setDisableError('');
      return true;
    } catch (failure) {
      const message = errorDetail(failure).message;
      if (enabled) setError(message);
      else setDisableError(message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!isTauri()) return;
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
      await onPreferences({ webSearchProvider: provider, webSearchEnabled: undefined });
      setDisableError('');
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
      // Revoke persistent access before replacing the key, even if saving
      // the new credential or refreshing its status subsequently fails.
      if (preferences.webSearchEnabled && preferences.webSearchProvider !== 'direct') {
        await onPreferences({ webSearchEnabled: undefined });
        setDisableError('');
      }
      const updated = await invoke<WebSearchStatus>('web_search_key_save', { key });
      if (key !== null && status?.selected === 'direct' && updated.selected !== status.selected) {
        await onPreferences({ webSearchProvider: status.selected });
      }
      setStatus(updated);
      await refresh();
      return true;
    } catch (failure) {
      setError(errorDetail(failure).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function saveDirectEngines(engines: string[]) {
    setBusy(true);
    setEngineError('');
    try {
      await onPreferences({
        ...directEnginePreferences(engines),
        ...(preferences.webSearchProvider === 'direct' && { webSearchEnabled: undefined }),
      });
      if (preferences.webSearchProvider === 'direct') setDisableError('');
    } catch (failure) {
      setEngineError(errorDetail(failure).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    status,
    engines,
    available,
    activeProvider,
    noticeSeen,
    disableError,
    error,
    engineError,
    busy,
    setEnabled,
    refresh,
    saveKey,
    saveDirectEngines,
    selectProvider,
    preferences,
    onPreferences,
    provider,
    maxSearches: preferences.webSearchMaxSearches ?? defaultSearchLimit,
  };
}
export type WebSearchController = ReturnType<typeof useWebSearch>;
