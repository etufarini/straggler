import type { BatchRequest, ProjectUndo } from '../domain/projects';
import { useLaunchEdits } from '../features/settings/useLaunchEdits';
import { useCloudModels } from '../features/cloud/useCloudModels';
import type { CloudSelection } from '../domain/cloudModels';
import { useWebSearch } from '../features/websearch/useWebSearch';
import { useServerDetails } from '../features/server/useServerDetails';
import { useUiPreferences } from './useUiPreferences';
import { useAttachments } from '../features/attachments/useAttachments';
import { useContextEstimate } from '../features/chat/useContextEstimate';
import { useConversation } from '../features/chat/useConversation';
import { useProjects } from '../features/projects/useProjects';
import { useFileSearch } from '../features/settings/useFileSearch';
import { useHuggingFace } from '../features/huggingface/useHuggingFace';
import { containTabFocus } from '../components/focus';
import type { Conversation } from '../domain/types';
import { newConversation } from '../domain/types';
import { countLabel } from '../domain/text';
import { conversationRecord } from '../domain/conversationExport';
import { serializeStorage } from '../domain/storageQueue';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  saveConversationExport,
  readSettings,
  invoke,
  isTauri,
  getCurrentWindow,
  listen,
} from '../services/desktop';
import { emptyServer, serverActive } from '../domain/types';
import { errorDetail, settingsFailure as describeSettingsFailure } from '../domain/errors';
import type { SettingsFailure } from '../domain/errors';
import { fieldSection } from '../features/settings/sections';
import type { Section } from '../features/settings/sections';
import type { Configuration, ServerStatus, Confirmation } from '../domain/types';
type Panel = 'bots' | 'models' | 'settings' | 'logs' | null;
type LaunchFocus = { opener: Element | null; chatId: string };

export interface ProjectDialog {
  kind: 'tags' | 'create' | 'edit' | 'move' | 'instructions' | 'archive' | 'delete';
  id?: string;
  conversationId?: string;
}

