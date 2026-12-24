import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '../services/desktop';
import { errorDetail } from '../domain/errors';
import type { UiPreferences } from '../domain/types';

type PreferenceError =
  | { operation: 'read'; message: string }
  | { operation: 'save'; message: string; pending: Promise<void> };

export function useUiPreferences() {
  const [preferences, setPreferences] = useState<UiPreferences>({
    sidebarCollapsed: false,
    formattingToolbarVisible: true,
    presenceExpanded: null,
  });
  const [preferenceError, setPreferenceError] = useState<PreferenceError | null>(null);
  const [preferencesReady, setPreferencesReady] = useState(!isTauri());
  const loaded = useRef(false);
  const saved = useRef(preferences);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let disposed = false;
    if (isTauri()) {
      void invoke<UiPreferences>('preferences_read')
        .then((value) => {
          if (!disposed) {
            saved.current = value;
            loaded.current = true;
            setPreferences(value);
          }
        })
        .catch((error) => {
          if (disposed) return;
          setPreferenceError({ operation: 'read', message: errorDetail(error).message });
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
      // Without a saved baseline only layout changes can be applied for this session.
      if (!loaded.current) {
        if (display === 'optimistic') return Promise.resolve();
        return Promise.reject(
          new Error('Restore desktop preferences and restart Straggler first.'),
        );
      }

      const pending = queue.current
        .catch(() => {})
        .then(async () => {
          // A later save must not silently carry forward a rejected preference.
          const next = { ...saved.current, ...patch };
          try {
            await invoke('preferences_save', { preferences: next });
            saved.current = next;
            setPreferenceError(null);
          } catch (error) {
            setPreferenceError({ operation: 'save', message: errorDetail(error).message, pending });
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
  function dismissPreferenceError() {
    // Close waits on this queue. Acknowledge only the rejected save on screen.
    if (preferenceError?.operation === 'save' && preferenceError.pending === queue.current)
      queue.current = Promise.resolve();
    setPreferenceError(null);
  }
  return {
    preferences,
    preferencesReady,
    preferenceError,
    dismissPreferenceError,
    changePreferences,
    savePreferences: (patch: Partial<UiPreferences>) => changePreferences(patch, 'after-save'),
    preferenceSaveQueue: queue,
  };
}
