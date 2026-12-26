import { useEffect, useState } from 'react';
import type { WorkspaceController } from '../../app/useWorkspace';

import { usePromptPresets } from '../prompts/PromptPresets';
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
  includedParts,
  preview,
  type Setup,
  type SetupAction,
} from './configurations';

export type Editor =
  | { kind: 'new'; settings: Settings }
  | { kind: 'rename' | 'duplicate' | 'import'; name: string; setup: Setup };

export default function useConfigurations(workspace: WorkspaceController) {
  const {
    config,
    draft,
    setConfirmation,
    reviewSettings,
    acceptChatDefaults,
    launchEdits,
    server,
  } = workspace;
  const [entries, setEntries] = useState<Record<string, Setup>>({});
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [failure, setFailure] = useState('');
  const [message, setMessage] = useState('');
  const { presets } = usePromptPresets();
  const ready = !!config && workspace.native;
  const name = config?.currentProfile;
  const active = name ? entries[name] : undefined;
  const modified = !!(draft && active && differs(active, draft));

  useEffect(() => {
    if (!ready) return;
    let current = true;
    configurationAction({ kind: 'list' }).then(
      (result) => {
        if (current) {
          setEntries(result.entries);
          const refreshed = result.configuration;
          if (refreshed.defaultChat) acceptChatDefaults(refreshed);
        }
      },
      (error) => {
        if (current) setFailure(errorDetail(error).message);
      },
    );
    return () => {
      current = false;
    };
  }, [ready, presets, acceptChatDefaults]);

  useEffect(() => {
    if (!message || failure || busy) return;
    const timeout = window.setTimeout(() => setMessage(''), 3500);
    return () => window.clearTimeout(timeout);
  }, [message, failure, busy]);

  function dismiss() {
    setFailure('');
    setMessage('');
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    dismiss();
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
    setEditor(null);
    setMessage(warning ? 'Configuration cleared. The saved library is unavailable.' : notice);
    setFailure(warning ?? '');
  }
  // Queue the snapshot behind pending chat saves, including the blur that opened the menu.
  async function snapshot() {
    if (!draft) throw new Error('Load settings first.');
    await launchEdits.finish();
    const result = await configurationAction({ kind: 'list' });
    setEntries(result.entries);
    return result;
  }
  function saveNew() {
    void run(async () =>
      setEditor({ kind: 'new', settings: (await snapshot()).configuration.settings }),
    );
  }
  function load(target: string) {
    void run(async () => {
      const { entries, configuration } = await snapshot();
      const setup = entries[target];
      if (!setup) throw new Error('Configuration not found.');
      const changes = preview(setup, configuration, server.runningSettings);
      if (!changes.length) changes.push('The included values already match.');
      setConfirmation({
        title: `Load “${target}”?`,
        text: changes.join('\n'),
        actionLabel: 'Load configuration',
        action: () =>
          commit(
            { kind: 'activate', name: target, setup },
            'Configuration loaded. The server was not started.',
          ),
      });
    });
  }
  function update() {
    if (!name || !active) return;
    void run(async () => {
      const { configuration } = await snapshot();
      const setup = capture(configuration.settings, includedParts(active));
      setConfirmation({
        title: 'Update configuration?',
        text:
          `Replace “${name}” with the current values of its included parts?` +
          (active.promptId && setup.chat?.chat_system_prompt !== active.chat?.chat_system_prompt
            ? ' Editing the prompt replaces the preset link with custom text.'
            : ''),
        actionLabel: 'Update configuration',
        destructive: true,
        action: () =>
          commit({ kind: 'save', name, replace: true, setup }, 'Configuration updated.'),
      });
    });
  }
  function setPrompt(target: string, preset: string | null, text: string) {
    const expected = entries[target];
    const adding = !expected.chat;
    setConfirmation({
      title: 'Update system prompt?',
      text: [
        adding && 'This adds Chat with your default chat settings.',
        preset
          ? 'Future edits to this preset will apply automatically.'
          : 'The configuration will use an independent copy of the text.',
        'Replace the system prompt in “' + target + '”?',
      ]
        .filter(Boolean)
        .join(' '),
      actionLabel: 'Save prompt',
      action: () =>
        commit({ kind: 'prompt', name: target, expected, preset, text }, 'System prompt saved.'),
    });
  }
  function remove(target: string) {
    setConfirmation({
      title: 'Delete configuration?',
      text: `Delete “${target}”? Your chats and saved model settings are kept.${target === name && active?.chat ? ' Your chat defaults will be restored.' : ''}`,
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
  const lastLaunch =
    !workspace.active && !workspace.modelReady && !workspace.temporary ? server.lastLaunch : null;
  function choose(value: string) {
    if (value === '') void run(() => commit({ kind: 'leave' }, 'Configuration cleared.'));
    else if (value === ':launch') {
      if (lastLaunch) void workspace.start(lastLaunch.revision);
    } else if (value === ':save') saveNew();
    else if (value === ':update') update();
    else if (value === ':manage') manage();
    else load(value);
  }
  return {
    entries,
    options: Object.keys(entries)
      .sort()
      .map((value) => ({ value, label: value })),
    lastLaunch,
    launchDisabled: !config?.serverAvailable || workspace.busy || busy || !ready,
    active,
    name,
    modified,
    busy: busy || !ready,
    editor,
    setEditor,
    failure,
    message,
    dismiss,
    saveNew,
    load,
    update,
    setPrompt,
    remove,
    share,
    importFile,
    manage,
    choose,
    close: () => {
      setEditor(null);
      setFailure('');
    },
    confirm: setConfirmation,
    batch: async (changes: import('./configurations').SetupChange[]) => {
      await launchEdits.finish();
      await commit(
        { kind: 'batch', changes, confirmed: true, active: name ?? null },
        'Configurations updated.',
      );
    },
    submit: (action: SetupAction) => void run(() => commit(action, 'Configuration saved.')),
  };
}
export type ConfigurationController = ReturnType<typeof useConfigurations>;