export function useWorkspace() {
  const [selection, setSelection] = useState<{
    scope: string;
    ids: Set<string>;
    anchor?: string;
  } | null>(null);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [config, setConfig] = useState<Configuration | null>(null);
  const [server, setServer] = useState<ServerStatus>(emptyServer);
  const launchEdits = useLaunchEdits(config, setConfig);
  const { draft } = launchEdits;
  const firstConfiguration = useRef(true);
  const selected = draft?.model || '';
  function setSelected(model: string) {
    void launchEdits.editLaunch({ model });
  }
  const [panel, updatePanel] = useState<Panel>(null);
  const modelPickerOpener = useRef<Element | null>(null);
  const initialLaunchFocus = useRef<LaunchFocus | null>(null);
  const firstLocalModelReady = useRef(false);
  const [view, setView] = useState<'chat' | 'projects' | 'project'>('chat');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectDialog, updateProjectDialog] = useState<ProjectDialog | null>(null);
  function setProjectDialog(value: ProjectDialog | null, opener?: HTMLElement) {
    if (value && conversation.temporaryRef.current) {
      leaveTemporary(() => setProjectDialog(value, opener));
      return;
    }
    // WebKit does not focus clicked buttons; make the trigger available for focus restoration.
    opener?.focus({ preventScroll: true });
    updateProjectDialog(value);
  }
  const [reviewFiles, setReviewFiles] = useState(false);
  const [projectDrafts, setProjectDrafts] = useState<Record<string, string>>({});
  const storageQueue = useRef<Promise<void>>(Promise.resolve());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [settingsFailure, setSettingsFailure] = useState<SettingsFailure | null>(null);
  const [settingsSection, setSettingsSection] = useState<Section>('overview');
  const mounted = useRef(true);
  const closeAction = useRef<() => void>(() => {});
  const native = isTauri();
  const ui = useUiPreferences();
  const cloud = useCloudModels(ui.preferences, ui.savePreferences);
  const localServerDetails = useServerDetails(server);
  const serverDetails = cloud.active?.model.details ?? localServerDetails;
  const contextSize =
    cloud.active || serverDetails?.runId === server.runId ? serverDetails?.contextSize : null;
  const modelReady = !!cloud.active || server.phase === 'ready';
  const visionSupported = serverDetails?.visionSupported === true;
  const projects = useProjects(
    storageQueue,
    server,
    config?.settings,
    serverDetails,
    !!cloud.active,
  );
  const projectBusy = useRef(projects.busy);
  projectBusy.current = projects.busy;
  const webSearch = useWebSearch(ui.preferences, ui.savePreferences);
  const conversation = useConversation(
    server,
    config?.settings,
    contextSize,
    projects,
    storageQueue,
    cloud.active,
    cloud.ensureConsent,
    serverDetails,
    config?.fileToolMinimumContext,
    config?.bashRuntimeAvailable,
    webSearch,
  );
  const currentProject = projects.projects.find(
    (project) => project.id === conversation.chat.projectId,
  );
  const attachments = useAttachments(
    conversation,
    server,
    view === 'chat' && panel !== 'settings' && panel !== 'bots',
    !!currentProject?.archived,
    visionSupported,
  );
  const contextEstimate = useContextEstimate(
    conversation.chat,
    conversation.input,
    conversation.rejectedUserId,
    config?.settings,
    server,
    serverDetails,
    contextSize,
    currentProject,
    conversation.filePlan,
    cloud.active,
    conversation.webSearchOn,
    conversation.reasoningProviderId,
  );
  const {
    chatOptionsDisabled,
    flushSaves,
    contextError,
    importChat: performImport,
    importBusy,
    importError,
    setImportError,
    exportChat,
    fileError,
    setFileError,
    fileNotice,
    editor,
    setEditor,
    editingBusy,
    beginEdit,
    saveEdit,
    regenerate,
    generationPhase,
    setChatOptions,
    conversations,
    setConversations,
    chat,
    input,
    setInput,
    storageError,
    historyReady,
    generating,
    chatRef,
    sendPromise,
    messageScroll,
    composerInput,
    updateChat,
    loadHistory,
    save,
    cancel,
    send,
    openConversation,
  } = conversation;

  function setPanel(value: Panel) {
    if ((value === 'settings' || value === 'bots') && conversation.temporaryRef.current) {
      leaveTemporary(() => updatePanel(value));
      return;
    }
    if (value) setSelection(null);
    if (value === 'models') modelPickerOpener.current = document.activeElement;
    updatePanel(value);
  }

  function leaveTemporary(proceed: () => void | Promise<void>, closing = false) {
    if (!conversation.temporaryRef.current) {
      void Promise.resolve(proceed()).catch((failure) => setError(errorDetail(failure).message));
      return;
    }
    setConfirmation({
      title: closing ? 'Quit and erase this temporary chat?' : 'Erase this temporary chat?',
      text: `Messages, attachments and the draft will be erased.${closing ? ' Chat and embedding servers will stop. Active model downloads will be paused.' : ''}`,
      actionLabel: closing ? 'Erase and quit' : 'Erase and leave',
      destructive: true,
      action: async () => {
        await conversation.finishTemporary(false, !closing);
        setServer(await invoke<ServerStatus>('server_status'));
        await proceed();
      },
      alternative: {
        label: 'Save chat',
        action: async () => {
          await conversation.finishTemporary(true, !closing);
          setServer(await invoke<ServerStatus>('server_status'));
          await proceed();
        },
      },
    });
  }

  async function beginTemporary() {
    if (conversation.temporaryRef.current) {
      leaveTemporary(beginTemporary);
      return;
    }
    if (busy || editingBusy || importBusy) return;
    setBusy(true);
    setError('');
    try {
      await cancel();
      await sendPromise.current;
      await flushSaves();
      const value = newConversation(config?.settings.chat_history);
      await invoke('temporary_begin', { id: value.id });
      conversation.enterTemporary(value);
      setServer(await invoke<ServerStatus>('server_status'));
      updatePanel(null);
      setView('chat');
      composerInput.current?.focus();
    } catch (failure) {
      setError(errorDetail(failure).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveTemporary() {
    if (busy || chatOptionsDisabled) return;
    setBusy(true);
    setError('');
    try {
      await conversation.finishTemporary(true);
      setServer(await invoke<ServerStatus>('server_status'));
    } catch (failure) {
      setError(errorDetail(failure).message);
      setServer(await invoke<ServerStatus>('server_status'));
    } finally {
      setBusy(false);
    }
  }

  const temporaryShortcut = useRef(beginTemporary);
  temporaryShortcut.current = beginTemporary;
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        void temporaryShortcut.current();
      }
    }
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, []);

  async function importChat() {
    if (conversation.temporaryRef.current) {
      leaveTemporary(importChat);
      return;
    }
    const value = await performImport((chats) =>
      setConfirmation({
        title: 'Import ' + chats.length + ' chats?',
        actionLabel: 'Import chats',
        text: 'New chats will be added outside projects. Review imported instructions before sending messages.',
        action: async () => {
          const added = await serializeStorage(storageQueue, () =>
            invoke<Conversation[]>('history_import_many', { chats }),
          );
          setConversations((current) =>
            [...added, ...current].sort((a, b) => b.updatedAt - a.updatedAt),
          );
          projects.setNotice({ message: 'Imported ' + added.length + ' chats.' });
        },
      }),
    );
    if (value) {
      setView('chat');
      setPanel(null);
    }
  }

  function openProject(id: string, files = false) {
    setSelection(null);
    if (conversation.temporaryRef.current) {
      leaveTemporary(() => openProject(id, files));
      return;
    }
    setProjectId(id);
    setView('project');
    setPanel(null);
    setReviewFiles(files);
  }
  function openProjects() {
    setSelection(null);
    if (conversation.temporaryRef.current) {
      leaveTemporary(openProjects);
      return;
    }
    setView('projects');
    setPanel(null);
  }
  function openChat(value: Conversation, preserveDraft = false) {
    setSelection(null);
    if (conversation.temporaryRef.current && value.id !== conversation.temporaryRef.current) {
      leaveTemporary(() => openChat(value));
      return;
    }
    if (value.id === conversation.chatRef.current.id) {
      setView('chat');
      setPanel(null);
      return;
    }
    openConversation(value);
    if (preserveDraft && chatRef.current.id === value.id) setInput(conversation.input);
    if (!generating && !editingBusy) {
      setView('chat');
      setPanel(null);
    }
  }
  function startProjectChat(id: string, text: string) {
    if (generating || editingBusy || storageError || !modelReady) return;
    const project = projects.current.current.find((value) => value.id === id);
    if (!project || project.archived) return;
    const context = projects.context(project);
    if (context.level === 'over' && !context.search) return;
    const value = {
      ...newConversation(config?.settings.chat_history),
      projectId: id,
      ownSystemPrompt: null,
    };
    openChat(value);
    setInput(text);
    const pending = send(undefined, text);
    setProjectDrafts((values) => ({ ...values, [id]: '' }));
    sendPromise.current = pending;
    void pending;
  }
  async function moveChat(value: Conversation, target: string | null) {
    if (value.id === chatRef.current.id) await save(chatRef.current);
    const previous = projects.current.current.find((project) => project.id === value.projectId);
    const result = await projects.moveChat(value.id, target);
    conversation.acceptStoredConversation(result.conversation);
    const destination = projects.current.current.find((project) => project.id === target);
    projects.setNotice({
      message: destination
        ? `Moved “${value.title}” to ${destination.name}.`
        : `Removed from ${previous?.name ?? 'project'}.`,
      undoToken: result.undoToken,
    });
  }
  function acceptBatch(result: ProjectUndo) {
    const removed = new Set(result.deletedConversationIds);
    const changed = new Map(result.conversations?.map((value) => [value.id, value]));
    if (removed.size || changed.size) {
      setConversations((values) =>
        values
          .filter((value) => !removed.has(value.id))
          .map((value) => changed.get(value.id) ?? value)
          .sort((a, b) => b.updatedAt - a.updatedAt),
      );
      const current = chatRef.current.id;
      const updated = changed.get(current);
      if (removed.has(current)) {
        updateChat(newConversation(config?.settings.chat_history));
        setInput('');
        setEditor(null);
      } else if (updated) updateChat(updated);
    }
    if (result.deletedProjectIds?.length) {
      setProjectDrafts((values) => {
        const next = { ...values };
        for (const id of result.deletedProjectIds ?? []) delete next[id];
        return next;
      });
    }
  }
  // Keep the open chat stable until the batch result has replaced its snapshot.
  // An existing response already locks its own chat. Native validation still
  // allows operations on unrelated chats while that response streams.
  function withStableChat(operation: () => Promise<void>) {
    return generating ? operation() : conversation.runConversationMutation(operation, false);
  }
  function applyBatch(request: BatchRequest, message: string) {
    return withStableChat(async () => {
      const result = await projects.batch(request);
      acceptBatch(result);
      projects.setNotice({ message, undoToken: result.undoToken, batch: true });
      setSelection(null);
    });
  }
  async function undoProjectAction(token: string) {
    const undo = async () => {
      const result = await projects.undo(token);
      acceptBatch(result);
      if (result.conversation) conversation.acceptStoredConversation(result.conversation);
      projects.setNotice({ message: 'Undone.' });
    };
    if (projects.notice?.batch) await withStableChat(undo);
    else await undo();
  }
  function requestDeleteChat(value: Conversation) {
    setConfirmation({
      title: 'Delete chat?',
      actionLabel: 'Delete chat',
      destructive: true,
      text: `“${value.title}” will be permanently removed from this device.`,
      action: async () => {
        await serializeStorage(storageQueue, async () => {
          await invoke('history_delete', { id: value.id });
          setConversations((values) => values.filter((item) => item.id !== value.id));
          if (chatRef.current.id === value.id)
            updateChat(newConversation(config?.settings.chat_history));
        });
      },
    });
  }

  const [settingsTarget, setSettingsTarget] = useState<string | undefined>();

  function reviewSettings(section: Section, field?: string) {
    setSettingsTarget(field);
    setSettingsSection(section);
    setPanel('settings');
  }

  function reportSettingsError(error: unknown) {
    const failure = describeSettingsFailure(error, draft);
    setSettingsFailure({ ...failure, section: settingsSection });
    if (failure.field)
      reviewSettings(
        fieldSection(failure.field),
        `setting-${failure.field === 'mtp_file' ? 'mtp' : failure.field}`,
      );
  }

  const loadConfiguration = useCallback(async () => {
    try {
      const value = await readSettings();
      if (!mounted.current) return;
      setConfig(value);
      if (firstConfiguration.current) {
        firstConfiguration.current = false;
        if (!value.serverAvailable || !value.modelsDir) {
          setSettingsSection('overview');
          setPanel('settings');
        }
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  }, []);
  const fileSearch = useFileSearch(native && (panel === null || panel === 'settings'));
  const huggingFace = useHuggingFace(() => void loadConfiguration());

  useEffect(() => {
    mounted.current = true;
    if (!native)
      return () => {
        mounted.current = false;
      };
    void loadConfiguration();
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    let ticks = 0;
    async function poll() {
      try {
        const value = await invoke<ServerStatus>('server_status');
        if (!disposed) {
          setServer(value);
          if (value.phase === 'ready' && ++ticks % 5 === 0) void loadConfiguration();
        }
      } catch (e) {
        if (!disposed) setError(String(e));
      }
      if (!disposed) timer = setTimeout(poll, 1000);
    }
    void poll();
    const close = getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      closeAction.current();
    });
    const shutdownError = listen<string>('shutdown-error', (event) => setError(event.payload));
    return () => {
      disposed = true;
      mounted.current = false;
      clearTimeout(timer);
      void close.then((unlisten) => unlisten());
      void shutdownError.then((unlisten) => unlisten());
    };
  }, [loadConfiguration, native]);

  useEffect(() => {
    if ((!panel || panel === 'settings' || panel === 'bots') && !confirmation && !projectDialog)
      return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>(
      confirmation
        ? '.confirmation-backdrop [role="alertdialog"]'
        : projectDialog
          ? '[data-project-dialog]'
          : '[role="dialog"]',
    );
    (
      dialog?.querySelector<HTMLElement>('[data-initial-focus]') ??
      dialog?.querySelector<HTMLElement>('button:not(:disabled)')
    )?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !confirmBusy) {
        if (confirmation) setConfirmation(null);
        else if (
          projectDialog &&
          !projectBusy.current &&
          dialog?.getAttribute('aria-busy') !== 'true'
        )
          setProjectDialog(null);
        else setPanel(null);
      }
      containTabFocus(event, dialog);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [panel, confirmation, confirmBusy, projectDialog]);

  const chatId = chat.id;
  const chatArchived = !!currentProject?.archived;
  useEffect(() => {
    if (firstLocalModelReady.current || server.phase !== 'ready' || busy || confirmBusy) return;
    firstLocalModelReady.current = true;
    const request = initialLaunchFocus.current;
    initialLaunchFocus.current = null;
    if (
      request?.chatId !== chatId ||
      view !== 'chat' ||
      chatArchived ||
      panel ||
      confirmation ||
      projectDialog
    )
      return;

    const focused = document.activeElement;
    // The welcome button is removed when the server starts, leaving focus on the page.
    if (focused === request.opener || (focused === document.body && !request.opener?.isConnected))
      composerInput.current?.focus();
  }, [
    server.phase,
    busy,
    confirmBusy,
    chatId,
    view,
    chatArchived,
    panel,
    confirmation,
    projectDialog,
    composerInput,
  ]);

  useEffect(() => {
    setConfirmError('');
  }, [confirmation]);

  async function stop() {
    initialLaunchFocus.current = null;
    await cancel();
    await sendPromise.current;
    await invoke('stop_server');
    setServer(await invoke<ServerStatus>('server_status'));
  }

  function requestCloudStop() {
    const model = cloud.active;
    if (!model || generating || editingBusy || cloud.busy || cloud.notice) return;
    setConfirmation({
      title: 'Stop model?',
      text: `Disable ${model.providerName} for chat until you start a model again. Your chats and saved connection are kept.`,
      actionLabel: 'Stop model',
      action: () => cloud.stopModel(model),
    });
  }

  function requestStop() {
    setConfirmation({
      title: 'Stop server?',
      destructive: true,
      text: 'Your chats are kept.',
      actionLabel: 'Stop server',
      action: stop,
    });
  }

  closeAction.current = () =>
    conversation.temporaryRef.current
      ? leaveTemporary(async () => {
          await launchEdits.finish();
          await stop();
          await ui.preferenceSaveQueue.current;
          await invoke('file_search', { request: { action: 'stop' } });
          await invoke('hf_pause_all');
          await getCurrentWindow().destroy();
        }, true)
      : setConfirmation({
          title: 'Close Straggler?',
          destructive: true,
          text: 'Any active response will be stopped and saved. Chat and embedding servers started by this app will be shut down. Active model downloads will be paused.',
          action: async () => {
            await launchEdits.finish();
            await stop();
            await flushSaves();
            await ui.preferenceSaveQueue.current;
            await invoke('file_search', { request: { action: 'stop' } });
            await invoke('hf_pause_all');
            await getCurrentWindow().destroy();
          },
          actionLabel: 'Close Straggler',
        });

  async function launch(focus: LaunchFocus | null, revision?: string) {
    if (!draft || (!selected && !revision)) return;
    initialLaunchFocus.current = focus;
    setBusy(true);
    setError('');
    try {
      await launchEdits.finish();
      if (revision) setConfig(await invoke<Configuration>('start_last_server', { revision }));
      else await invoke('start_server', { model: selected });
      const search = fileSearch.status;
      if (
        search?.settings.startWithChat &&
        search.settings.enhanced &&
        !fileSearch.busy &&
        ['stopped', 'error'].includes(search.phase)
      ) {
        void fileSearch.run({ action: 'start' });
      }
      cloud.forgetStopped();
      await cloud.reload();
      setServer(await invoke<ServerStatus>('server_status'));
      if (panel !== 'bots') setPanel(null);
    } catch (e) {
      initialLaunchFocus.current = null;
      if (errorDetail(e).field) reportSettingsError(e);
      else setError(errorDetail(e).message);
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function start(revision?: string) {
    if (busy || (!selected && !revision)) return;
    if (revision && (serverActive(server) || cloud.active || conversation.temporaryId)) return;
    const focus = firstLocalModelReady.current
      ? null
      : {
          opener: panel === 'models' ? modelPickerOpener.current : document.activeElement,
          chatId,
        };
    if (serverActive(server)) {
      setConfirmation({
        title: 'Restart server?',
        destructive: true,
        text: 'Stop the current server and load the selected configuration? Any active response will be stopped and saved.',
        action: async () => {
          await launchEdits.finish();
          await stop();
          await launch(focus);
        },
        actionLabel: 'Restart server',
      });
    } else {
      await launch(focus, revision).catch(() => {});
    }
  }

  async function useCloudModel(selection: CloudSelection) {
    if (generating || editingBusy || cloud.busy || cloud.notice) return;
    await cloud.useModel(selection);
    setServer(await invoke<ServerStatus>('server_status'));
    setPanel(null);
  }

  async function confirm(alternative = false) {
    if (!confirmation || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await (alternative && confirmation.alternative
        ? confirmation.alternative.action()
        : confirmation.action());
      setConfirmation(null);
    } catch (e) {
      setConfirmError(errorDetail(e).message);
    } finally {
      setConfirmBusy(false);
    }
  }

  const active = serverActive(server);
  const displayModel = cloud.active?.model.id ?? (active ? server.model : selected);
  const largerContextPending =
    !cloud.active &&
    !!draft &&
    !!contextEstimate.capacity &&
    Number(draft.context) > contextEstimate.capacity &&
    draft.context !== server.runningSettings?.context;
  const projectContext = currentProject && conversation.resourceContext;
  const canSubmitDraft =
    native &&
    modelReady &&
    !cloud.busy &&
    !cloud.notice &&
    (!!conversation.temporaryId || (historyReady && !storageError)) &&
    !chatOptionsDisabled &&
    !webSearch.busy &&
    !conversation.fileTools.busy &&
    !conversation.fileToolBlock &&
    !busy &&
    !editor &&
    !currentProject?.archived &&
    (!chat.projectId ||
      (projects.ready &&
        !projects.error &&
        !!currentProject &&
        (projectContext?.level !== 'over' || projectContext.search)));
  const compactionAllowed =
    canSubmitDraft &&
    contextError?.kind !== 'space-after-compaction' &&
    !conversation.compactReason();
  const canCompactDraft = compactionAllowed && contextEstimate.canMakeRoomByCompacting;
  const automaticCompaction = config?.settings.chat_auto_compact === 'on' && compactionAllowed;
  const compactOnSend =
    automaticCompaction && canCompactDraft && contextEstimate.atCompactionThreshold;
  const canSend = canSubmitDraft && (!contextEstimate.overflow || compactOnSend);

  return {
    cloud,
    compact: (target = conversation.chatRef.current, continueDraft = false) => {
      if (conversation.compactReason(target) || (continueDraft && !canCompactDraft))
        return Promise.resolve();
      setView('chat');
      setPanel(null);
      return conversation.compact(target, contextEstimate, continueDraft ? 'draft' : undefined);
    },
    compactReason: conversation.compactReason,
    changeSummary: conversation.changeSummary,
    editingSummary: conversation.editingSummary,
    beginSummaryEdit: conversation.beginSummaryEdit,
    summarizing: conversation.summarizing,
    summaryError: conversation.summaryError,
    setSummaryError: conversation.setSummaryError,
    useCloudModel,
    cloudControlDisabled: busy || cloud.busy || generating || editingBusy || !!cloud.notice,
    startSelectedCloudModel() {
      if (!cloud.selected || cloud.active) return;
      void useCloudModel(cloud.selected.selection).catch((failure) =>
        setError(errorDetail(failure).message),
      );
    },
    modelReady,
    visionSupported,
    localServerDetails,
    webSearch,
    webSearchOn: conversation.webSearchOn,
    fileTools: conversation.fileTools,
    fileToolUnavailable: conversation.fileToolUnavailable,
    bashAvailable: conversation.bashAvailable,
    fileToolContextWarning: conversation.fileToolContextWarning,
    fileToolBlock: conversation.fileToolBlock,
    fileSearch,
    huggingFace,
    temporary: !!conversation.temporaryId,
    beginTemporary,
    saveTemporary,
    projects,
    projectDrafts,
    setProjectDrafts,
    currentProject,
    projectContext,
    view,
    projectId,
    projectDialog,
    setProjectDialog,
    acceptStoredConversation: conversation.acceptStoredConversation,
    updateChatMetadata: conversation.updateChatMetadata,
    renamingChatId,
    renameChat: setRenamingChatId,
    reviewFiles,
    setReviewFiles,
    openProject,
    openProjects,
    openChat,
    projectMembers(ids: Set<string>) {
      const members = conversations.filter((value) => value.projectId && ids.has(value.projectId));
      // A rejected first send can leave the open project chat only in memory.
      if (
        chat.projectId &&
        ids.has(chat.projectId) &&
        !members.some((value) => value.id === chat.id)
      )
        members.push(chat);
      return members;
    },
    exportChats(chats: Conversation[]) {
      setConfirmation({
        title: `Export ${countLabel(chats.length, 'chat')}?`,
        actionLabel: 'Export JSON',
        text: 'Includes messages and effective instructions, which may contain private data. Omits attachments, project membership and reasoning.',
        action: async () => {
          const exportedAt = new Date().toISOString();
          const contents = JSON.stringify({
            format: 'straggler/chats',
            version: 1,
            conversations: chats.map((chat) =>
              conversationRecord(
                chat,
                false,
                exportedAt,
                config?.settings,
                projects.current.current.find((project) => project.id === chat.projectId),
              ),
            ),
          });
          if (new TextEncoder().encode(contents).length > 64 * 1024 * 1024)
            throw new Error('Select fewer chats to stay within the 64 MiB import limit.');
          if (await saveConversationExport('Chats', 'json', contents)) {
            setSelection(null);
            projects.setNotice({ message: `Exported ${countLabel(chats.length, 'chat')}.` });
          }
        },
      });
    },
    async duplicateChat(value: Conversation) {
      try {
        if (value.id === chatRef.current.id) await save(chatRef.current);
        const copy = await serializeStorage(storageQueue, () =>
          invoke<Conversation>('history_duplicate', { id: value.id }),
        );
        conversation.acceptStoredConversation(copy);
        projects.setNotice({ message: 'Chat duplicated.' });
      } catch (failure) {
        setError(errorDetail(failure).message);
      }
    },
    moveChat,
    selection,
    setSelection,
    applyBatch,
    undoProjectAction,
    requestDeleteChat,
    startProjectChat,
    ...ui,
    chatOptionsDisabled,
    searchActivity: conversation.searchActivity,
    fileSearchResult: conversation.fileSearchResult,
    attachments: { ...attachments, confirm: setConfirmation },
    contextEstimate,
    largerContextPending,
    canCompactDraft,
    compactOnSend,
    contextError,
    branchChat: conversation.branchChat,
    branchError: conversation.branchError,
    importChat,
    importBusy,
    importError,
    setImportError,
    exportChat,
    fileError,
    setFileError,
    fileNotice,
    editor,
    setEditor,
    editingBusy,
    beginEdit,
    saveEdit,
    regenerate,
    generationPhase,
    setChatOptions,
    serverDetails,
    generating,
    updateChat,
    setInput,
    setPanel,
    panel,
    config,
    conversations,
    chat,
    setConfirmation,
    setConversations,
    chatRef,
    server,
    displayModel,
    active,
    busy,
    native,
    selected,
    start,
    error,
    setError,
    storageError,
    historyReady,
    save,
    loadHistory,
    draft,
    restartForBots: async () => {
      await launchEdits.editLaunch({ context: String(config?.fileToolMinimumContext ?? 65536) });
      await launchEdits.finish();
      await stop();
      await launch(null);
    },
    launchEdits,
    acceptConfiguration: setConfig,
    acceptChatDefaults: setConfig,
    confirm,
    messageScroll,
    composerInput,
    canSend,
    send: () =>
      automaticCompaction && contextEstimate.shouldMeasureAutoCompaction
        ? conversation.compact(chat, contextEstimate, 'automatic')
        : send(),
    sendPromise,
    input,
    cancel,
    loadConfiguration,
    setSelected,
    confirmation,
    confirmError,
    confirmBusy,
    requestStop,
    requestCloudStop,
    reviewSettings,
    settingsSection,
    settingsTarget,
    setSettingsSection: (section: Section) => {
      setSettingsTarget(undefined);
      setSettingsSection(section);
    },
    settingsFailure,
    setSettingsFailure,
    reportSettingsError,
  };
}
export type WorkspaceController = ReturnType<typeof useWorkspace>;
