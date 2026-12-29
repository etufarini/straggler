import { botFixture } from './botFixtures';
import type { Setup, SetupAction } from '../features/settings/configurations';
import { scopeKeys } from '../domain/settingsRegistry';
import { chatDefaults, chatDefaultKeys, generationKeys } from '../domain/chatDefaults';
import { summaryInstruction } from '../domain/compaction';
import type { SystemPromptPreset, PresetText } from '../domain/systemPrompts';
import { availablePresetName } from '../domain/systemPrompts';
import { searchText } from '../domain/chatSearch';
import { createCloudFixture } from './cloudFixtures';
import { createWebSearchFixture } from './webSearchFixtures';
import nativeDefaults from '../../src-tauri/src/configuration/defaults.json';
import backendManifest from '../../packaging/llama-runtime.json';
import type { DragDropEvent } from '@tauri-apps/api/webview';
import type {
  Configuration,
  Conversation,
  Delta,
  Settings,
  ServerStatus,
  UiPreferences,
  ServerDetails,
  Attachment,
} from '../domain/types';
import {
  emptyServer,
  fileName,
  modelValueKeys,
  pickSettings,
  settingsForModel,
} from '../domain/types';
import type { FileOperation } from '../domain/fileTools';
import {
  approximatePromptTokens,
  approximateTokens,
  attachmentTypes,
  imageTypes,
} from '../domain/attachments';
import { createProjectFixture, fixtureFileMatch } from './projectFixtures';
import { createHuggingFaceFixture } from './huggingFaceFixtures';
import type {
  FileChange,
  FileToolAccess,
  FileToolPreview,
  FileSettings,
  FileUndoChoice,
} from '../domain/fileTools';

// Development data deliberately uses generic device names and no personal paths.
export const defaultSettings = {
  ...nativeDefaults,
  model: '/fixture/models/example.gguf',
} as Settings;

export const scenarios = [
  'web-normal',
  'web-low',
  'web-usage-limited',
  'web-exhausted',
  'web-offline',
  'web-invalid',
  'web-no-tools',
  'web-direct',
  'web-direct-error',
  'web-direct-blocked',
  'web-direct-engines',
  'web-no-key',
  'file-tools',
  'file-recovery',
  'cloud-ready',
  'cloud-always-on',
  'cloud-mistral-off-only',
  'cloud-unknown',
  'cloud-deepseek-tools',
  'cloud-error',
  'cloud-cancel',
  'normal',
  'empty',
  'cpu',
  'multiple',
  'unknown-memory',
  'occupied',
  'save-error',
  'model-error',
  'cancel',
  'interrupted',
  'oom',
  'oom-startup',
  'linux-memory-protection',
  'oom-and-save-error',
  'backend-error',
  'history-error',
  'compute-error',
  'no-metrics',
  'no-reasoning',
  'effort-levels',
  'context-high',
  'context-full',
  'burst-stream',
  'reasoning-stream',
] as const;
export type Scenario = (typeof scenarios)[number];

