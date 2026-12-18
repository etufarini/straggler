import type { LaunchEdits } from './useLaunchEdits';
import { useEffect, useState } from 'react';
import { readSettings, invoke, isTauri } from '../../services/desktop';
import { serverActive } from '../../domain/types';
import type { SettingsFailure } from '../../domain/errors';
import { settingsDestination } from './sections';
import type { Section } from './sections';
import type {
  ServerDetails,
  Configuration,
  Confirmation,
  Listener,
  ServerStatus,
  Settings as Values,
} from '../../domain/types';
export function useSettings({
  config,
  draft,
  launchEdits,
  server,
  accept,
  acceptChatDefaults,
  confirm,
  onError,
  onBack,
  section,
  setSection,
  failure,
  onClearError,
  serverDetails,
  target,
}: {
  config: Configuration;
  serverDetails: ServerDetails | null;
  draft: Values;
  launchEdits: LaunchEdits;
  server: ServerStatus;
  accept: (value: Configuration) => void;
  acceptChatDefaults: (value: Configuration) => void;
  confirm: (value: Confirmation) => void;
  onError: (error: unknown) => void;
  onBack: () => void;
  target?: string;
  section: Section;
  setSection: (section: Section) => void;
  failure: SettingsFailure | null;
  onClearError: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [folder, setFolder] = useState(false);
  const [forceTargets, setForceTargets] = useState<Listener[]>([]);
  useEffect(() => {
    setForceTargets([]);
  }, [draft.port]);
  const native = isTauri();
  const active = serverActive(server);
  const destination = settingsDestination(section);
  const change = (key: keyof Values, value: string, defer = false) => {
    if (failure?.field === key) onClearError();
    void launchEdits.editLaunch({ [key]: value }, defer).then((saved) => {
      if (!saved || key !== 'model' || draft.model === value) return;
      setMessage(
        value
          ? 'Loaded the saved settings for this model.'
          : 'Model settings reset to inherited values.',
      );
    });
  };

  async function chooseModelFile(kind: 'engram' | 'template' | 'mtp' | 'dspark') {
    await run(async () => {
      const path = await invoke<string | null>('choose_model_file', { kind });
      if (path === null) return;
      if (kind === 'engram') change('engram_file', path);
      else if (kind === 'template') change('chat_template_file', path);
      else launchEdits.editLaunch({ mtp: kind === 'dspark' ? 'dspark' : 'file', mtp_file: path });
    });
  }
  const fieldError = (key: keyof Values) =>
    launchEdits.fieldError(key) ??
    (failure?.field === key && failure.value === draft[key] ? failure.message : undefined);

  async function recheckPort() {
    launchEdits.flush();
    accept(await readSettings());
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    onClearError();
    try {
      await action();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  async function operation(action: string, args: string[] = [], targets: Listener[] = []) {
    await launchEdits.finish();
    return invoke<Configuration>('workspace_action', { action, arguments: args, targets });
  }

  function stopListeners(force: boolean) {
    const targets = force ? forceTargets : config.listeners;
    confirm({
      title: force
        ? 'Force these programs to quit?'
        : `Close the programs using port ${draft.port}?`,
      actionLabel: force ? 'Force quit' : 'Close programs',
      destructive: true,
      text: `${force ? 'They stop at once (SIGKILL) and may lose unsaved work.' : 'Straggler asks them to close normally (SIGTERM). Anything that depends on them may stop working.'}\n\n${targets.map((target) => target.details).join('\n')}`,
      action: async () => {
        const value = await operation('stop-listeners', [force ? 'KILL' : 'TERM'], targets);
        accept(value);
        setForceTargets(
          force
            ? []
            : value.listeners.filter((listener) =>
                targets.some(
                  (target) => listener.pid === target.pid && listener.identity === target.identity,
                ),
              ),
        );
      },
    });
  }

  return {
    chooseModelFile,
    serverDetails,
    effortLevels:
      server.model === draft.model && server.runId === serverDetails?.runId
        ? (serverDetails?.effortLevels ?? [])
        : [],
    config,
    draft,
    launchEdits,
    server,
    accept,
    acceptChatDefaults,
    confirm,
    onBack,
    section: destination.section,
    target: target ?? destination.target,
    setSection,
    busy,
    message,
    folder,
    setFolder,
    forceTargets,
    native,
    active,
    change,
    recheckPort,
    run,
    operation,
    stopListeners,
    failure,
    fieldError,
  };
}
export type SettingsController = ReturnType<typeof useSettings>;
export type SettingsProps = Parameters<typeof useSettings>[0];
