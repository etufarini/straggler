import { samplingKeys, chatDefaultKeys, scopeKeys } from './settingsRegistry';
import type { WebSource, WebSearchTurn } from './webSearch';
import type { FileOperation, FileToolActivity } from './fileTools';
export interface Model {
  embedding?: boolean;
  path: string;
  label: string;
  template?: string | null;
  projector?: string | null;
  sizeBytes?: number | null;
  kv?: {
    blocks: number;
    kvHeads: number;
    keyLength: number;
    valueLength: number;
    contextLength: number | null;
  };
  missingShard?: boolean;
  engram?: boolean;
  mtp?: boolean;
  externalMtp?: boolean;
  dspark?: boolean;
}
export interface Settings {
  chat_system_prompt: string;
  chat_reasoning: 'auto' | 'on' | 'off';
  chat_reasoning_effort: string;
  reasoning_budget: string;
  chat_history: string;
  chat_auto_compact: 'on' | 'off';
  model: string;
  engram_file: string;
  engram_loading: 'auto' | 'on' | 'off';
  chat_template_file: string;
  mtp: 'off' | 'model' | 'file' | 'dspark';
  mtp_file: string;
  context: string;
  port: string;
  device: string;
  threads: string;
  ssd_offload: 'on' | 'off';
  gpu_layers: string;
  prompt_processing: string;
  cache_type_k: string;
  cache_type_v: string;
  split_mode: string;
  tensor_split: string;
  fit_target: string;
  temperature: string;
  top_p: string;
  top_k: string;
  min_p: string;
  repeat_penalty: string;
  presence_penalty: string;
  frequency_penalty: string;
  seed: string;
  max_tokens: string;
}
export interface Listener {
  pid: number;
  identity: string;
  details: string;
}
export interface Memory {
  unified?: boolean;
  availableRamMiB: number | null;
  devices: { name: string; availableMiB: number }[];
}
export interface Confirmation {
  title: string;
  text: string;
  action: () => Promise<void>;
  actionLabel: string;
  destructive?: boolean;
  alternative?: { label: string; action: () => Promise<void> };
}
export const modelValueKeys = scopeKeys.model.filter((key) => key !== 'model');
export type ModelValues = Pick<Settings, (typeof modelValueKeys)[number]>;

export function pickSettings<K extends keyof Settings>(settings: Settings, keys: readonly K[]) {
  return Object.fromEntries(keys.map((key) => [key, settings[key]])) as Pick<Settings, K>;
}

export interface Configuration {
  llamaDir: string;
  modelsDir: string;
  serverAvailable: boolean;
  bundledAvailable: boolean;
  appStore: boolean;
  fileToolMinimumContext?: number;
  bashRuntimeAvailable?: boolean;
  fileRecoveryAvailable?: boolean;
  port: number;
  portStatus: string;
  warning: string;
  models: Model[];
  settings: Settings;
  modelDefaults: ModelValues;
  modelOverrides: Record<string, Partial<ModelValues>>;
  generationPreset: string;
  presets: Record<string, string[]>;
  devices: { name: string; label: string }[];
  listeners: Listener[];
  memory: Memory;
  build: {
    tag?: string;
    backend?: string;
    commit?: string;
    previous?: string;
    version?: string;
    buildNumber?: number;
    releaseDate?: string | null;
  } | null;
  capabilities: {
    cacheTypesK: string[];
    cacheTypesV: string[];
    splitModes: string[];
    multipleDevices: boolean;
    moeCacheFit: boolean;
    moeCacheFitOverride: boolean;
    reasoningBudget: boolean;
    reasoningBudgetOverride: boolean;
    lazyMode: boolean;
    lazyModeOverride: boolean;
    engramFile: boolean;
    engramOverride: boolean;
    chatTemplateFile: boolean;
    mtp: boolean;
    mtpFile: boolean;
    dspark: boolean;
    projector: boolean;
    templateOverride: string;
    mtpOverride: string;
    buildNote: string;
  };
  profiles: string[];
  currentProfile: string | null;
  defaultChat: import('./chatDefaults').ChatDefaultValues | null;
  savedSettings: Settings | null;
  modified: boolean;
  restartRequired: boolean;
}
export interface ServerStatus {
  lastLaunch?: {
    model: string;
    context: string;
    device: string;
    profile: string | null;
    revision: string;
  } | null;
  lastLaunchWarning?: string | null;
  runId?: string;
  phase: 'stopped' | 'loading' | 'ready' | 'stopping' | 'error' | 'needs-restart';
  model: string | null;
  url: string | null;
  logs: string[];
  error: string | null;
  runningSettings?: Settings | null;
  issue: {
    kind: 'memory' | 'backend';
    details: string;
    memoryStop?: 'limit' | 'kernel-oom' | 'pressure';
  } | null;
  memoryProtection?: { limitMib: number | null; monitoring: boolean };
}
export type MessageStatus =
  'complete' | 'streaming' | 'stopped' | 'interrupted' | 'error' | 'length';
