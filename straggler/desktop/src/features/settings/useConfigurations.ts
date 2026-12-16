import { useEffect, useState } from 'react';
import type { WorkspaceController } from '../../app/useWorkspace';
import { chatDefaults } from '../../domain/chatDefaults';
import { errorDetail } from '../../domain/errors';
import type { Settings } from '../../domain/types';
import {
  configurationAction,
  chooseConfigurationImport,
  exportConfiguration,
} from '../../services/desktop';
import {
  capture,
  differs,
  parts,
  preview,
  selectedValues,
  type Setup,
  type SetupAction,
} from './configurations';

export type Editor =
  | { kind: 'new'; settings: Settings }
  | { kind: 'rename' | 'duplicate' | 'import'; name: string; setup: Setup };

export default function useConfigurations(workspace: WorkspaceController) {
  const { config, draft, setConfirmation, reviewSettings, acceptChatDefaults, setDraft, server } =
    workspace;
  const [entries, setEntries] = useState<Record<string, Setup>>({});
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [failure, setFailure] = useState('');
  const [message, setMessage] = useState('');
  const ready = !!config && workspace.native;
  const name = config?.currentProfile;
  const active = name ? entries[name] : undefined;
  const modified = !!(draft && active && differs(active, draft));

  useEffect(() => {
    if (!ready) return;
    let current = true;
    configurationAction({ kind: 'list' }).then(
      (result) => {
        if (current) setEntries(result.entries);
      },
      (error) => {
        if (current) setFailure(errorDetail(error).message);
      },
    );
    return () => {
      current = false;
    };
  }, [ready]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure('');
    setMessage('');
    try {
      await action();
    } catch (error) {
      setFailure(errorDetail(error).message);
    } finally {
      setBusy(false);
    }
  }
  async function commit(action: SetupAction, notice: string) {
    const { entries, configuration, warning } = await configurationAction(action);
    setEntries(entries);
    acceptChatDefaults(configuration);
    if (action.kind === 'activate') {
      setDraft((current) => (current ? { ...current, ...selectedValues(action.setup) } : current));
    }
    setEditor(null);
    setMessage(warning ? 'Configuration cleared. The saved library is unavailable.' : notice);
    setFailure(warning ?? '');
  }
  // Queue the snapshot behind pending chat saves, including the blur that opened the menu.
  async function snapshot() {
    if (!draft) throw new Error('Load settings first.');
    const result = await configurationAction({ kind: 'list' });
    setEntries(result.entries);
    return { ...result, values: { ...draft, ...chatDefaults(result.configuration.settings) } };
  }
  function saveNew() {
    void run(async () => setEditor({ kind: 'new', settings: (await snapshot()).values }));
  }
  function load(target: string) {
    void run(async () => {
      const { values, entries, configuration } = await snapshot();
      const setup = entries[target];
      if (!setup) throw new Error('Configuration not found.');
      const changes = preview(setup, values, configuration, server.runningSettings);
      if (!changes.length) changes.push('The included values already match.');
      setConfirmation({
        title: `Load “${target}”?`,
        text: changes.join('\n'),
        actionLabel: 'Load configuration',
        action: () =>
          commit(
            { kind: 'activate', name: target, setup },
            'Configuration loaded for review. The server was not started.',
          ),
      });
    });
  }
  function update() {
    if (!name || !active) return;
    void run(async () => {
      const { values } = await snapshot();
      const setup = capture(
        values,
        parts.filter((part) => active[part] !== undefined),
      );
      setConfirmation({
        title: 'Update configuration?',
        text: `Replace “${name}” with the current values of its included parts?`,
        actionLabel: 'Update configuration',
        destructive: true,
        action: () =>
          commit({ kind: 'save', name, replace: true, setup }, 'Configuration updated.'),
      });
    });
  }
  function remove(target: string) {
    setConfirmation({
      title: 'Delete configuration?',
      text: `Delete “${target}”? Your chats and applied model settings are kept.${target === name && active?.chat ? ' Your chat defaults will be restored.' : ''}`,
      actionLabel: 'Delete configuration',
      destructive: true,
      action: () =>
        commit({ kind: 'delete', name: target, confirmed: true }, 'Configuration deleted.'),
    });
  }
  function share(target: string) {
    setConfirmation({
      title: 'Export configuration?',
      text: 'The unencrypted JSON file may include local paths and the system prompt. Save it somewhere private.',
      actionLabel: 'Export configuration',
      action: async () => {
        if (await exportConfiguration(target, entries[target]))
          setMessage('Configuration exported.');
      },
    });
  }
  function importFile() {
    void run(async () => {
      const transfer = await chooseConfigurationImport();
      if (transfer) setEditor({ kind: 'import', ...transfer });
    });
  }
  function manage() {
    reviewSettings('profiles');
  }
  function choose(value: string) {
    if (value === '') void run(() => commit({ kind: 'leave' }, 'Configuration cleared.'));
    else if (value === ':save') saveNew();
    else if (value === ':update') update();
    else if (value === ':manage') manage();
    else load(value);
  }
  return {
    entries,
    active,
    name,
    modified,
    busy: busy || !ready,
    editor,
    setEditor,
    failure,
    setFailure,
    message,
    setMessage,
    saveNew,
    load,
    update,
    remove,
    share,
    importFile,
    manage,
    choose,
    close: () => {
      setEditor(null);
      setFailure('');
    },
    submit: (action: SetupAction) => void run(() => commit(action, 'Configuration saved.')),
  };
}
export type ConfigurationController = ReturnType<typeof useConfigurations>;