export function createFixture(scenario: Scenario) {
  const fileSearch: import('../domain/fileSearch').SearchStatus = {
    settings: { enhanced: false, model: '', device: 'CPU' },
    phase: 'stopped',
    indexing: false,
    error: null,
    sizes: {},
  };

  const bots = botFixture();
  const recoverable = [
    { id: 'notes', folderName: 'Example folder', path: 'notes.txt', canDelete: true },
    { id: 'draft', folderName: 'Example folder', path: 'draft.txt', canDelete: true },
  ];
  let restoreConflict = true;
  let removalCancelled = true;
  function removeRecoverable(id: unknown) {
    const index = recoverable.findIndex((item) => item.id === id);
    if (index === -1) throw new Error('This item is no longer available.');
    recoverable.splice(index, 1);
    return true;
  }
  const webSearch = createWebSearchFixture(scenario);
  const initialModel =
    localStorage.getItem('straggler-fixture-model') ??
    (scenario === 'empty' ? '' : defaultSettings.model);
  const layersKey = `straggler-fixture-settings-v2-${scenario}`;
  const stored = JSON.parse(localStorage.getItem(layersKey) || '{}');
  const modelDefaults = pickSettings(defaultSettings, modelValueKeys);
  let modelOverrides: Configuration['modelOverrides'] = stored.models ?? {};
  const initial = { ...defaultSettings, ...stored.global, model: '' };
  let settings = settingsForModel(initial, stored.global?.model ?? initialModel, {
    modelDefaults,
    modelOverrides,
  });
  settings = {
    ...settings,
    ...JSON.parse(localStorage.getItem(`straggler-fixture-chat-defaults-${scenario}`) || '{}'),
  };
  let status: ServerStatus = { ...emptyServer };
  let llamaDir = scenario === 'empty' ? '' : '/fixture/llama.cpp';
  const bundledAvailable = scenario !== 'empty';
  let modelsDir = scenario === 'empty' ? '' : '/fixture/models';
  let currentProfile: string | null = null;
  let defaultChat: Configuration['defaultChat'] = null;
  const libraryKey = `straggler-fixture-configurations-${scenario}`;
  const entries: Record<string, Setup> = JSON.parse(localStorage.getItem(libraryKey) ?? '{}');
  const historyKey = `straggler-fixture-${scenario}`;
  const history: Conversation[] = JSON.parse(localStorage.getItem(historyKey) || '[]');
  let failedWrites = scenario === 'save-error' ? 2 : 0;
  let finish: (() => void) | undefined;
  let occupied = scenario === 'occupied';
  let memoryFailureSeen = false;
  let generatingConversation: string | null = null;
  const fileGrants = new Map<
    string,
    { id: string; messageId?: string; proposals: FileToolPreview[] }
  >();
  const fileChangesKey = `${historyKey}-file-changes`;
  const fileChanges: Record<string, FileChange[]> = JSON.parse(
    localStorage.getItem(fileChangesKey) || '{}',
  );
  const folderKey = `${historyKey}-linked-folders`;
  const linkedFolders: Record<string, string> = JSON.parse(localStorage.getItem(folderKey) || '{}');
  const filePreferencesKey = `${folderKey}-settings`;
  const filePreferences: Record<
    string,
    {
      settings: FileSettings;
      automaticSeen?: boolean;
      approvedAgents?: string | null;
    }
  > = JSON.parse(localStorage.getItem(filePreferencesKey) || '{}');
  const folderSettings = (read = false): FileSettings => ({ read, edit: null, bash: null });
  const persistFilePreferences = () =>
    localStorage.setItem(filePreferencesKey, JSON.stringify(filePreferences));
  let temporary: { id: string; attachments: Map<string, Attachment> } | null = null;
  const downloadedModels: { path: string; label: string }[] = [];
  const huggingFace = createHuggingFaceFixture(configuration, (model) => {
    if (!downloadedModels.some((existing) => existing.path === model.path))
      downloadedModels.push(model);
    if (!settings.model) settings.model = model.path;
  });
  const projectFixture = createProjectFixture(
    `straggler-fixture-projects-${scenario}`,
    history,
    persistHistory,
    () => generatingConversation,
  );

  const cloud = createCloudFixture(scenario, () => {
    status = {
      ...status,
      phase: 'stopped',
      url: null,
      runningSettings: undefined,
      memoryProtection: undefined,
    };
  });

  if (scenario === 'cloud-error')
    status.issue = { kind: 'memory', details: 'Earlier local backend failure' };

  function failMemory() {
    memoryFailureSeen = true;
    status = {
      ...status,
      phase: 'needs-restart',
      issue: { kind: 'memory', details: 'Insufficient Memory; backend is in error state' },
      logs: ['Insufficient Memory', 'backend is in error state - recreate the backend to recover'],
    };
  }

  function configuration(): Configuration {
    const modelOptionsSupported = !localStorage.getItem(
      'straggler-fixture-unsupported-model-options',
    );
    const devices =
      scenario === 'cpu'
        ? []
        : scenario === 'multiple'
          ? [
              { name: 'Device0', label: 'First accelerator' },
              { name: 'Device1', label: 'Second accelerator' },
            ]
          : [{ name: 'Device0', label: 'Example accelerator' }];
    return {
      llamaDir,
      modelsDir,
      serverAvailable: !!llamaDir || bundledAvailable,
      bundledAvailable,
      appStore: false,
      fileRecoveryAvailable: scenario === 'file-recovery',
      bashRuntimeAvailable: true,
      fileToolMinimumContext:
        Number(localStorage.getItem('straggler-fixture-file-tool-minimum-context')) || 65536,
      settings: structuredClone(settings),
      modelDefaults,
      modelOverrides: structuredClone(modelOverrides),
      port: Number(settings.port),
      portStatus: `Port ${settings.port}: ${occupied ? 'IN USE' : 'FREE'}`,
      warning: '',
      generationPreset: 'default',
      presets: {
        default: ['auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'],
        focused: ['0.6', '0.95', '20', '0', '1', '0', '0'],
        exploratory: ['1', '0.95', '20', '0', '1', '0', '0'],
        'min-p': ['1', '1', '0', '0.05', '1', '0', '0'],
      },
      models: [
        ...(initialModel
          ? [
              {
                path: initialModel,
                label: fileName(initialModel),
                template: localStorage.getItem('straggler-fixture-template-candidate'),
                sizeBytes: 4 * 1024 ** 3,
                kv: {
                  blocks: 32,
                  kvHeads: 8,
                  keyLength: 128,
                  valueLength: 128,
                  contextLength: 131072,
                },
                engram: true,
                mtp: true,
                externalMtp: true,
                dspark: true,
                projector: '/fixture/models/mmproj.gguf',
                missingShard: !!localStorage.getItem('straggler-fixture-missing-shard'),
              },
            ]
          : []),
        ...(localStorage.getItem('straggler-fixture-second-model')
          ? [
              {
                path: '/fixture/models/second.gguf',
                label: 'second.gguf',
                sizeBytes: 2 * 1024 ** 3,
              },
            ]
          : []),
        ...downloadedModels,
      ],
      devices,
      listeners: occupied
        ? [{ pid: 12345, identity: 'fixture-process', details: '12345 fixture Example listener' }]
        : [],
      memory: {
        availableRamMiB: scenario === 'unknown-memory' ? null : 8192,
        devices:
          scenario === 'multiple' ? devices.map(({ name }) => ({ name, availableMiB: 4096 })) : [],
      },
      capabilities: {
        cacheTypesK: ['q4_0', 'f16'],
        cacheTypesV: ['q4_0', 'f16'],
        splitModes: ['layer', 'row'],
        multipleDevices: devices.length > 1,
        moeCacheFit: modelOptionsSupported,
        moeCacheFitOverride: !!localStorage.getItem('straggler-fixture-moe-fit-override'),
        reasoningBudget: modelOptionsSupported,
        reasoningBudgetOverride: false,
        lazyMode: modelOptionsSupported,
        lazyModeOverride: !!localStorage.getItem('straggler-fixture-lazy-mode-override'),
        engramFile: modelOptionsSupported,
        engramOverride: !!localStorage.getItem('straggler-fixture-engram-override'),
        chatTemplateFile: modelOptionsSupported,
        mtp: modelOptionsSupported,
        mtpFile: modelOptionsSupported,
        dspark: modelOptionsSupported,
        projector: modelOptionsSupported,
        templateOverride: localStorage.getItem('straggler-fixture-template-override') || '',
        mtpOverride: localStorage.getItem('straggler-fixture-mtp-override') || '',
        buildNote: 'Available features are advertised by the selected llama-server.',
      },
      build:
        !llamaDir && bundledAvailable
          ? {
              tag: backendManifest.tag,
              backend: 'bundled',
              commit: backendManifest.commit,
              previous: '',
              version: backendManifest.version,
              buildNumber: backendManifest.buildNumber,
              releaseDate: backendManifest.releaseDate,
            }
          : scenario === 'empty'
            ? null
            : {
                backend: 'external',
                version: '0.9.0-fixture',
                buildNumber: 42,
                commit: 'abc1234',
                releaseDate: null,
              },
      profiles: Object.keys(entries),
      currentProfile,
      defaultChat,
      savedSettings: null,
      modified: false,
      restartRequired: false,
    };
  }

  const activate = (name: string | null) => {
    const base = defaultChat ?? chatDefaults(settings);
    const chat = name ? entries[name]?.chat : undefined;
    defaultChat = chat ? base : null;
    currentProfile = name;
    settings = { ...settings, ...(chat ?? base) };
  };

  const lastKey = `straggler-fixture-last-launch-${scenario}`;
  let last: { summary: NonNullable<ServerStatus['lastLaunch']>; launch: Partial<Settings> } | null =
    JSON.parse(localStorage.getItem(lastKey) ?? 'null');
  status.lastLaunch = last?.summary;

  function persistLaunch(next: Settings) {
    // This is a fixture response; numeric validation belongs to the native configuration tests.
    if (next.threads === '0') throw { field: 'threads', message: 'CPU threads must be positive.' };
    if (!/^\d+$/.test(next.port) || Number(next.port) < 1 || Number(next.port) > 65535)
      throw { field: 'port', message: 'Choose a valid port.' };
    const models = { ...modelOverrides };
    const changes = modelValueKeys.filter((key) => next[key] !== modelDefaults[key]);
    if (next.model && changes.length)
      models[next.model] = Object.fromEntries(changes.map((key) => [key, next[key]]));
    else delete models[next.model];
    const global = pickSettings(next, [...scopeKeys.machine, ...scopeKeys.app, 'model']);
    localStorage.setItem(layersKey, JSON.stringify({ global, models }));
    modelOverrides = models;
    settings = structuredClone(next);
  }

  function persistHistory() {
    localStorage.setItem(historyKey, JSON.stringify(history));
  }

  async function readAttachment(path: string): Promise<Attachment> {
    while (localStorage.getItem('straggler-fixture-reading-paused'))
      await new Promise((resolve) => setTimeout(resolve, 20));
    const name = path.split('/').at(-1)!;
    const suffix = name.split('.').at(-1)!.toLowerCase();
    if (suffix === 'ppt')
      throw new Error(
        'PowerPoint 97–2003 (.ppt) is not supported. Save it as .pptx and add it again.',
      );
    const extension = attachmentTypes.find((type) => type === suffix);
    if (!extension) throw new Error('This file type is not supported.');
    return {
      id: crypto.randomUUID(),
      name,
      extension,
      size: 1234,
      text: imageTypes.some((type) => type === extension)
        ? `[Image: ${name}]`
        : `Extracted fixture text from ${name}.`,
      ...(imageTypes.some((type) => type === extension)
        ? {
            image: {
              width: 2048,
              height: 1024,
              resized: true,
              thumbnail:
                'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDaYAAAAASUVORK5CYII=',
            },
          }
        : {}),
    };
  }

  async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (command.startsWith('bot_')) return bots(command, args);
    if (
      command === 'cloud_status' &&
      localStorage.getItem('straggler-fixture-defer-cloud-status')
    ) {
      await new Promise<void>((resolve) => {
        window.addEventListener('straggler-fixture-cloud-status-ready', () => resolve(), {
          once: true,
        });
      });
    }
    if (command.startsWith('cloud_')) return cloud.invoke(command, args);
    if (command.startsWith('hf_') || command === 'models_folder_info')
      return huggingFace.invoke(command, args);
    if (command === 'projects_list' || command.startsWith('project_'))
      return projectFixture.invoke(command, args);
    switch (command) {
      case 'file_recovery_list':
        return { items: [...recoverable], unavailable: false };
      case 'file_recovery_batch': {
        const ids = args.ids as string[];
        if (
          !ids.length ||
          recoverable.filter((item) => ids.includes(item.id)).length !== ids.length
        )
          throw new Error('Review recovery items again.');
        if (args.deleting && removalCancelled) {
          removalCancelled = false;
          return false;
        }
        if (!args.deleting && restoreConflict) {
          restoreConflict = false;
          throw new Error('The original location is occupied. The recoverable item was kept.');
        }
        ids.forEach(removeRecoverable);
        return true;
      }
      case 'file_recovery_restore':
        if (restoreConflict) {
          restoreConflict = false;
          throw new Error('The original location is occupied. The recoverable item was kept.');
        }
        return removeRecoverable(args.id);
      case 'file_recovery_delete':
        if (removalCancelled) {
          removalCancelled = false;
          return false;
        }
        return removeRecoverable(args.id);
      case 'file_tools_connect': {
        const chatId = String(args.chatId);
        if (!history.some((chat) => chat.id === chatId)) {
          const draft = args.draft as Conversation;
          projectFixture.assertChatWritable(draft);
          history.push(structuredClone(draft));
          persistHistory();
        }
        linkedFolders[chatId] = 'sample-files';
        localStorage.setItem(folderKey, JSON.stringify(linkedFolders));
        filePreferences[chatId] = { settings: folderSettings(true) };
        persistFilePreferences();
        const grantId = crypto.randomUUID();
        fileGrants.set(chatId, { id: grantId, proposals: [] });
        return { grantId, name: linkedFolders[chatId] };
      }
      case 'file_tools_remembered':
        return linkedFolders[String(args.chatId)] ?? null;
      case 'file_tools_preferences': {
        const chatId = String(args.chatId);
        const name = linkedFolders[chatId];
        return name
          ? {
              name,
              settings: filePreferences[chatId]?.settings ?? folderSettings(),
              showAutomaticWarning: false,
            }
          : null;
      }
      case 'file_tools_set_preferences': {
        const chatId = String(args.chatId);
        const name = linkedFolders[chatId];
        if (!name) throw new Error('Link a folder first.');
        const current = filePreferences[chatId] ?? { settings: folderSettings() };
        const settings = args.settings as FileSettings;
        const showAutomaticWarning =
          !!settings.edit &&
          Object.values(settings.edit).includes('automatic') &&
          !current.automaticSeen;
        filePreferences[chatId] = {
          ...current,
          settings,
          automaticSeen: current.automaticSeen || showAutomaticWarning,
        };
        persistFilePreferences();
        return { name, settings, showAutomaticWarning };
      }
      case 'file_tools_agents': {
        const chatId = String(args.chatId);
        const content = localStorage.getItem('straggler-fixture-agents');
        if (content === null) return null;
        const approved = filePreferences[chatId]?.approvedAgents;
        return {
          text: content.slice(0, 8192),
          fingerprint: content,
          truncated: content.length > 8192,
          enabled: approved === content,
          changed: !!approved && approved !== content,
        };
      }
      case 'file_tools_set_agents': {
        const chatId = String(args.chatId);
        const current = filePreferences[chatId] ?? { settings: folderSettings() };
        const approved = args.approved as string | null;
        if (approved !== null && approved !== localStorage.getItem('straggler-fixture-agents'))
          throw new Error('AGENTS.md changed.');
        filePreferences[chatId] = { ...current, approvedAgents: approved };
        persistFilePreferences();
        return;
      }
      case 'file_tools_resume': {
        const chatId = String(args.chatId);
        const name = linkedFolders[chatId];
        if (!name) throw new Error('Link a folder to this chat first.');
        const grantId = crypto.randomUUID();
        fileGrants.set(chatId, { id: grantId, proposals: [] });
        return { grantId, name };
      }
      case 'file_tools_disconnect':
        fileGrants.delete(String(args.chatId));
        delete linkedFolders[String(args.chatId)];
        delete filePreferences[String(args.chatId)];
        persistFilePreferences();
        localStorage.setItem(folderKey, JSON.stringify(linkedFolders));
        return null;
      case 'file_tools_review':
      case 'file_tools_review_all': {
        const chatId = String(args.chatId);
        const grant = fileGrants.get(chatId);
        if (!grant || grant.id !== args.grantId)
          throw new Error('This change is no longer available.');
        const reviewAll = command === 'file_tools_review_all';
        const proposals = reviewAll
          ? grant.proposals
          : grant.proposals.filter(({ id }) => id === args.proposalId);
        if (!reviewAll && proposals.length === 0)
          throw new Error('This change is no longer available.');
        const reviewError = reviewAll
          ? null
          : localStorage.getItem('straggler-fixture-file-review-error');
        if (reviewError === 'busy')
          throw new Error('Wait for the current response to finish or stop it first.');
        const apply = reviewAll || args.apply === true;
        const error =
          apply && reviewError === 'conflict'
            ? 'The file changed after the proposal was prepared.'
            : null;
        if (apply && !error && proposals.length > 0) {
          const messageId = grant.messageId;
          if (!messageId) throw new Error('These changes have no saved message.');
          const changes = (fileChanges[chatId] ??= []);
          for (const { id, path } of proposals)
            changes.push({ id, path, messageId, kind: 'write' });
          localStorage.setItem('straggler-fixture-file-result', 'pluto');
          localStorage.setItem(fileChangesKey, JSON.stringify(fileChanges));
        }
        const removed = proposals.map(({ id }) => id);
        grant.proposals = grant.proposals.filter(({ id }) => !removed.includes(id));
        return { removed, error };
      }
      case 'file_tools_changes':
        return {
          changes: structuredClone(fileChanges[String(args.chatId)] ?? []),
          discarded: false,
        };
      case 'file_tools_undo': {
        const chatId = String(args.chatId);
        const change = args.choice as FileUndoChoice;
        if (fileGrants.get(chatId)?.id !== args.grantId) throw new Error('Reconnect the folder.');
        const changes = fileChanges[chatId] ?? [];
        const first = changes.findIndex((entry) => entry.messageId === change.id);
        fileChanges[chatId] = changes.filter((entry, index) =>
          change.scope === 'operation'
            ? entry.id !== change.id
            : change.scope === 'message'
              ? entry.messageId !== change.id
              : index < first,
        );
        localStorage.setItem('straggler-fixture-file-result', 'pippo');
        localStorage.setItem(fileChangesKey, JSON.stringify(fileChanges));
        return {
          log: { changes: structuredClone(fileChanges[chatId]), discarded: false },
          errors: [],
        };
      }
      case 'create_models_folder':
        modelsDir = '/fixture/app-data/io.github.etufarini.straggler/models';
        return configuration();
      case 'backend_release': {
        const calls = Number(localStorage.getItem('straggler-fixture-release-requests')) || 0;
        localStorage.setItem('straggler-fixture-release-requests', String(calls + 1));
        while (localStorage.getItem('straggler-fixture-release-paused'))
          await new Promise((resolve) => setTimeout(resolve, 20));
        if (localStorage.getItem('straggler-fixture-release-error'))
          throw new Error(
            'Cannot reach GitHub to read the release date: fixture network unavailable',
          );
        const result = localStorage.getItem('straggler-fixture-release-status') || 'verified';
        return result === 'verified'
          ? { status: 'verified', date: '2026-10-04', tag: 'b42' }
          : { status: result };
      }
      case 'choose_model_file': {
        const choice = localStorage.getItem(`straggler-fixture-${args.kind}-choice`);
        if (choice === 'cancel') return null;
        if (choice === 'error') throw new Error('Cannot read the selected model file.');
        return (
          choice ||
          (args.kind === 'template'
            ? '/fixture/models/custom.jinja'
            : `/fixture/models/${args.kind}.gguf`)
        );
      }
      case 'choose_models_folder': {
        const selected = localStorage.getItem('straggler-fixture-models-folder-choice');
        if (selected === 'cancel') return null;
        modelsDir = selected || '/fixture/linked-models';
        return configuration();
      }
      case 'web_search_status':
      case 'web_search_key_save':
      case 'open_web_url':
        return webSearch.invoke(command, args);
      case 'system_prompts_export': {
        const presets: SystemPromptPreset[] = JSON.parse(
          localStorage.getItem('straggler-fixture-presets') || '[]',
        );
        return JSON.stringify({
          format: 'straggler.system-prompts',
          version: 1,
          presets: presets
            .filter((p) => (args.ids as string[]).includes(p.id))
            .map(({ name, description, prompt }) => ({ name, description, prompt })),
        });
      }
      case 'system_prompts_list':
        if (localStorage.getItem('straggler-fixture-presets-error'))
          throw new Error('Cannot read system prompts. The file was kept.');
        return JSON.parse(localStorage.getItem('straggler-fixture-presets') || '[]');
      case 'system_prompt_save':
      case 'system_prompts_batch':
      case 'system_prompt_delete':
      case 'system_prompts_import': {
        if (localStorage.getItem('straggler-fixture-presets-write-error'))
          throw new Error('Disk is full. Previous data was kept.');
        let presets: SystemPromptPreset[] = JSON.parse(
          localStorage.getItem('straggler-fixture-presets') || '[]',
        );
        if (command === 'system_prompts_batch') {
          if (!args.confirmed || JSON.stringify(presets) !== JSON.stringify(args.expected))
            throw new Error('Review presets again.');
          presets = args.next as SystemPromptPreset[];
        } else if (command === 'system_prompt_delete')
          presets = presets.filter((p) => p.id !== args.id);
        else {
          const choices =
            command === 'system_prompt_save'
              ? [{ preset: args.preset as PresetText, replace: false }]
              : (args.choices as { preset: PresetText; replace: boolean }[]);
          for (const choice of choices) {
            const existing =
              command === 'system_prompt_save'
                ? presets.find((p) => p.id === args.id)
                : choice.replace
                  ? presets.find((p) => p.name.toLowerCase() === choice.preset.name.toLowerCase())
                  : undefined;
            if (existing) Object.assign(existing, choice.preset, { updatedAt: Date.now() });
            else
              presets.push({
                ...choice.preset,
                name: availablePresetName(choice.preset.name, presets),
                id: crypto.randomUUID(),
                createdAt: Date.now(),
                updatedAt: Date.now(),
              });
          }
        }
        localStorage.setItem('straggler-fixture-presets', JSON.stringify(presets));
        return presets;
      }
      case 'system_prompts_read_import':
        return JSON.parse(
          localStorage.getItem('straggler-fixture-preset-import') ||
            '[{"name":"Imported prompt","description":"From a file","prompt":"Imported instructions."}]',
        );
      case 'preferences_read':
        return JSON.parse(
          localStorage.getItem('straggler-fixture-ui-preferences') ||
            '{"sidebarCollapsed":false,"presenceExpanded":null}',
        );
      case 'preferences_save':
        if (localStorage.getItem('straggler-fixture-pause-next-preferences-save')) {
          localStorage.removeItem('straggler-fixture-pause-next-preferences-save');
          await new Promise<void>((resolve) =>
            window.addEventListener('straggler-fixture-resume-preferences-save', () => resolve(), {
              once: true,
            }),
          );
        }
        localStorage.setItem(
          'straggler-fixture-ui-preferences',
          JSON.stringify(args.preferences as UiPreferences),
        );
        return;
      case 'configuration':
        return configuration();
      case 'save_chat_defaults': {
        if (localStorage.getItem('straggler-fixture-chat-defaults-save-paused')) {
          const started =
            Number(localStorage.getItem('straggler-fixture-chat-defaults-save-started') || 0) + 1;
          localStorage.setItem('straggler-fixture-chat-defaults-save-started', String(started));
          await new Promise<void>((resolve) =>
            window.addEventListener(
              'straggler-fixture-chat-defaults-save-resume',
              () => resolve(),
              { once: true },
            ),
          );
        }
        if (localStorage.getItem('straggler-fixture-chat-defaults-save-error'))
          throw new Error('Fixture chat defaults storage is read-only.');
        const patch = args.values as Partial<Settings>;
        for (const [field, value] of Object.entries(patch)) {
          if (!(chatDefaultKeys as readonly string[]).includes(field))
            throw new Error('Not a chat default.');
          // Native tests own the complete validator; these representative failures exercise field feedback.
          if (
            (generationKeys as readonly string[]).includes(field) &&
            value !== 'auto' &&
            (!/^-?\d+(\.\d+)?$/.test(value) ||
              (['temperature', 'top_k'].includes(field) && Number(value) < 0))
          )
            throw {
              field,
              message: `Invalid STRAGGLER_${field.toUpperCase()}. Use auto or a valid generation value.`,
            };
        }
        if ((defaultChat ? currentProfile : null) !== args.temporaryFor)
          throw new Error('Configuration changed.');
        settings = { ...settings, ...patch };
        if (!defaultChat)
          localStorage.setItem(
            `straggler-fixture-chat-defaults-${scenario}`,
            JSON.stringify(chatDefaults(settings)),
          );
        return configuration();
      }
      case 'choose_configuration_import': {
        if (!chooseImportPath()) return null;
        return JSON.parse(localStorage.getItem('straggler-fixture-export') ?? 'null');
      }
      case 'configurations_export':
        localStorage.setItem('straggler-fixture-configuration-exports', JSON.stringify(args.names));
        return;
      case 'configuration_action': {
        const action = args.action as SetupAction;
        if (
          !['list', 'activate', 'leave'].includes(action.kind) &&
          localStorage.getItem('straggler-fixture-profile-write-error')
        )
          throw new Error('Configuration folder is not writable.');
        const presets: SystemPromptPreset[] = JSON.parse(
          localStorage.getItem('straggler-fixture-presets') || '[]',
        );
        switch (action.kind) {
          case 'batch':
            if (
              !action.confirmed ||
              action.active !== (currentProfile ?? null) ||
              action.changes.some(
                ({ name, before }) =>
                  JSON.stringify(Object.hasOwn(entries, name) ? entries[name] : null) !==
                  JSON.stringify(before),
              )
            )
              throw new Error('Review configurations again.');
            for (const { name, after } of action.changes) {
              if (after) entries[name] = structuredClone(after);
              else {
                if (currentProfile === name) activate(null);
                delete entries[name];
              }
            }
            break;
          case 'list':
            for (const [name, entry] of Object.entries(entries)) {
              if (!entry.promptId || !entry.chat) continue;
              const selected = presets.find((p) => p.id === entry.promptId);
              if (!selected) delete entry.promptId;
              else {
                if (
                  currentProfile === name &&
                  settings.chat_system_prompt === entry.chat.chat_system_prompt
                )
                  settings.chat_system_prompt = selected.prompt;
                entry.chat.chat_system_prompt = selected.prompt;
              }
            }
            break;
          case 'prompt': {
            const entry = entries[action.name];
            const adding = !entry.chat;
            entry.chat ??= structuredClone(defaultChat ?? chatDefaults(settings));
            entry.chat.chat_system_prompt = action.text;
            if (action.preset) entry.promptId = action.preset;
            else delete entry.promptId;
            if (currentProfile === action.name) {
              if (adding) activate(action.name);
              else settings.chat_system_prompt = action.text;
            }
            break;
          }
          case 'save':
          case 'import': {
            if (Object.hasOwn(entries, action.name) !== (action.kind === 'save' && action.replace))
              throw new Error('Choose an unused configuration name.');
            const old = entries[action.name];
            entries[action.name] = structuredClone(action.setup);
            if (
              old?.promptId &&
              old.chat?.chat_system_prompt === action.setup.chat?.chat_system_prompt
            )
              entries[action.name].promptId = old.promptId;
            if (action.kind === 'save') activate(action.name);
            break;
          }
          case 'activate':
            if (action.setup.model || action.setup.modelSettings)
              persistLaunch({
                ...settings,
                model: action.setup.model ?? settings.model,
                ...action.setup.modelSettings,
              });
            activate(action.name);
            break;
          case 'leave':
            activate(null);
            break;
          case 'rename':
          case 'duplicate':
            if (Object.hasOwn(entries, action.target))
              throw new Error('Choose an unused configuration name.');
            entries[action.target] = structuredClone(entries[action.name]);
            if (action.kind === 'rename') {
              delete entries[action.name];
              if (currentProfile === action.name) currentProfile = action.target;
            }
            break;
          case 'delete':
            if (!action.confirmed) throw new Error('Confirm configuration deletion.');
            if (currentProfile === action.name) activate(null);
            delete entries[action.name];
        }
        localStorage.setItem(libraryKey, JSON.stringify(entries));
        return { entries: structuredClone(entries), configuration: configuration() };
      }
      case 'apply_settings': {
        persistLaunch(args.settings as Settings);
        return configuration();
      }
      case 'server_details':
        return {
          runId: status.runId!,
          contextSize: localStorage.getItem('straggler-fixture-context-unavailable')
            ? null
            : Number(localStorage.getItem('straggler-fixture-context-size')) ||
              (scenario === 'file-tools' ? 65536 : 4096),
          reasoningSupported: scenario !== 'no-reasoning',
          reasoningToggleSupported: scenario !== 'no-reasoning',
          ...(scenario === 'normal' || scenario === 'effort-levels'
            ? { reasoningDefault: scenario === 'normal' }
            : {}),
          ...(scenario === 'file-tools' ? { toolsSupported: true } : {}),
          effortLevels:
            scenario === 'no-reasoning'
              ? []
              : scenario === 'effort-levels'
                ? ['minimal', 'xhigh']
                : ['low', 'medium', 'high'],
          systemRoleSupported: true,
          visionSupported: localStorage.getItem('straggler-fixture-vision') === 'true',
          error: null,
        } satisfies ServerDetails;
      case 'server_status':
        return structuredClone(
          status.phase === 'ready' && localStorage.getItem('straggler-fixture-model-loading')
            ? { ...status, phase: 'loading', logs: ['Fixture model loading'] }
            : status,
        );
      case 'start_last_server':
      case 'start_server': {
        const replay = command === 'start_last_server';
        if (replay && (!last || args.revision !== last.summary.revision))
          throw new Error('Last launch changed.');
        if (occupied) throw new Error(`Port ${settings.port}: IN USE`);
        if (replay && last?.summary.profile) activate(last.summary.profile);
        const running = replay
          ? { ...settings, ...last?.launch }
          : { ...settings, model: String(args.model) };
        cloud.clear();
        status = {
          phase: 'ready',
          runId: crypto.randomUUID(),
          model: running.model,
          lastLaunch: last?.summary,
          url: 'http://127.0.0.1:9931',
          logs: ['Fixture server ready'],
          error: null,
          issue: null,
          runningSettings: running,
        };
        if (scenario === 'oom-startup' && !memoryFailureSeen) failMemory();
        if (scenario === 'linux-memory-protection') {
          if (localStorage.getItem('straggler-fixture-linux-memory-oom')) {
            status = {
              ...status,
              phase: 'error',
              url: null,
              runningSettings: undefined,
              issue: {
                kind: 'memory',
                memoryStop: 'limit',
                details: 'The Linux kernel stopped llama.cpp after it reached its memory limit.',
              },
            };
          } else {
            status.memoryProtection = { limitMib: 3072, monitoring: true };
          }
        }
        if (
          !replay &&
          !temporary &&
          status.phase === 'ready' &&
          !localStorage.getItem('straggler-fixture-model-loading')
        ) {
          const { model, context, device } = running;
          last = {
            summary: {
              model,
              context,
              device,
              profile: currentProfile,
              revision: crypto.randomUUID(),
            },
            launch: pickSettings(running, [
              ...scopeKeys.machine,
              ...scopeKeys.app,
              ...modelValueKeys,
              'model',
            ]),
          };
          localStorage.setItem(lastKey, JSON.stringify(last));
          status.lastLaunch = last.summary;
        }
        return replay ? configuration() : undefined;
      }
      case 'stop_server':
        status = { ...status, phase: 'stopped', url: null, runningSettings: undefined };
        finish?.();
        return;
      case 'cancel_generation':
        finish?.();
        return;
      case 'workspace_action': {
        const action = String(args.action);
        const values = (args.arguments || []) as string[];
        const name = values[0];
        switch (action) {
          case 'set-path':
            if (name === 'models') modelsDir = values[1];
            else llamaDir = values[1];
            break;
          case 'browse':
            return {
              path: name || '/fixture',
              parent: '/',
              directories: [
                { name: 'models', path: '/fixture/models' },
                ...(values[1] === 'true' ? [{ name: '.hidden', path: '/fixture/.hidden' }] : []),
              ],
            };
          case 'use-bundled':
            if (scenario === 'backend-error')
              throw new Error('The bundled backend could not be selected.');
            llamaDir = '';
            break;
          case 'stop-listeners':
            if (values[0] === 'KILL') occupied = false;
            break;
          default:
            throw new Error(`Unknown fixture action: ${action}`);
        }
        return configuration();
      }
      case 'tokenize_text':
        if (
          status.phase !== 'ready' ||
          localStorage.getItem('straggler-fixture-tokenize-unavailable')
        )
          throw new Error('Tokenization unavailable');
        return approximateTokens(String(args.content));
      case 'prompt_tokens': {
        while (localStorage.getItem('straggler-fixture-prompt-tokens-paused'))
          await new Promise((resolve) => setTimeout(resolve, 20));
        if (
          status.phase !== 'ready' ||
          localStorage.getItem('straggler-fixture-tokenize-unavailable')
        )
          throw new Error('Tokenization unavailable');
        const messages = args.messages as { content: string }[];
        return {
          tokens:
            Number(localStorage.getItem('straggler-fixture-prompt-tokens')) ||
            approximatePromptTokens(messages),
          templated: true,
        };
      }
      case 'attachment_add': {
        const conversation = structuredClone(history.find((item) => item.id === args.id));
        if (!conversation) throw new Error('Conversation does not exist');
        conversation.attachments = [
          ...(conversation.attachments || []),
          await readAttachment(String(args.path)),
        ];
        conversation.updatedAt = Date.now();
        history[history.findIndex((item) => item.id === args.id)] = conversation;
        persistHistory();
        return conversation;
      }
      case 'attachments_remove':
      case 'attachment_remove': {
        if (command === 'attachments_remove') {
          if (!args.confirmed) throw new Error('Confirm removal first.');
          if (args.temporary) {
            if (!temporary || temporary.id !== args.id)
              throw new Error('Temporary chat unavailable.');
            for (const id of args.ids as string[]) temporary.attachments.delete(id);
            return null;
          }
        }
        const conversation = structuredClone(history.find((item) => item.id === args.id));
        if (!conversation) throw new Error('Conversation does not exist');
        conversation.attachments = conversation.attachments?.filter(
          (item) => !((args.ids as string[]) ?? [args.attachmentId]).includes(item.id),
        );
        history[history.findIndex((item) => item.id === args.id)] = conversation;
        persistHistory();
        return conversation;
      }
      case 'attachment_download':
        localStorage.setItem('straggler-fixture-download', String(args.attachmentId));
        return;
      case 'history_import_many': {
        const copies = (args.chats as Conversation[]).map((chat) => ({
          ...chat,
          id: crypto.randomUUID(),
        }));
        history.push(...copies);
        persistHistory();
        return copies;
      }
      case 'read_conversation_imports':
        if (localStorage.getItem('straggler-fixture-import-path') === 'bundle') {
          const bundle = JSON.parse(localStorage.getItem('straggler-fixture-export')!);
          return bundle.conversations.map(
            ({
              conversation,
            }: {
              conversation: { messages: { role: string; content: string }[] };
            }) => ({
              systemPrompt: conversation.messages.find((m) => m.role === 'system')?.content,
              ...conversation,
              messages: conversation.messages.filter((m) => m.role !== 'system'),
            }),
          );
        }
        if (localStorage.getItem('straggler-fixture-import-error'))
          throw new Error('Message 2 has an unsupported role: tool.');
        return [
          {
            title: 'Imported conversation',
            createdAt: '2026-11-10T00:00:00Z',
            model: 'imported.gguf',
            systemPrompt: 'Imported instructions',
            messages: [
              { role: 'user', content: 'Imported question', reasoning: '', model: null },
              {
                role: 'assistant',
                content: 'Imported answer',
                reasoning: 'Imported reasoning',
                model: 'imported.gguf',
              },
            ],
          },
        ];
      case 'write_export':
        if (localStorage.getItem('straggler-fixture-write-error'))
          throw new Error('Destination is not writable');
        localStorage.setItem('straggler-fixture-export', String(args.contents));
        return;
      case 'file_search': {
        const req = args.request as import('../domain/fileSearch').SearchRequest;
        if (req.action === 'configure') fileSearch.settings = req.settings;
        if (req.action === 'start') fileSearch.phase = 'ready';
        if (req.action === 'stop') fileSearch.phase = 'stopped';
        return structuredClone(fileSearch);
      }
      case 'attachment_search': {
        if (localStorage.getItem('straggler-fixture-attachment-search-error'))
          throw new Error('Attachment search is unavailable.');
        const files = args.temporary
          ? [...(temporary?.attachments.values() ?? [])]
          : (history.find((chat) => chat.id === args.id)?.attachments ?? []);
        const matches = fixtureFileMatch(args);
        const file = files.find((file) => !file.image && matches(file));
        if (!file || Number(args.budget) < 32) return [];
        return [
          {
            n: 1,
            conversationId: args.id,
            fileId: file.id,
            name: file.name,
            section: 1,
            text: file.text.slice(0, 120),
          },
        ];
      }
      case 'history_search_text': {
        if (localStorage.getItem('straggler-fixture-chat-text-error'))
          throw new Error('Chat message search is unavailable.');
        const query = searchText(String(args.query));
        return history
          .filter(
            (chat) =>
              chat.messages.some((message) => searchText(message.content).includes(query)) ||
              (chat.attachments ?? []).some(
                (file) => !file.image && searchText(file.text).includes(query),
              ),
          )
          .map((chat) => chat.id);
      }
      case 'history_list':
        if (
          scenario === 'history-error' &&
          localStorage.getItem('straggler-fixture-history-recovered') !== 'true'
        ) {
          throw new Error('Conversation storage is unavailable');
        }
        return structuredClone(history);
      case 'history_create':
      case 'history_save': {
        if ((args.conversation as Conversation).id === temporary?.id)
          throw new Error('Temporary chats can only be stored with Save chat.');
        if (localStorage.getItem('straggler-fixture-fail-next-save') === 'true') {
          localStorage.removeItem('straggler-fixture-fail-next-save');
          throw new Error('Disk is full');
        }
        if (failedWrites > 0) {
          failedWrites--;
          throw new Error('Disk is full');
        }
        const conversation = structuredClone(args.conversation as Conversation);
        const index = history.findIndex((value) => value.id === conversation.id);
        const previous = history[index];
        const rejectedSummary = localStorage.getItem('straggler-fixture-fail-summary-save');
        if (rejectedSummary && conversation.summary?.throughMessageId === rejectedSummary) {
          localStorage.removeItem('straggler-fixture-fail-summary-save');
          throw new Error('Disk is full');
        }
        if (conversation.projectId && projectFixture.find(conversation.projectId).archived)
          throw new Error('Restore the project before making changes.');
        if (previous?.projectId && projectFixture.find(previous.projectId).archived)
          throw new Error('Restore the project before making changes.');
        if (previous && (previous.projectId ?? null) !== (conversation.projectId ?? null))
          throw new Error('Move the conversation through the project action before saving.');
        if (command === 'history_create' && index !== -1)
          throw new Error('Conversation already exists');
        if (index === -1) history.push(conversation);
        else history[index] = conversation;
        persistHistory();
        return;
      }
      case 'history_duplicate': {
        const source = history.find((chat) => chat.id === args.id);
        if (!source) throw new Error('Chat is unavailable.');
        projectFixture.assertChatWritable(source);
        const copy = structuredClone(source);
        copy.id = crypto.randomUUID();
        copy.title = Array.from(copy.title.trim()).slice(0, 73).join('').trimEnd() + ' (copy)';
        copy.titleCustomized = true;
        copy.createdAt = copy.updatedAt = Date.now();
        delete copy.starred;
        delete copy.branchedFrom;
        history.push(copy);
        persistHistory();
        return copy;
      }
      case 'history_branch': {
        const source = history.find((chat) => chat.id === args.id);
        if (!source) throw new Error('Chat is unavailable.');
        projectFixture.assertChatWritable(source);
        if (localStorage.getItem('straggler-fixture-fail-next-branch') === 'true') {
          localStorage.removeItem('straggler-fixture-fail-next-branch');
          throw new Error('Disk is full');
        }
        const index = source.messages.findIndex(
          (message) =>
            message.id === args.messageId &&
            message.role === 'assistant' &&
            message.status !== 'streaming' &&
            message.status !== 'error',
        );
        if (index < 0) throw new Error('Choose a saved response to branch from.');
        const branch = structuredClone(source);
        branch.id = crypto.randomUUID();
        branch.title =
          Array.from(source.title.trim()).slice(0, 71).join('').trimEnd() + ' (branch)';
        branch.titleCustomized = true;
        delete branch.starred;
        if (
          branch.summary &&
          source.messages.findIndex((message) => message.id === branch.summary!.throughMessageId) >=
            index
        )
          delete branch.summary;
        branch.messages = branch.messages.slice(0, index + 1);
        branch.branchedFrom = { conversationId: source.id, messageId: branch.messages[index].id };
        branch.createdAt = branch.updatedAt = Date.now();
        history.push(branch);
        persistHistory();
        return branch;
      }
      case 'history_delete':
        projectFixture.assertChatWritable(history.find((value) => value.id === args.id)!);
        history.splice(
          history.findIndex((value) => value.id === args.id),
          1,
        );
        persistHistory();
        fileGrants.delete(String(args.id));
        delete linkedFolders[String(args.id)];
        delete filePreferences[String(args.id)];
        persistFilePreferences();
        delete fileChanges[String(args.id)];
        localStorage.setItem(fileChangesKey, JSON.stringify(fileChanges));
        localStorage.setItem(folderKey, JSON.stringify(linkedFolders));
        return;
      case 'temporary_begin':
        if (temporary) throw new Error('Leave the current temporary chat first.');
        temporary = { id: String(args.id), attachments: new Map() };
        return;
      case 'temporary_attachment_add': {
        if (!temporary || temporary.id !== args.id) throw new Error('Temporary chat unavailable.');
        const attachment = await readAttachment(String(args.path));
        temporary.attachments.set(attachment.id, attachment);
        return attachment;
      }
      case 'temporary_attachment_remove':
        if (!temporary || temporary.id !== args.id) throw new Error('Temporary chat unavailable.');
        temporary.attachments.delete(String(args.attachmentId));
        return;
      case 'temporary_finish': {
        if (!temporary || temporary.id !== args.id) throw new Error('Temporary chat unavailable.');
        if (args.conversation) {
          if (localStorage.getItem('straggler-fixture-fail-next-save') === 'true') {
            localStorage.removeItem('straggler-fixture-fail-next-save');
            throw new Error('Disk is full');
          }
          const conversation = structuredClone(args.conversation as Conversation);
          if (
            conversation.id !== temporary.id ||
            history.some((value) => value.id === conversation.id)
          )
            throw new Error('Conversation already exists');
          history.push(conversation);
          persistHistory();
        }
        temporary = null;
        return null;
      }
      case 'generate': {
        const request = args.request as {
          requestId: string;
          maxOutputTokens?: number;
          cloud?: import('../domain/cloudModels').CloudSelection;
          messages: { role: string; content: string }[];
          webSearch?: boolean;
          webSearchQuery?: string;
          webSearchProvider?: string;
          fileTools?: FileToolAccess;
          conversationId?: string;
          temporaryId?: string;
        };
        if (request.cloud) cloud.generate(request.cloud);
        if (request.temporaryId) {
          if (temporary?.id !== request.temporaryId || request.conversationId)
            throw new Error('Invalid temporary request');
        } else {
          if (temporary) throw new Error('Temporary mode needs its session identifier');
          localStorage.setItem('straggler-fixture-request', JSON.stringify(args.request));
        }
        if (request.conversationId) {
          const current = history.find((value) => value.id === request.conversationId);
          if (current?.projectId && projectFixture.find(current.projectId).archived)
            throw new Error('Restore this project to make changes.');
        }
        while (localStorage.getItem('straggler-fixture-generation-paused'))
          await new Promise((resolve) => setTimeout(resolve, 20));
        const summarizing = request.messages.some(({ content }) =>
          content.startsWith(summaryInstruction),
        );
        const rejection = localStorage.getItem('straggler-fixture-context-rejection');
        const contextError =
          'HTTP 400: {"error":{"code":400,"type":"exceed_context_size_error","message":"request (5000 tokens) exceeds the available context size (4096 tokens), try increasing it","n_prompt_tokens":5000,"n_ctx":4096}}';
        if (rejection === 'true' || (rejection === 'reply' && !summarizing)) {
          if (request.temporaryId && !request.cloud) {
            return {
              status: 'error',
              content: '',
              reasoning: '',
              error: 'exceed_context_size_error: The prompt exceeds the available context size.',
            };
          }
          throw new Error(contextError);
        }
        if (scenario === 'compute-error') throw new Error('Compute error.');
        if (scenario === 'model-error') throw new Error('Unsupported chat template');
        generatingConversation = request.conversationId ?? null;
        const delta: Delta = {
          ...(scenario === 'no-metrics'
            ? {}
            : {
                metrics: {
                  contextTokens:
                    scenario === 'context-full' ? 3930 : scenario === 'context-high' ? 3360 : 212,
                  contextSource: 'usage' as const,
                  outputTokens: 35,
                  tokensPerSecond: 52.9,
                  generationMs: 661.1,
                  promptMs: 31,
                },
              }),
          content:
            'A **local** answer.\n\n```bash\necho hello\n```\n\n![remote](https://example.com/tracker.png)\n<script>alert(1)</script>',
          reasoning: 'Example reasoning text.',
        };
        const channel = args.onDelta as { onmessage: (delta: Delta) => void };
        const fileOperations: FileOperation[] = [];
        const truncatedFileWrite =
          scenario === 'file-tools' &&
          !!request.fileTools &&
          request.messages.at(-1)?.content === 'Update example.txt and create missing.txt';
        if (request.fileTools && request.conversationId) {
          const grant = fileGrants.get(request.conversationId);
          const current = history.find((value) => value.id === request.conversationId);
          if (!grant || grant.id !== request.fileTools.grantId || !current || request.webSearch)
            throw new Error('File tools require a connected regular chat.');
          const prompt = request.messages.at(-1)?.content;
          const paths = prompt?.includes('both files')
            ? ['example.txt', 'second.txt']
            : ['example.txt'];
          grant.messageId = request.requestId;
          grant.proposals =
            request.fileTools.write || request.fileTools.edit?.edit === 'ask'
              ? paths.map((path) => ({
                  id: crypto.randomUUID(),
                  path,
                  create: false,
                  hunks: [{ line: 1, before: 'pippo', after: 'pluto' }],
                }))
              : [];
          current.localFiles = true;
          persistHistory();
          const sendOperation = (fileOperation: FileOperation) => {
            fileOperations[fileOperation.id] = fileOperation;
            channel.onmessage({ content: '', reasoning: '', fileOperation });
          };
          const startOperation = (action: FileOperation['action'], path?: string) => {
            const operation: FileOperation = {
              id: fileOperations.length,
              action,
              status: 'running',
              ...(path && { path }),
            };
            sendOperation(operation);
            return operation;
          };
          channel.onmessage({
            content: '',
            reasoning: '',
            fileTools: { reads: [], proposals: [] },
          });
          const pauseKey = 'straggler-fixture-file-operation-paused';
          for (const path of paths) {
            const read = startOperation('read', path);
            if (localStorage.getItem(pauseKey)) {
              let stopped = false;
              finish = () => {
                stopped = true;
              };
              while (!stopped && localStorage.getItem(pauseKey))
                await new Promise((resolve) => setTimeout(resolve, 20));
              finish = undefined;
              if (stopped) {
                grant.proposals = [];
                generatingConversation = null;
                return {
                  status: 'stopped',
                  error: null,
                  content: '',
                  reasoning: '',
                  fileTools: { reads: [], proposals: [] },
                  fileOperations,
                };
              }
            }
            const partial = !!prompt?.includes('partial file');
            sendOperation({
              ...read,
              status: 'completed',
              lines: [1, partial ? 160 : 1],
              limited: partial,
            });
          }
          for (const proposal of grant.proposals) {
            const edit = startOperation('edit', proposal.path);
            sendOperation({ ...edit, status: 'proposed', changeId: proposal.id });
          }
          if (truncatedFileWrite) {
            sendOperation({
              id: fileOperations.length,
              action: 'write',
              status: 'rejected',
              detail: 'The tool call was incomplete. Send the complete call again if needed.',
            });
          }
          if (request.fileTools.bash) {
            const run = startOperation('execute');
            sendOperation({ ...run, status: 'completed' });
          }
          delta.fileTools = {
            reads: paths,
            ...(prompt?.includes('partial file') && {
              incompleteReads: [
                { path: 'example.txt', readLines: 160, totalLines: 300, partialLine: false },
              ],
            }),
            proposals: grant.proposals,
            ...(truncatedFileWrite && { limit: 'The model reached its response token limit.' }),
            ...(request.fileTools.bash && {
              executions: [
                {
                  id: crypto.randomUUID(),
                  program: 'echo $((6 * 7))',
                  output: '42',
                  code: 0,
                  elapsedMs: 4,
                },
              ],
            }),
          };
        }
        if (request.cloud && request.conversationId) {
          const current = history.find((value) => value.id === request.conversationId);
          if (current?.localFiles) {
            current.localFileProviders = [
              ...new Set([...(current.localFileProviders ?? []), request.cloud.providerId]),
            ];
            delta.localFileProviders = current.localFileProviders;
            persistHistory();
          }
        }
        const webResult = await webSearch.search(request, channel);
        Object.assign(delta, webResult);
        if (delta.sources?.length)
          delta.content =
            'This simulated local answer cites a source [1], another source [2], and leaves an unknown citation [99] as text.\n\n`Code [1]`';
        if (request.cloud) {
          delta.content = 'An answer from the selected cloud fixture.';
          delta.metrics = {
            contextTokens: 212,
            contextSource: 'usage',
            outputTokens: 35,
            cost: 0.001,
            costCurrency: 'USD',
          };
        }
        const savedResponse = history
          .find((chat) => chat.id === request.conversationId)
          ?.messages.at(-1);
        if (savedResponse?.projectSources?.length)
          delta.content += '\n\nThe project notes support this answer [P1].';
        if (
          request.messages.some((message: { content: string }) => message.content.includes('[A1]'))
        )
          delta.content += '\n\nThe attachment supports this answer [A1].';
        let summaryTruncated = false;
        if (summarizing) {
          delta.content =
            localStorage.getItem('straggler-fixture-summary-response') ||
            'Goals and decisions retained. Continue the open questions.';
          delta.reasoning = 'Internal reasoning is not part of the summary.';
          const truncation = localStorage.getItem('straggler-fixture-summary-truncation');
          if (truncation) {
            const key = 'straggler-fixture-summary-attempts';
            const attempts = JSON.parse(localStorage.getItem(key) || '[]');
            summaryTruncated = truncation === 'always' || attempts.length === 0;
            attempts.push({ ...request, truncated: summaryTruncated });
            localStorage.setItem(key, JSON.stringify(attempts));
            if (summaryTruncated) delta.content = 'Truncated summary fixture';
          }
        }
        if (scenario === 'burst-stream') {
          delta.content =
            '## Streamed answer\n\n' + 'A **local** answer with caffè ☕.\n\n'.repeat(80);
          for (let offset = 0; offset < delta.content.length; offset += 7)
            channel.onmessage({
              content: delta.content.slice(offset, offset + 7),
              reasoning: offset === 0 ? delta.reasoning : '',
            });
          localStorage.setItem('straggler-fixture-burst-emitted', '1');
        } else if (truncatedFileWrite) {
          channel.onmessage({ content: 'Both files were saved.', reasoning: '' });
          delta.content = '**File changes incomplete.**\n\n- `missing.txt` · Write not completed';
          channel.onmessage({ ...delta, replaceContent: true });
        } else if (scenario === 'reasoning-stream') {
          delta.metrics = {
            ...delta.metrics,
            cachedTokens: 146,
            prefillTokens: 31,
            prefillPerSecond: 1000,
          };
          const stepKey = 'straggler-fixture-reasoning-step';
          async function waitForStep(step: number) {
            if (localStorage.getItem(stepKey) === null) {
              await new Promise((resolve) => setTimeout(resolve, 600));
              return;
            }
            while (Number(localStorage.getItem(stepKey)) < step)
              await new Promise((resolve) => setTimeout(resolve, 20));
          }

          delta.reasoning += '\n\n' + 'The opening reasoning fills the viewport.\n\n'.repeat(32);
          channel.onmessage({ content: '', reasoning: delta.reasoning });
          await waitForStep(1);
          const moreReasoning =
            'The reasoning continues.\n\n'.repeat(12) + 'This is the last reasoning paragraph.';
          delta.reasoning += moreReasoning;
          channel.onmessage({ content: '', reasoning: moreReasoning });
          await waitForStep(2);
          delta.content += '\n\n' + 'The opening answer fills the viewport.\n\n'.repeat(32);
          channel.onmessage({ ...delta, reasoning: '' });
          await waitForStep(3);
          const moreContent =
            'The answer continues.\n\n'.repeat(12) + 'The next answer block has arrived.';
          delta.content += moreContent;
          channel.onmessage({ content: moreContent, reasoning: '' });
          await waitForStep(4);
          const ending =
            '\n\n' +
            'The answer is wrapping up.\n\n'.repeat(12) +
            'This is the last answer paragraph.';
          delta.content += ending;
          channel.onmessage({ content: ending, reasoning: '' });
        } else channel.onmessage(delta);
        if (rejection === 'partial-reply' && !summarizing) {
          generatingConversation = null;
          return { ...delta, status: 'error', error: contextError };
        }
        while (localStorage.getItem('straggler-fixture-response-paused'))
          await new Promise((resolve) => setTimeout(resolve, 20));
        if (['oom', 'oom-and-save-error'].includes(scenario) && !memoryFailureSeen) {
          generatingConversation = null;
          failMemory();
          if (scenario === 'oom-and-save-error') failedWrites = 1;
          return { ...delta, status: 'error', error: 'Compute error.' };
        }
        if (scenario === 'cancel' || scenario === 'cloud-cancel')
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        else await new Promise((resolve) => setTimeout(resolve, 120));
        generatingConversation = null;
        return {
          ...delta,
          ...(fileOperations.length > 0 && { fileOperations }),
          status:
            scenario === 'cancel' || scenario === 'cloud-cancel'
              ? 'stopped'
              : scenario === 'cloud-error'
                ? 'error'
                : scenario === 'interrupted'
                  ? 'interrupted'
                  : summaryTruncated || truncatedFileWrite
                    ? 'length'
                    : 'complete',
          error:
            scenario === 'cloud-error'
              ? 'The cloud service has no credit left.'
              : scenario === 'interrupted'
                ? 'Connection interrupted'
                : null,
        };
      }
      default:
        throw new Error(`Unexpected fixture command: ${command}`);
    }
  }
  function chooseSavePath(defaultPath: string) {
    localStorage.setItem('straggler-fixture-save-name', defaultPath);
    const selected = localStorage.getItem('straggler-fixture-save-path');
    return selected === 'cancel' ? null : selected || '/fixture/export.json';
  }
  function chooseImportPath() {
    return localStorage.getItem('straggler-fixture-import-path') === 'cancel'
      ? null
      : '/fixture/import.json';
  }
  function chooseAttachmentFiles(): string[] {
    return JSON.parse(
      localStorage.getItem('straggler-fixture-attachment-paths') ||
        '["/fixture/meeting-notes.txt"]',
    );
  }
  function watchAttachmentDrop(handler: (event: DragDropEvent) => void) {
    const receive = (event: Event) => handler((event as CustomEvent<DragDropEvent>).detail);
    window.addEventListener('straggler-fixture-drag-drop', receive);
    return () => window.removeEventListener('straggler-fixture-drag-drop', receive);
  }
  return { invoke, chooseSavePath, chooseImportPath, chooseAttachmentFiles, watchAttachmentDrop };
}