export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning: string;
  model?: string;
  cloud?: { providerId: string; name: string };
  status: MessageStatus;
  error?: string;
  metrics?: GenerationMetrics;
  serverRunId?: string;
  sources?: WebSource[];
  projectSources?: ProjectPassage[];
  attachmentSources?: ProjectPassage[];
  webSearch?: WebSearchTurn;
}
export interface ProjectPassage {
  n: number;
  projectId?: string;
  conversationId?: string;
  fileId: string;
  name: string;
  section: number;
  page?: number;
  text: string;
}
export function passageLocation(passage: ProjectPassage) {
  return passage.page ? 'page ' + passage.page : 'section ' + passage.section;
}
export interface Attachment {
  id: string;
  name: string;
  extension: string;
  image?: { width: number; height: number; resized: boolean; thumbnail: string };
  size: number;
  text: string;
}
interface ChatSummary {
  throughMessageId: string;
  text: string;
  model: string;
  createdAt: number;
}
export interface Conversation {
  localFiles?: boolean;
  localFileProviders?: string[];
  summary?: ChatSummary;
  id: string;
  title: string;
  tags?: string[];
  starred?: boolean;
  titleCustomized?: boolean;
  branchedFrom?: { conversationId: string; messageId: string };
  createdAt: number;
  updatedAt: number;
  model: string | null;
  messages: Message[];
  options?: ChatOptions;
  attachments?: Attachment[];
  projectId?: string | null;
  ownSystemPrompt?: string | null;
}
export interface Delta {
  replaceContent?: boolean;
  fileTools?: FileToolActivity;
  fileOperation?: FileOperation;
  localFileProviders?: string[];
  sources?: WebSource[];
  webSearch?: WebSearchTurn;
  metrics?: GenerationMetrics;
  content: string;
  reasoning: string;
}
export interface Response extends Delta {
  fileOperations?: FileOperation[];
  status: MessageStatus;
  error: string | null;
}

export const emptyServer: ServerStatus = {
  phase: 'stopped',
  model: null,
  url: null,
  logs: [],
  error: null,
  issue: null,
};
export const serverActive = (server: ServerStatus) =>
  ['ready', 'loading', 'stopping', 'needs-restart'].includes(server.phase);
export const fileName = (path: string) => path.split('/').pop() || path;
// Native labels are relative to the selected models folder.
export function modelFolder(model: Model) {
  return model.label.slice(0, model.label.lastIndexOf('/') + 1);
}
// Native discovery maps normalized identities back to the exact paths offered by the picker.
type ModelLayers = Pick<Configuration, 'modelDefaults' | 'modelOverrides'>;
export function settingsForModel(settings: Settings, model: string, config: ModelLayers): Settings {
  if (settings.model === model) return settings;
  const overrides = config.modelOverrides[model];
  const next = { ...settings, model };
  for (const key of modelValueKeys) {
    Object.assign(next, { [key]: overrides?.[key] ?? config.modelDefaults[key] });
  }
  return next;
}

export { samplingKeys, generationKeys, chatDefaultKeys } from './settingsRegistry';
export const sameServerConfiguration = (a: Settings, b: Settings) =>
  Object.keys(a).every(
    (key) =>
      key === 'chat_reasoning_effort' ||
      (chatDefaultKeys as readonly string[]).includes(key) ||
      a[key as keyof Settings] === b[key as keyof Settings],
  );
