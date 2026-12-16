import { useMemo, useRef, useState } from 'react';
import { settingsForModel, type Settings, type Configuration } from '../../domain/types';
import { registry } from '../../domain/settingsRegistry';
import { errorDetail } from '../../domain/errors';
import { saveLaunchSettings, waitForSettings } from '../../services/desktop';

type Key = keyof Settings;
type Edit = {
  patch: Partial<Settings>;
  model?: string;
  timer?: ReturnType<typeof setTimeout>;
  error?: string;
};

// Keep edits above the page so navigation cannot lose a timer or an invalid field.
// Only the latest edit for a key may clear it when a queued save finishes.
export function useLaunchEdits(
  config: Configuration | null,
  accept: (value: Configuration) => void,
) {
  const pending = useRef(new Map<Key, Edit>());
  const selection = useRef(0);
  const [edits, setEdits] = useState(() => new Map<Key, Edit>());
  function publish() {
    setEdits(new Map(pending.current));
  }
  const draft = useMemo(() => {
    if (!config) return null;
    const model = edits.get('model')?.patch.model ?? config.settings.model;
    const values = { ...settingsForModel(config.settings, model, config) };
    for (const [key, edit] of edits) Object.assign(values, { [key]: edit.patch[key] });
    return values;
  }, [config, edits]);

  async function save(edit: Edit) {
    clearTimeout(edit.timer);
    edit.timer = undefined;
    try {
      const saved = await saveLaunchSettings(edit.patch, edit.model);
      accept(saved);
      for (const [key, current] of pending.current)
        if (current === edit) pending.current.delete(key);
    } catch (error) {
      edit.error = errorDetail(error).message;
    }
    publish();
  }
  function flush() {
    for (const edit of new Set(pending.current.values()))
      if (edit.timer !== undefined) void save(edit);
  }
  async function finish() {
    flush();
    await waitForSettings();
    for (const [key, edit] of pending.current)
      if (edit.error) throw { field: key, message: edit.error };
  }
  async function editLaunch(patch: Partial<Settings>, defer = false) {
    if (!draft) return;
    if (patch.model !== undefined) {
      const request = ++selection.current;
      if (patch.model === draft.model && !edits.get('model')?.error) return;
      // Never discard an invalid or still-saving override when leaving its GGUF.
      const hasLocalEdits = () =>
        [...pending.current.values()].some((edit) => edit.model !== undefined);
      if (hasLocalEdits()) {
        flush();
        await waitForSettings();
        if (request !== selection.current || hasLocalEdits()) return;
      }
    }
    const keys = Object.keys(patch) as Key[];
    const local = keys.some((key) => key !== 'model' && registry[key].scope === 'model');
    const edit: Edit = { patch, model: local ? draft.model : undefined };
    for (const key of keys) {
      clearTimeout(pending.current.get(key)?.timer);
      pending.current.set(key, edit);
    }
    publish();
    if (defer) edit.timer = setTimeout(() => void save(edit), 600);
    else await save(edit);
    return !edit.error;
  }
  const failed = [...edits].find(([, edit]) => edit.error);
  function retry() {
    if (!failed) return;
    const edit = failed[1];
    // Another change may have replaced part of a multi-field edit.
    const patch = Object.fromEntries(
      [...pending.current]
        .filter(([, value]) => value === edit)
        .map(([key]) => [key, edit.patch[key]]),
    );
    void editLaunch(patch);
  }
  function discard() {
    if (!failed) return;
    for (const [key, edit] of pending.current) if (edit === failed[1]) pending.current.delete(key);
    publish();
  }
  return {
    draft,
    editLaunch,
    flush,
    finish,
    discard,
    retry,
    failed: failed?.[0],
    fieldError: (key: Key) => edits.get(key)?.error,
  };
}
export type LaunchEdits = ReturnType<typeof useLaunchEdits>;
