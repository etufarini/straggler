import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '../services/desktop';
import { errorDetail } from '../domain/errors';
import type { UiPreferences } from '../domain/types';

export function useUiPreferences() {
  const [preferences, setPreferences] = useState<UiPreferences>({
    sidebarCollapsed: false,
    formattingToolbarVisible: true,
    presenceExpanded: null,
  });
  const [preferenceError, setPreferenceError] = useState('');
  const [preferencesReady, setPreferencesReady] = useState(!isTauri());
  const saved = useRef(preferences);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let disposed = false;
    if (isTauri()) {
      void invoke<UiPreferences>('preferences_read')
        .then((value) => {
          if (!disposed) {
            saved.current = value;
            setPreferences(value);
          }
        })
        .catch((error) => {
          if (!disposed) setPreferenceError(errorDetail(error).message);
        })
        .finally(() => {
          if (!disposed) setPreferencesReady(true);
        });
    }
    return () => {
      disposed = true;
    };
  }, []);

  const changePreferences = useCallback(
    (patch: Partial<UiPreferences>, display: 'optimistic' | 'after-save' = 'optimistic') => {
      const desktop = isTauri();
      if (!desktop || display === 'optimistic') {
        setPreferences((visible) => ({ ...visible, ...patch }));
      }
      if (!desktop) return Promise.resolve();

      const pending = queue.current
        .catch(() => {})
        .then(async () => {
          // A later save must not silently carry forward a rejected preference.
          const next = { ...saved.current, ...patch };
          try {
            await invoke('preferences_save', { preferences: next });
            saved.current = next;
            setPreferenceError('');
          } catch (error) {
            setPreferenceError(errorDetail(error).message);
            throw error;
          } finally {
            if (queue.current === pending) setPreferences(saved.current);
          }
        });
      queue.current = pending;
      void pending.catch(() => {});
      return pending;
    },
    [],
  );
  return {
    preferences,
    preferencesReady,
    preferenceError,
    changePreferences,
    preferenceSaveQueue: queue,
  };
}