export function samplingPreset(settings: Settings, presets: Record<string, string[]>) {
  return (
    Object.keys(presets).find((name) =>
      samplingKeys.every((key, index) => settings[key] === presets[name][index]),
    ) || 'custom'
  );
}
export function newConversation(history = 'full'): Conversation {
  return {
    ...(history === 'full'
      ? {}
      : { options: { history, systemPrompt: null, reasoning: null, effort: null } }),
    id: crypto.randomUUID(),
    title: 'New chat',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    model: null,
    messages: [],
  };
}
export function requestMessages(messages: Message[], reasoningProviderId?: string) {
  // Empty or failed assistant placeholders must not become chat template input.
  const result: { role: Message['role']; content: string; reasoning_content?: string }[] = [];
  for (const message of messages) {
    if (!message.content.trim() || (message.role === 'assistant' && message.status === 'error'))
      continue;
    const reasoning =
      reasoningProviderId &&
      message.role === 'assistant' &&
      message.cloud?.providerId === reasoningProviderId
        ? message.reasoning
        : undefined;
    const previous = result[result.length - 1];
    if (previous?.role === message.role) {
      previous.content += `\n\n${message.content}`;
      if (reasoning)
        previous.reasoning_content = [previous.reasoning_content, reasoning]
          .filter(Boolean)
          .join('\n\n');
    } else
      result.push({
        role: message.role,
        content: message.content,
        ...(reasoning && { reasoning_content: reasoning }),
      });
  }
  return result;
}

export interface BotProfile {
  name: string;
  avatar:
    | 'Robot'
    | 'Cat'
    | 'Bird'
    | 'Ghost'
    | 'Orbit'
    | 'Sprout'
    | 'Fox'
    | 'Panda'
    | 'Owl'
    | 'Whale'
    | 'Octopus'
    | 'Penguin'
    | 'Frog'
    | 'Tiger'
    | 'Unicorn'
    | 'Dragon'
    | 'Bee'
    | 'Butterfly'
    | 'Rocket'
    | 'Planet'
    | 'Star'
    | 'Moon'
    | 'Sun'
    | 'Rainbow'
    | 'Fire'
    | 'Bolt'
    | 'Gem'
    | 'Compass'
    | 'Coffee'
    | 'Books';
  color:
    | 'Theme'
    | 'Blue'
    | 'Mint'
    | 'Violet'
    | 'Rose'
    | 'Amber'
    | 'Sky'
    | 'Teal'
    | 'Lime'
    | 'Lemon'
    | 'Peach'
    | 'Coral'
    | 'Pink'
    | 'Lilac'
    | 'Lavender'
    | 'Silver';
}
export interface UiPreferences {
  botProfile?: BotProfile | null;
  appearance?: 'dark' | 'light' | 'system';
  formattingToolbarVisible?: boolean;
  sidebarCollapsed: boolean;
  presenceExpanded: boolean | null;
  webSearchNoticeSeen?: boolean;
  webSearchEnabled?: boolean;
  directSearchNoticeSeen?: boolean;
  directSearchNoticeVersion?: number;
  directSearchParallel?: boolean;
  directSearchEngines?: string[] | null;
  cloudNoticeSeen?: Record<string, string>;
  cloudBotNoticeSeen?: Record<string, string>;
  cloudAutomaticBotNoticeSeen?: Record<string, string>;
  cloudFileNoticeSeen?: Record<string, string>;
  webSearchMaxSearches?: number;
  webSearchProvider?: string;
}

export interface ServerDetails {
  runId: string;
  contextSize: number | null;
  toolsSupported?: boolean | null;
  parallelToolsSupported?: boolean;
  visionSupported?: boolean | null;
  reasoningSupported: boolean | null;
  reasoningDefault?: boolean;
  reasoningToggleSupported?: boolean;
  reasoningRequired?: boolean;
  effortLevels: string[];
  systemRoleSupported: boolean | null;
  error: string | null;
}
export interface GenerationMetrics {
  contextTokens?: number;
  contextSource?: 'usage' | 'timings';
  outputTokens?: number;
  tokensPerSecond?: number;
  generationMs?: number;
  promptMs?: number;
  firstTokenMs?: number;
  prefillPerSecond?: number;
  prefillTokens?: number;
  cachedTokens?: number;
  cost?: number;
  costCurrency?: string;
  runId?: string;
}
export interface ChatOptions {
  history?: string;
  systemPrompt: string | null;
  reasoning: 'auto' | 'on' | 'off' | null;
  effort: string | null;
  /** Retained for older chats. The server uses the model setting. */
  reasoningBudget?: number | null;
}
