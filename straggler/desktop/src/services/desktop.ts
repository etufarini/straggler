import type { Setup, SetupAction, Library } from '../features/settings/configurations';
import { settingsForModel } from '../domain/types';
import type { ChatDefaultValues } from '../domain/chatDefaults';
import type { Configuration, Settings } from '../domain/types';
import { exportFileName } from '../domain/conversationExport';
import type { ConversationExportExtension } from '../domain/conversationExport';
import type { PresetText, SystemPromptPreset } from '../domain/systemPrompts';
import { documentTypes } from '../domain/attachments';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import type { DragDropEvent } from '@tauri-apps/api/webview';
import { approximatePromptTokens, approximateTokens, attachmentTypes } from '../domain/attachments';
import type { SearchSelection } from '../domain/fileRetrieval';
import type { Attachment, Conversation, ProjectPassage } from '../domain/types';
import type { BackendRelease } from '../domain/backendRelease';
import { projectTokenEstimateCharacters, projectContextState } from '../domain/projectContext';
import type {
  Project,
  ProjectMutation,
  ProjectConversationMutation,
  ProjectDeletion,
  BatchRequest,
  BatchResult,
  ProjectUndo,
} from '../domain/projects';
import { save as nativeSave, open as nativeOpen } from '@tauri-apps/plugin-dialog';
import type { SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import {
  Channel as NativeChannel,
  invoke as nativeInvoke,
  isTauri as nativeAvailable,
} from '@tauri-apps/api/core';
import { getCurrentWindow as nativeWindow } from '@tauri-apps/api/window';
import { listen as nativeListen } from '@tauri-apps/api/event';
import type { UnlistenFn } from '@tauri-apps/api/event';
import type { Scenario } from './fixtures';
import type {
  AgentsPreview,
  FileChangeLog,
  FilePreferences,
  FileReviewReport,
  FileSettings,
  FileToolConnection,
  FileUndoChoice,
  FileUndoError,
  RecoveryList,
} from '../domain/fileTools';

// Fixture code is loaded only by the development server and is excluded from releases.
const scenario = import.meta.env.DEV ? new URLSearchParams(location.search).get('scenario') : null;
const fixture = scenario
  ? import('./fixtures').then((module) => {
      if (!module.scenarios.includes(scenario as Scenario))
        throw new Error(`Unknown development scenario: ${scenario}`);
      return module.createFixture(scenario as Scenario);
    })
  : null;
export const isTauri = () => !!fixture || nativeAvailable();
export const isFixture = () => !!fixture;

export type DesktopCommand =
  | 'bot_action'
  | 'bot_pick'
  | 'bot_import'
  | 'bot_save'
  | 'cloud_status'
  | 'cloud_add_provider'
  | 'cloud_models_show'
  | 'cloud_key_save'
  | 'cloud_models_refresh'
  | 'cloud_use_model'
  | 'cloud_stop_model'
  | 'system_prompts_export'
  | 'system_prompts_list'
  | 'system_prompt_save'
  | 'system_prompt_delete'
  | 'system_prompts_batch'
  | 'configurations_export'
  | 'system_prompts_import'
  | 'system_prompts_read_import'
  | 'web_search_status'
  | 'web_search_key_save'
  | 'file_tools_connect'
  | 'file_tools_remembered'
  | 'file_tools_preferences'
  | 'file_tools_set_preferences'
  | 'file_tools_agents'
  | 'file_tools_set_agents'
  | 'file_tools_resume'
  | 'file_tools_disconnect'
  | 'file_tools_review'
  | 'file_tools_review_all'
  | 'file_tools_changes'
  | 'file_tools_undo'
  | 'file_recovery_list'
  | 'file_recovery_restore'
  | 'file_recovery_delete'
  | 'file_recovery_batch'
  | 'open_web_url'
  | 'preferences_read'
  | 'preferences_save'
  | 'configuration'
  | 'backend_release'
  | 'apply_settings'
  | 'save_chat_defaults'
  | 'configuration_action'
  | 'choose_configuration_import'
  | 'workspace_action'
  | 'choose_model_file'
  | 'choose_models_folder'
  | 'create_models_folder'
  | 'models_folder_info'
  | 'hf_token_status'
  | 'hf_token_save'
  | 'hf_search'
  | 'hf_repository'
  | 'hf_download_start'
  | 'hf_downloads'
  | 'hf_download_control'
  | 'hf_pause_all'
  | 'file_search'
  | 'start_server'
  | 'start_last_server'
  | 'server_status'
  | 'server_details'
  | 'stop_server'
  | 'generate'
  | 'cancel_generation'
  | 'temporary_begin'
  | 'temporary_finish'
  | 'temporary_attachment_add'
  | 'temporary_attachment_remove'
  | 'tokenize_text'
  | 'prompt_tokens'
  | 'import_status'
  | 'attachment_add'
  | 'attachment_remove'
  | 'attachment_download'
  | 'read_conversation_imports'
  | 'history_import_many'
  | 'history_create'
  | 'history_branch'
  | 'history_duplicate'
  | 'write_export'
  | 'history_list'
  | 'history_search_text'
  | 'history_save'
  | 'history_delete'
  | 'projects_list'
  | 'attachment_search'
  | 'project_search'
  | 'project_file_text'
  | 'project_save'
  | 'project_duplicate'
  | 'project_export'
  | 'project_file_add'
  | 'project_file_remove'
  | 'project_files_remove'
  | 'attachments_remove'
  | 'project_move_chat'
  | 'project_batch'
  | 'project_delete'
  | 'project_undo';

export async function invoke<T = void>(
  command: DesktopCommand,
  args?: Record<string, unknown>,
): Promise<T> {
  if (fixture) return (await fixture).invoke(command, args) as Promise<T>;
  if (!nativeAvailable())
    throw new Error('Native desktop services are unavailable in this preview.');
  return nativeInvoke<T>(command, args);
}

export function searchChatMessages(query: string): Promise<string[]> {
  return invoke('history_search_text', { query });
}

export function getBackendRelease(): Promise<BackendRelease> {
  return invoke<BackendRelease>('backend_release');
}

export class Channel<T> {
  private native = fixture ? null : new NativeChannel<T>();
  private receive: (value: T) => void = () => {};
  set onmessage(callback: (value: T) => void) {
    this.receive = callback;
    if (this.native) this.native.onmessage = callback;
  }
  get onmessage() {
    return this.receive;
  }
  toJSON() {
    return this.native?.toJSON();
  }
}

export function getCurrentWindow() {
  if (!fixture) return nativeWindow();
  return {
    onCloseRequested: async (callback: (event: { preventDefault: () => void }) => void) => {
      const close = () => callback({ preventDefault: () => {} });
      window.addEventListener('straggler-fixture-close', close);
      return () => window.removeEventListener('straggler-fixture-close', close);
    },
    destroy: async () => {},
  };
}

export function listen<T>(
  event: string,
  handler: (event: { payload: T }) => void,
): Promise<UnlistenFn> {
  if (!fixture) return nativeListen<T>(event, handler);
  const listener = (value: Event) => handler({ payload: (value as CustomEvent<T>).detail });
  window.addEventListener(`straggler-fixture-event:${event}`, listener);
  return Promise.resolve(() =>
    window.removeEventListener(`straggler-fixture-event:${event}`, listener),
  );
}

async function chooseSavePath(options: SaveDialogOptions & { defaultPath: string }) {
  return fixture ? (await fixture).chooseSavePath(options.defaultPath) : nativeSave(options);
}

export async function saveConversationExport(
  title: string,
  extension: ConversationExportExtension,
  contents: string,
): Promise<boolean> {
  const path = await chooseSavePath({
    title: extension === 'md' ? 'Export Markdown transcript' : 'Export chat as JSON',
    defaultPath: exportFileName(title, extension),
    filters: [{ name: extension === 'md' ? 'Markdown' : 'JSON chat', extensions: [extension] }],
  });
  if (!path) return false;
  await invoke('write_export', { path, contents });
  return true;
}

export async function chooseConversationImport(): Promise<string[] | null> {
  if (fixture) {
    const path = await (await fixture).chooseImportPath();
    return path ? [path] : null;
  }
  return nativeOpen({
    title: 'Import JSON chats',
    multiple: true,
    directory: false,
    filters: [{ name: 'JSON chat', extensions: ['json'] }],
  });
}

export type ImportProgress = { page: number; total: number; stopping: boolean; saving: boolean };
export function importStatus(id: string, stop = false) {
  return invoke<ImportProgress | null>('import_status', { id, stop });
}
export async function addAttachment(id: string, path: string, importId?: string) {
  return invoke<Conversation>('attachment_add', { id, path, importId });
}
export async function removeAttachment(id: string, attachmentId: string) {
  return invoke<Conversation>('attachment_remove', { id, attachmentId });
}
export async function downloadAttachment(id: string, attachment: Attachment): Promise<boolean> {
  const destination = await chooseSavePath({
    title: 'Download attachment',
    defaultPath: attachment.name,
  });
  if (!destination) return false;
  await invoke('attachment_download', { id, attachmentId: attachment.id, destination });
  return true;
}

export type { DragDropEvent };
export async function chooseAttachmentFiles(project = false): Promise<string[]> {
  if (fixture) return (await fixture).chooseAttachmentFiles();
  const paths = await nativeOpen({
    title: 'Attach files',
    multiple: true,
    directory: false,
    filters: [
      {
        name: project ? 'Documents' : 'Documents and images',
        extensions: [...(project ? documentTypes : attachmentTypes)],
      },
    ],
  });
  return paths || [];
}
export async function watchAttachmentDrop(
  handler: (event: DragDropEvent) => void,
): Promise<UnlistenFn> {
  if (fixture) return (await fixture).watchAttachmentDrop(handler);
  if (!nativeAvailable()) return () => {};
  return getCurrentWebview().onDragDropEvent((event) => handler(event.payload));
}
export interface TokenEstimate {
  tokens: number;
  source: 'server' | 'approximate';
  templated?: boolean;
}
export async function estimateTextTokens(content: string): Promise<TokenEstimate> {
  // Avoid materializing millions of token IDs for an import preview. Actual
  // requests still go through prompt measurement and the server context gate.
  if (content.length > 1024 * 1024)
    return { tokens: approximateTokens(content), source: 'approximate' };
  try {
    return { tokens: await invoke<number>('tokenize_text', { content }), source: 'server' };
  } catch {
    return { tokens: approximateTokens(content), source: 'approximate' };
  }
}
export async function estimatePromptTokens(
  messages: { role: string; content: string }[],
): Promise<TokenEstimate> {
  try {
    const result = await invoke<{ tokens: number; templated: boolean }>('prompt_tokens', {
      messages,
    });
    return { ...result, source: 'server' };
  } catch {
    return {
      tokens: approximatePromptTokens(messages),
      source: 'approximate',
    };
  }
}

async function fileLookup(
  command: 'attachment_search' | 'project_search',
  args: Record<string, unknown>,
) {
  const result = await invoke<ProjectPassage[] | { passages: ProjectPassage[]; enhanced: boolean }>(
    command,
    { ...args, includeMethod: true },
  );
  return Array.isArray(result) ? { passages: result, enhanced: false } : result;
}

export function searchAttachments(
  id: string,
  temporary: boolean,
  query: string,
  budget: number,
  selection: SearchSelection,
) {
  return fileLookup('attachment_search', { id, temporary, query, budget, selection });
}

export const projectService = {
  async exportProject(project: Project) {
    const path = await chooseSavePath({
      title: 'Export project',
      defaultPath: exportFileName(project.name).slice(0, -5) + '.zip',
      filters: [{ name: 'Project ZIP', extensions: ['zip'] }],
    });
    if (!path) return false;
    await invoke('project_export', { id: project.id, path });
    return true;
  },
  list: () => invoke<Project[]>('projects_list'),
  search: (projectId: string, query: string, budget: number, selection?: SearchSelection) =>
    fileLookup('project_search', { projectId, query, budget, selection }),
  fileText: (projectId: string, fileId: string) =>
    invoke<string>('project_file_text', { projectId, fileId }),
  duplicate: (id: string) =>
    invoke<ProjectMutation & { conversations: Conversation[] }>('project_duplicate', { id }),
  save: (project: Project) => invoke<ProjectMutation>('project_save', { project }),
  addFile: (projectId: string, path: string, replaceFileId?: string, importId?: string) =>
    invoke<ProjectMutation>('project_file_add', {
      importId,
      projectId,
      replaceFileId,
      path,
      charactersPerToken: projectTokenEstimateCharacters,
    }),
  removeFiles: (projectId: string, ids: string[]) =>
    invoke<ProjectMutation>('project_files_remove', { projectId, ids, confirmed: true }),
  removeFile: (projectId: string, fileId: string) =>
    invoke<ProjectMutation>('project_file_remove', { projectId, fileId }),
  moveChat: (conversationId: string, projectId: string | null) =>
    invoke<ProjectConversationMutation>('project_move_chat', { conversationId, projectId }),
  batch: (request: BatchRequest) => invoke<BatchResult>('project_batch', { request }),
  delete: (projectId: string, deleteChats: boolean) =>
    invoke<ProjectDeletion>('project_delete', { projectId, deleteChats }),
  undo: (token: string) => invoke<ProjectUndo>('project_undo', { token }),
};

export const fileToolService = {
  connect: (chatId: string, draft?: Conversation) =>
    invoke<FileToolConnection | null>('file_tools_connect', { chatId, draft }),
  preferences: (chatId: string) =>
    invoke<FilePreferences | null>('file_tools_preferences', { chatId }),
  setPreferences: (chatId: string, grantId: string | undefined, settings: FileSettings) =>
    invoke<FilePreferences>('file_tools_set_preferences', { chatId, grantId, settings }),
  agents: (chatId: string, grantId: string) =>
    invoke<AgentsPreview | null>('file_tools_agents', { chatId, grantId }),
  setAgents: (chatId: string, grantId: string, approved: string | null) =>
    invoke('file_tools_set_agents', { chatId, grantId, approved }),
  resume: (chatId: string) => invoke<FileToolConnection>('file_tools_resume', { chatId }),
  disconnect: (chatId: string, grantId?: string) =>
    invoke('file_tools_disconnect', { chatId, grantId }),
  review: (chatId: string, grantId: string, proposalId: string, apply: boolean) =>
    invoke<FileReviewReport>('file_tools_review', { chatId, grantId, proposalId, apply }),
  reviewAll: (chatId: string, grantId: string) =>
    invoke<FileReviewReport>('file_tools_review_all', { chatId, grantId }),
  changes: (chatId: string, grantId?: string) =>
    invoke<FileChangeLog>('file_tools_changes', { chatId, grantId }),
  undo: (chatId: string, grantId: string, choice: FileUndoChoice) =>
    invoke<{ log: FileChangeLog; errors: FileUndoError[] }>('file_tools_undo', {
      chatId,
      grantId,
      choice,
    }),
};

export const fileRecoveryService = {
  batch: (ids: string[], deleting: boolean) =>
    invoke<boolean>('file_recovery_batch', { ids, deleting }),
  list: () => invoke<RecoveryList>('file_recovery_list'),
  restore: (id: string) => invoke<boolean>('file_recovery_restore', { id }),
  delete: (id: string) => invoke<boolean>('file_recovery_delete', { id }),
};

export async function openWebUrl(url: string): Promise<void> {
  await invoke('open_web_url', { url });
}

export async function choosePromptImport(): Promise<PresetText[] | null> {
  const path = fixture
    ? (await fixture).chooseImportPath()
    : await nativeOpen({
        title: 'Import system prompts',
        multiple: false,
        directory: false,
        filters: [{ name: 'Prompt files', extensions: ['json', 'md', 'txt'] }],
      });
  return path ? invoke<PresetText[]>('system_prompts_read_import', { path }) : null;
}

export async function exportPromptPresets(presets: SystemPromptPreset[]): Promise<boolean> {
  const defaultPath =
    presets.length === 1
      ? exportFileName(presets[0].name).replace(/\.json$/, '.straggler-prompts.json')
      : 'straggler-prompts.json';
  const path = await chooseSavePath({
    title: 'Export system prompts',
    defaultPath,
    filters: [{ name: 'System prompt presets', extensions: ['json'] }],
  });
  if (!path) return false;
  const contents = await invoke<string>('system_prompts_export', {
    ids: presets.map((preset) => preset.id),
  });
  await invoke('write_export', { path, contents });
  return true;
}

export async function measureResourceContext(text: string, instructions: string, capacity: number) {
  const [resources, prompt] = await Promise.all([
    estimateTextTokens(text),
    estimateTextTokens(instructions),
  ]);
  return projectContextState(
    resources.tokens,
    capacity,
    resources.source !== 'server',
    prompt.tokens,
  );
}

let settingsWriteQueue: Promise<void> = Promise.resolve();
function serializeSettingsWrite<T>(action: () => Promise<T>): Promise<T> {
  const write = settingsWriteQueue.then(action);
  settingsWriteQueue = write.then(
    () => undefined,
    () => undefined,
  );
  return write;
}

export function saveChatDefaults(
  values: Partial<ChatDefaultValues>,
  temporaryFor: string | null,
): Promise<Configuration> {
  return serializeSettingsWrite(() =>
    invoke<Configuration>('save_chat_defaults', { values, temporaryFor }),
  );
}

export function readSettings() {
  return serializeSettingsWrite(() => invoke<Configuration>('configuration'));
}

export function saveLaunchSettings(patch: Partial<Settings>, expectedModel?: string) {
  return serializeSettingsWrite(async () => {
    // Build each submission from the last native result, never from other draft inputs.
    const current = await invoke<Configuration>('configuration');
    if (expectedModel !== undefined && current.settings.model !== expectedModel)
      throw new Error('The model changed. Review the selected model before saving.');
    const settings =
      patch.model === undefined
        ? current.settings
        : settingsForModel(current.settings, patch.model, current);
    return invoke<Configuration>('apply_settings', { settings: { ...settings, ...patch } });
  });
}

export function waitForSettings(): Promise<void> {
  return settingsWriteQueue;
}

export function configurationAction(action: SetupAction): Promise<Library> {
  return serializeSettingsWrite(() => invoke<Library>('configuration_action', { action }));
}
export function chooseConfigurationImport(): Promise<{ name: string; setup: Setup } | null> {
  return invoke('choose_configuration_import');
}
export async function exportConfigurations(names: string[]) {
  const path = await chooseSavePath({
    title: 'Export configurations',
    defaultPath: 'configurations.zip',
    filters: [{ name: 'Configuration ZIP', extensions: ['zip'] }],
  });
  if (!path) return false;
  await invoke('configurations_export', { path, names });
  return true;
}
export async function exportConfiguration(name: string, setup: Setup) {
  const path = await chooseSavePath({
    title: 'Export configuration',
    defaultPath: name + '.json',
    filters: [{ name: 'Straggler configuration', extensions: ['json'] }],
  });
  if (!path) return false;
  await invoke('write_export', {
    path,
    contents: JSON.stringify(
      { version: 1, name, setup: { ...setup, promptId: undefined } },
      null,
      2,
    ),
  });
  return true;
}

export const botService = {
  request: <T = void>(action: import('../features/bots/domain').Action) =>
    invoke<T>('bot_action', { action }),
  pick: (directory: boolean) =>
    invoke<{
      key: string;
      reference?: import('../features/bots/domain').Source;
      source: import('../features/bots/domain').Source;
    } | null>('bot_pick', {
      directory,
    }),
  read: () => invoke<string | null>('bot_import'),
  save: (contents: string, definition: boolean, markdown = false) =>
    invoke<boolean>('bot_save', { contents, definition, markdown }),
};

export function fileSearch(request: import('../domain/fileSearch').SearchRequest) {
  return invoke<import('../domain/fileSearch').SearchStatus>('file_search', { request });
}
