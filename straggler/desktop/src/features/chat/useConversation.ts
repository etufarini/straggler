import {
  minimumCompactionReply,
  compactionPlan,
  summaryAfterChange,
  summaryChunk,
  summaryRequest,
  summaryTextError,
} from '../../domain/compaction';
import type { CompactionReport, CompactionResult, DraftCompaction } from '../../domain/compaction';
import {
  approximatePromptTokens,
  approximateTokens,
  estimateImageTokens,
} from '../../domain/attachments';
import type { ActiveCloud } from '../../domain/cloudModels';
import { linkedFilesWithoutSearch } from '../../domain/fileTools';
import useFileTools from './fileTools/useFileTools';
import type { Project } from '../../domain/projects';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMessageScroll from './useMessageScroll';
import {
  Channel,
  invoke,
  isTauri,
  saveConversationExport,
  chooseConversationImport,
  estimatePromptTokens,
  measureResourceContext,
} from '../../services/desktop';
import { historyMode, historyWindow, fitHistory } from '../../domain/historyWindow';
import { planFiles } from '../../domain/fileRetrieval';
import { retrieveFiles } from './retrieveFiles';
import { fileName, newConversation } from '../../domain/types';
import {
  historyForDraft,
  inheritedChatOptions,
  replyTargetTokens,
  requestReasoning,
  resolveChatOptions,
} from '../../domain/chat';
import { replaceMessage, regenerationHistory } from '../../domain/messageActions';
import { materializeImport } from '../../domain/conversationImport';
import type { ImportedConversation } from '../../domain/conversationImport';
import {
  assembleProjectRequest,
  resourceContextState,
  resourceRequestText,
  resolveProjectSystemPrompt,
} from '../../domain/projectContext';
import { flushStorage, serializeStorage } from '../../domain/storageQueue';
import type { StorageQueue } from '../../domain/storageQueue';
import type { ProjectsController } from '../projects/useProjects';
import {
  serializeConversation,
  serializeConversationMarkdown,
} from '../../domain/conversationExport';
import type { ConversationExportKind } from '../../domain/conversationExport';
import { errorDetail, isContextRejection } from '../../domain/errors';
import type { WebSearchController } from '../websearch/useWebSearch';
import type { WebSearchRetry } from '../../domain/webSearch';
import type {
  Conversation,
  Delta,
  Message,
  Response,
  ServerDetails,
  ServerStatus,
  Settings,
  ChatOptions,
} from '../../domain/types';

const summaryCanceled = 'Summary canceled.';
type FileRetrieval = Awaited<ReturnType<typeof retrieveFiles>>;
type CompactionContext = {
  compareCompaction: (before: Conversation, after: Conversation) => Promise<CompactionResult>;
  recordCompaction: (conversation: Conversation, report: CompactionReport) => void;
  measureDraftCompaction: (
    automatic: boolean,
    stopped: () => boolean,
  ) => Promise<DraftCompaction | null>;
};
type CompactionContinuation = 'draft' | 'automatic';
type CompactedDraft = {
  chat: Conversation;
  recordCompaction: CompactionContext['recordCompaction'];
  report: CompactionReport;
};

export function useConversation(
  server: ServerStatus,
  settings: Settings | undefined,
  contextSize: number | null | undefined,
  projects: ProjectsController,
  saveQueue: StorageQueue,
  cloud: ActiveCloud | null,
  ensureCloudConsent: (linkedFiles?: boolean) => Promise<boolean>,
  serverDetails: ServerDetails | null,
  fileToolMinimumContext: number | undefined,
  bashRuntimeAvailable: boolean | undefined,
  webSearch: WebSearchController,
) {
  const systemRoleSupported = serverDetails?.systemRoleSupported ?? null;
  const visionSupported = serverDetails?.visionSupported === true;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [chat, setChat] = useState<Conversation>(newConversation);
  const resourceProject = projects.projects.find((project) => project.id === chat.projectId);
  const resourcesAvailable = !chat.projectId || !!resourceProject;
  const resourceInstructions = resourcesAvailable
    ? resolveProjectSystemPrompt(chat, settings, resourceProject)
    : '';
  const inferredResourceContext = useMemo(
    () =>
      resourcesAvailable
        ? resourceContextState(chat, settings, resourceProject, contextSize)
        : null,
    [
      chat.attachments,
      chat.projectId,
      resourceInstructions,
      resourceProject,
      resourcesAvailable,
      contextSize,
    ],
  );
  async function measureFiles(
    current: Conversation,
    project: Project | undefined,
    capacity: number,
    instructions = resolveProjectSystemPrompt(current, settings, project),
  ) {
    const context = await measureResourceContext(
      resourceRequestText(current, settings, project),
      instructions,
      capacity,
    );
    return {
      id: current.id,
      attachments: current.attachments,
      project,
      instructions,
      capacity,
      runId: server.runId,
      context,
    };
  }
  const [fileDecision, setFileDecision] = useState<Awaited<ReturnType<typeof measureFiles>>>();
  useEffect(() => {
    if (
      !contextSize ||
      !resourcesAvailable ||
      (!resourceProject && !chat.attachments?.some((file) => !file.image))
    )
      return;
    let active = true;
    void measureFiles(chat, resourceProject, contextSize, resourceInstructions).then((decision) => {
      if (active) setFileDecision(decision);
    });
    return () => {
      active = false;
    };
  }, [
    chat.id,
    chat.attachments,
    resourceProject,
    resourceInstructions,
    resourcesAvailable,
    contextSize,
    server.runId,
    server.phase,
  ]);
  const resourceContext =
    fileDecision?.id === chat.id &&
    fileDecision.attachments === chat.attachments &&
    fileDecision.project === resourceProject &&
    fileDecision.instructions === resourceInstructions &&
    fileDecision.capacity === contextSize &&
    fileDecision.runId === server.runId
      ? fileDecision.context
      : inferredResourceContext;
  const [input, updateInput] = useState('');
  const [searchActivity, setSearchActivity] = useState('');
  const [fileSearchResult, setFileSearchResult] = useState<{
    id: string;
    status: FileRetrieval['status'];
  }>();
  const filePlan = useMemo(
    () =>
      resourceContext?.search
        ? planFiles(resourceProject, chat.attachments, input, resourceContext.fileAllowance!)
        : undefined,
    [resourceContext, resourceProject, chat.attachments, input],
  );
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<{ message: string; details?: string } | null>(
    null,
  );
  useEffect(() => setSummaryError(null), [chat.id]);
  const [temporaryId, setTemporaryId] = useState<string | null>(null);
  const fileTools = useFileTools(
    chat,
    conversations.some((value) => value.id === chat.id),
    (draft) =>
      setConversations((values) =>
        values.some((value) => value.id === draft.id) ? values : [draft, ...values],
      ),
  );
  const webSearchOn = !!webSearch.activeProvider && !chat.localFiles && !fileTools.folder?.read;
  const fileToolUnavailable = temporaryId
    ? 'File tools are available in regular chats.'
    : cloud
      ? serverDetails?.toolsSupported === true
        ? undefined
        : 'Choose an API model that advertises tool calling.'
      : serverDetails?.runId !== server.runId || serverDetails?.toolsSupported !== true
        ? 'Load a local model with a chat template that supports tools.'
        : undefined;
  const usingBash = !!fileTools.folder?.bash && !cloud;
  const fileToolContextWarning =
    fileToolMinimumContext !== undefined &&
    (cloud || (server.phase === 'ready' && serverDetails?.runId === server.runId)) &&
    (contextSize ?? 0) < fileToolMinimumContext
      ? { minimum: fileToolMinimumContext, current: contextSize }
      : undefined;
  const bashAvailable =
    !cloud && !fileToolUnavailable && !fileToolContextWarning && !!bashRuntimeAvailable;
  const fileToolAccess =
    fileToolContextWarning || fileToolUnavailable || (usingBash && !bashAvailable)
      ? undefined
      : fileTools.getRequest(!cloud);
  const reasoningProviderId =
    cloud?.kind === 'deepseek' &&
    cloud.model.details.toolsSupported === true &&
    (webSearchOn || !!fileToolAccess)
      ? cloud.selection.providerId
      : undefined;
  const fileToolBlock =
    fileTools.folder?.read && !fileToolContextWarning && !cloud ? fileToolUnavailable : undefined;

  const inputRevision = useRef(0);
  const temporaryRef = useRef<string | null>(null);
  const [contextError, setContextError] = useState<{
    message: string;
    kind: 'space' | 'space-after-compaction' | 'other';
  } | null>(null);
  const [branchError, setBranchError] = useState<{
    chatId: string;
    messageId: string;
    detail: string;
  } | null>(null);
  const [editor, setEditor] = useState<{ messageId: string; text: string } | null>(null);
  const [editingBusy, setEditingBusy] = useState(false);
  const mutation = useRef(false);
  const [storageError, setStorageError] = useState('');
  const [fileError, setFileError] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<{ fileName: string; details: string } | null>(
    null,
  );
  const [fileNotice, setFileNotice] = useState('');
  useEffect(() => {
    if (!fileNotice) return;
    const timer = setTimeout(() => setFileNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [fileNotice]);
  const [historyReady, setHistoryReady] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generationPhase, setGenerationPhase] = useState<'waiting' | 'reasoning' | 'generating'>(
    'waiting',
  );
  const chatRef = useRef(chat);
  // The initial blank chat is created before the saved settings arrive.
  const initialChat = useRef<string | null>(chat.id);
  useEffect(() => {
    if (!settings || !initialChat.current) return;
    const current = chatRef.current;
    const first = initialChat.current;
    initialChat.current = null;
    if (
      current.id === first &&
      !current.options &&
      !current.messages.length &&
      settings.chat_history !== 'full'
    ) {
      updateChat({
        ...current,
        options: { ...inheritedChatOptions, history: settings.chat_history },
      });
    }
  }, [settings]);
  const requestRef = useRef<string | null>(null);
  const cancelledRef = useRef<string | null>(null);
  const sendPromise = useRef<Promise<void> | null>(null);
  const streamFrame = useRef<number | null>(null);
  const rejectedDraft = useRef<{ chatId: string; userId: string } | null>(null);
  const mounted = useRef(true);
  const messageScroll = useMessageScroll(generating);
  const composerInput = useRef<{ focus: () => void }>(null);
  const manualSummaryPlan = useMemo(
    () => (chat.summary && !generating ? compactionPlan(chat, contextSize, 'manual') : undefined),
    [chat, contextSize, generating],
  );
  useEffect(() => {
    setContextError(null);
  }, [chat.attachments, chat.options?.history, contextSize]);

  function setInput(value: string) {
    inputRevision.current += 1;
    setContextError(null);
    updateInput(value);
  }

  function projectFor(value: Conversation) {
    return projects.current.current.find((project) => project.id === value.projectId);
  }

  async function flushSaves() {
    await projects.flush();
    await flushStorage(saveQueue);
    if (storageError && (chatRef.current.messages.length || chatRef.current.attachments?.length))
      throw new Error(storageError);
  }
  function updateChat(value: Conversation) {
    chatRef.current = value;
    setChat(value);
  }
  function updateConversations(value: Conversation) {
    setConversations((values) =>
      [value, ...values.filter((item) => item.id !== value.id)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      ),
    );
  }
  const loadHistory = useCallback(async () => {
    try {
      const values = await invoke<Conversation[]>('history_list');
      if (!mounted.current) return;
      setConversations(values);
      setHistoryReady(true);
      setStorageError('');
    } catch (e) {
      if (mounted.current) setStorageError(errorDetail(e).message);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (isTauri()) void loadHistory();
    return () => {
      mounted.current = false;
      if (streamFrame.current !== null) cancelAnimationFrame(streamFrame.current);
      streamFrame.current = null;
    };
  }, [loadHistory]);

  function save(value: Conversation, create = false): Promise<void> {
    if (value.id === temporaryRef.current) return Promise.resolve();
    const snapshot = structuredClone(value);
    const pending = serializeStorage(saveQueue, async () => {
      await invoke(create ? 'history_create' : 'history_save', { conversation: snapshot });
      if (mounted.current) {
        if (historyReady) setStorageError('');
        updateConversations(snapshot);
      }
    });
    void pending.catch((e) => {
      if (mounted.current && !create) setStorageError(errorDetail(e).message);
    });
    return pending;
  }

  async function cancel() {
    if (requestRef.current) {
      cancelledRef.current = requestRef.current;
      await invoke('cancel_generation', { requestId: requestRef.current });
    }
  }

  async function send(
    replacement?: Message[],
    submittedText?: string,
    {
      compacted,
      triedCompacting,
      searchRetry,
    }: {
      compacted?: CompactedDraft;
      triedCompacting?: boolean;
      searchRetry?: WebSearchRetry;
    } = {},
  ) {
    const text = (submittedText ?? input).trim();
    const draftRevision = inputRevision.current;
    if (
      (!replacement && (!text || (editor && submittedText === undefined))) ||
      requestRef.current ||
      mutation.current ||
      webSearch.busy ||
      fileTools.busy ||
      (!cloud && server.phase !== 'ready') ||
      (!temporaryRef.current && (!historyReady || storageError))
    )
      return;
    // Starting a project chat updates chatRef before React renders the new chat.
    // The previous chat's folder grant and search restrictions belong to it alone.
    const sameChat = chatRef.current.id === chat.id;
    const requestFileTools = sameChat ? fileToolAccess : undefined;
    const linkedFiles = chatRef.current.localFiles || (sameChat && fileTools.folder?.read);
    const searchBlocked =
      searchRetry && linkedFiles ? linkedFilesWithoutSearch : sameChat && fileToolBlock;
    if (searchBlocked) {
      setContextError({ message: searchBlocked, kind: 'other' });
      return;
    }
    if (
      cloud &&
      !compacted &&
      !(await ensureCloudConsent(!!chatRef.current.localFiles || !!requestFileTools))
    )
      return;
    if (requestRef.current || (compacted && compacted.chat.id !== chatRef.current.id)) return;
    const project = projectFor(chatRef.current);
    if (chatRef.current.projectId && (!projects.ready || projects.error || !project)) {
      setContextError({
        message: 'Project data is unavailable. Retry loading projects before sending.',
        kind: 'other',
      });
      return;
    }
    if (project?.archived) {
      setContextError({ message: 'Restore this project to continue the chat.', kind: 'other' });
      return;
    }
    const requestSearchProvider = linkedFiles
      ? undefined
      : (searchRetry?.id ?? webSearch.activeProvider);
    const useWebSearch = requestSearchProvider !== undefined;
    const submittedAt = performance.now();
    const requestId = crypto.randomUUID();
    requestRef.current = requestId;
    setGenerating(true);
    setGenerationPhase('waiting');
    messageScroll.followLatest();
    if (!replacement && !compacted) setInput('');
    let submittedInputRevision = inputRevision.current;
    function restoreSubmittedInput() {
      // A late rejection must not replace a draft edited while this request was pending.
      if (
        !replacement &&
        (!compacted || submittedInputRevision !== draftRevision) &&
        inputRevision.current === submittedInputRevision
      ) {
        setInput(text);
        return true;
      }
      return false;
    }
    const user: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      reasoning: '',
      status: 'complete',
    };
    const assistant: Message = {
      id: requestFileTools ? requestId : crypto.randomUUID(),
      role: 'assistant',
      ...(cloud
        ? {
            cloud: { providerId: cloud.selection.providerId, name: cloud.providerName },
            model: cloud.model.id,
          }
        : { serverRunId: server.runId, ...(server.model ? { model: server.model } : {}) }),
      content: '',
      reasoning: '',
      status: 'streaming',
    };
    const previous = chatRef.current;
    const original = compacted?.chat ?? previous;
    const previousRejection = rejectedDraft.current;
    const rejectedUserId =
      previousRejection?.chatId === original.id ? previousRejection.userId : undefined;
    let current: Conversation = {
      ...original,
      updatedAt: Date.now(),
      model: cloud?.model.id ?? server.model,
      summary: replacement
        ? summaryAfterChange(original, replacement.at(-1)!.id)
        : original.summary,
      title:
        original.messages.length || original.titleCustomized ? original.title : text.slice(0, 80),
      messages: [
        ...(replacement ?? [...historyForDraft(original.messages, rejectedUserId), user]),
        // Incoming deltas must not mutate a snapshot React is still rendering.
        { ...assistant },
      ],
    };
    const options = resolveChatOptions(current.options, settings, !!cloud);
    const replyTarget = contextSize
      ? replyTargetTokens(
          contextSize,
          cloud?.outputLimitSupported === false ? undefined : settings?.max_tokens,
          !!cloud,
        )
      : 0;
    const replyReserve = compacted ? minimumCompactionReply(replyTarget) : Math.min(1, replyTarget);
    // Keep automatic continuation conservative. An ordinary send lets the server decide
    // whether its model-specific image encoding actually leaves room for a reply.
    const imageAllowance =
      compacted && visionSupported ? estimateImageTokens(current.attachments) : 0;
    const inputLimit = contextSize ? contextSize - replyReserve - imageAllowance : null;
    let history = current.messages.slice(0, -1);
    const mode = historyMode(current);
    const limited = mode !== 'full';
    const hasDocuments = current.attachments?.some((file) => !file.image);
    const decision =
      (project || hasDocuments) && contextSize
        ? await measureFiles(current, project, contextSize)
        : null;
    let fittedCount;
    if (limited) {
      const search = decision?.context.search;
      const question = history.at(-1)!;
      const window = historyWindow(history.slice(0, -1), mode);
      const budget = contextSize
        ? contextSize -
          replyTarget -
          (visionSupported ? estimateImageTokens(current.attachments) : 0)
        : null;
      const fitted = await fitHistory(
        window,
        budget,
        async (candidate) => {
          const prompt = assembleProjectRequest(
            current,
            [...candidate, question],
            settings,
            project,
            search ? [] : undefined,
            search ? [] : undefined,
            reasoningProviderId,
          );
          return cloud
            ? { tokens: approximatePromptTokens(prompt), source: 'approximate' as const }
            : estimatePromptTokens(prompt);
        },
        () => cancelledRef.current === requestId,
      );
      history = [...fitted.messages, question];
      fittedCount = fitted.estimate;
    }
    let retrieved: FileRetrieval | undefined;
    const query = replacement
      ? ([...history].reverse().find((message) => message.role === 'user')?.content ?? '')
      : text;
    if (decision && inputLimit !== null) {
      setFileDecision(decision);
      const capacity = decision.context;
      if (project && capacity.level === 'over' && !capacity.search) {
        restoreSubmittedInput();
        setContextError({
          message: `The prompts and files for this chat need ${capacity.shortfall.toLocaleString('en-US')} more tokens than are available.`,
          kind: 'space',
        });
        requestRef.current = null;
        setGenerating(false);
        return;
      }
      if (capacity.search) {
        try {
          setSearchActivity(
            useWebSearch ? 'Searching documents and the web…' : 'Searching documents…',
          );
          retrieved = await retrieveFiles({
            current,
            history,
            settings,
            project,
            query,
            available: capacity.available!,
            fileAllowance: capacity.fileAllowance!,
            inputLimit,
            temporary: !!temporaryRef.current,
            reasoningProviderId,
          });
          assistant.projectSources = retrieved.projectSources;
          assistant.attachmentSources = retrieved.attachmentSources;
          setFileSearchResult({ id: assistant.id, status: retrieved.status });
          current.messages[current.messages.length - 1] = { ...assistant };
        } catch (error) {
          restoreSubmittedInput();
          setContextError({
            message: `Couldn’t search ${project ? (hasDocuments ? 'project files or attachments' : 'project files') : 'attachments'}. ${errorDetail(error).message}`,
            kind: 'other',
          });
          requestRef.current = null;
          setGenerating(false);
          return;
        } finally {
          setSearchActivity('');
        }
      }
    }
    const messages =
      retrieved?.messages ??
      assembleProjectRequest(
        current,
        history,
        settings,
        project,
        undefined,
        undefined,
        reasoningProviderId,
      );
    const estimate =
      !retrieved && fittedCount
        ? fittedCount
        : cloud && (compacted || limited)
          ? { tokens: approximatePromptTokens(messages), source: 'approximate' }
          : await estimatePromptTokens(messages);
    if (
      compacted &&
      (cancelledRef.current === requestId || inputRevision.current !== draftRevision)
    ) {
      requestRef.current = null;
      setGenerating(false);
      setFileNotice(
        cancelledRef.current === requestId
          ? summaryCanceled
          : 'Your draft changed. Review it before sending.',
      );
      return;
    }
    if (contextSize && inputLimit !== null && estimate.tokens > inputLimit) {
      const estimateLabel = imageAllowance || estimate.source === 'approximate' ? 'about ' : '';
      const shortfall = estimateLabel + (estimate.tokens - inputLimit).toLocaleString('en-US');
      restoreSubmittedInput();
      setContextError({
        message: compacted
          ? `Free ${shortfall} more tokens to make room for a reply.`
          : estimate.tokens > contextSize
            ? `The prompt and attachments exceed the ${contextSize.toLocaleString('en-US')}-token context. Free ${shortfall} tokens to send.`
            : 'The prompt fills the entire context window. Free space for a reply.',
        kind: compacted || triedCompacting ? 'space-after-compaction' : 'space',
      });
      requestRef.current = null;
      setGenerating(false);
      return;
    }
    const replyRoom = contextSize ? contextSize - estimate.tokens - imageAllowance : null;
    // Let llama.cpp use the actual remaining context even when our estimate is conservative.
    const shorterReply =
      cloud &&
      (compacted || limited) &&
      cloud.outputLimitSupported !== false &&
      replyRoom !== null &&
      replyRoom < replyTarget
        ? replyRoom
        : undefined;
    if (compacted) {
      setInput('');
      submittedInputRevision = inputRevision.current;
    }
    if (sameChat) fileTools.beginTurn();
    setContextError(null);
    rejectedDraft.current = null;
    const proposedSummary = compacted ? current.summary : undefined;
    // Keep the saved summary in the initial and partial snapshots until the backend responds.
    if (proposedSummary) current = { ...current, summary: previous.summary };
    if (!replacement && !compacted) updateChat(current);
    const onDelta = new Channel<Delta>();
    const summaryRemoved = !!chatRef.current.summary && !current.summary;
    let generationStarted = false;
    let lastSave = Date.now();
    let phase: 'waiting' | 'reasoning' | 'generating' = 'waiting';
    function snapshotResponse() {
      current = {
        ...current,
        messages: [...current.messages.slice(0, -1), { ...assistant }],
        updatedAt: Date.now(),
      };
    }
    function publishResponse() {
      streamFrame.current = null;
      if (!mounted.current || requestRef.current !== requestId) return;
      snapshotResponse();
      setGenerationPhase(phase);
      updateChat(current);
    }
    onDelta.onmessage = (delta) => {
      if (requestRef.current !== requestId) return;
      assistant.content = delta.replaceContent ? delta.content : assistant.content + delta.content;
      assistant.reasoning += delta.reasoning;
      if (delta.sources) assistant.sources = delta.sources;
      if (delta.webSearch) assistant.webSearch = delta.webSearch;
      if (delta.fileTools) current = { ...current, localFiles: true };
      fileTools.reportTurn(assistant.id, delta);
      if (delta.localFileProviders)
        current = { ...current, localFiles: true, localFileProviders: delta.localFileProviders };
      if (delta.metrics)
        assistant.metrics = {
          ...assistant.metrics,
          ...delta.metrics,
          ...(cloud ? {} : { runId: server.runId }),
        };
      if (
        !cloud &&
        (delta.content || delta.reasoning) &&
        assistant.metrics?.firstTokenMs === undefined
      ) {
        assistant.metrics = { ...assistant.metrics, firstTokenMs: performance.now() - submittedAt };
      }
      if (delta.content) phase = 'generating';
      else if (delta.reasoning) phase = 'reasoning';
      if (streamFrame.current === null && mounted.current)
        streamFrame.current = requestAnimationFrame(publishResponse);
      if (Date.now() - lastSave > 2000) {
        lastSave = Date.now();
        // Persistence must keep receiving partial text even when hidden windows
        // suspend animation callbacks. Visual updates can wait for the next frame.
        snapshotResponse();
        void save(current).catch(() => {});
      }
    };
    try {
      // Persist the user's message before asking the server to generate.
      await save(current);
      updateChat(current);
      setEditor(null);
      generationStarted = true;
      if (replacement && summaryRemoved)
        setFileNotice('Summary removed because earlier messages changed.');
      const response: Response =
        cancelledRef.current === requestId
          ? { status: 'stopped', content: '', reasoning: '', error: null }
          : await invoke<Response>('generate', {
              request: {
                requestId,
                cloud: cloud?.selection,
                imageIds: visionSupported
                  ? (current.attachments ?? [])
                      .filter((attachment) => attachment.image)
                      .map((attachment) => attachment.id)
                  : [],
                webSearch: useWebSearch,
                webSearchQuery: query,
                webSearchProvider: requestSearchProvider,
                fileTools: requestFileTools,
                conversationId: temporaryRef.current ? undefined : current.id,
                temporaryId: temporaryRef.current ?? undefined,
                messages,
                maxOutputTokens: shorterReply,
                options: requestReasoning(options, serverDetails, !!cloud),
              },
              onDelta,
            });
      assistant.sources = response.sources ?? assistant.sources;
      assistant.webSearch = response.webSearch ?? assistant.webSearch;
      if (response.fileTools) current = { ...current, localFiles: true };
      fileTools.reportTurn(assistant.id, response);
      if (response.localFileProviders)
        current = { ...current, localFiles: true, localFileProviders: response.localFileProviders };
      assistant.status = response.status;
      assistant.content = response.content;
      assistant.reasoning = response.reasoning;
      if (response.metrics)
        assistant.metrics = {
          ...assistant.metrics,
          ...response.metrics,
          ...(cloud ? {} : { runId: server.runId }),
        };
      if (response.error) assistant.error = response.error;
    } catch (e) {
      assistant.status = 'error';
      if (generationStarted) assistant.error = errorDetail(e).message;
      if (compacted && !generationStarted) {
        rejectedDraft.current = previousRejection;
        restoreSubmittedInput();
      }
    } finally {
      // Ignore any queued IPC deltas once the final snapshot has arrived.
      onDelta.onmessage = () => {};
      if (streamFrame.current !== null) cancelAnimationFrame(streamFrame.current);
      streamFrame.current = null;
      snapshotResponse();
      const hasPartial = !!(assistant.content || assistant.reasoning);
      const contextRejected = !!assistant.error && isContextRejection(assistant.error);
      if (contextRejected && !replacement) {
        const restored = restoreSubmittedInput();
        if (compacted) {
          if (!hasPartial) {
            current = previous;
            rejectedDraft.current = previousRejection;
          }
          if (restored)
            setContextError({
              message:
                'The model ran out of context. Shorten your draft or review included files to make room for a reply.',
              kind: 'space-after-compaction',
            });
        } else if (!hasPartial) {
          rejectedDraft.current = { chatId: current.id, userId: user.id };
        }
      }
      if ((!replacement && !compacted) || generationStarted) {
        updateChat(current);
        if (
          compacted &&
          proposedSummary &&
          !contextRejected &&
          (hasPartial || assistant.status === 'complete' || assistant.status === 'length')
        ) {
          const accepted = { ...current, summary: proposedSummary };
          try {
            await save(accepted);
            updateChat(accepted);
            compacted.recordCompaction(accepted, compacted.report);
          } catch (error) {
            // The reply can still be saved independently of the proposed summary.
            await save(current).catch(() => {});
            setSummaryError({
              message: 'Couldn’t save the updated summary. The previous context stays in use.',
              details: errorDetail(error).message,
            });
          }
        } else {
          await save(current).catch(() => {});
        }
      }
      if (requestFileTools) {
        void fileTools.refreshChanges();
        void fileTools.refreshAgents();
      }
      requestRef.current = null;
      setGenerating(false);
    }
  }

  function compactReason(value = chatRef.current): string | undefined {
    if (historyMode(value) !== 'full') return 'Choose Full history in Context to use summaries.';
    if (editor) return 'Finish or cancel the current edit to summarize earlier messages.';
    const active = chatRef.current;
    if (value.id !== active.id) return 'Open this chat to summarize earlier messages.';
    if (summarizing) return 'Available after the summary is ready.';
    if (generating) return 'Available after the current reply.';
    if (requestRef.current || mutation.current || editingBusy || importBusy)
      return 'Available when the current operation ends.';
    if (!cloud && server.phase !== 'ready')
      return server.phase === 'loading'
        ? 'Available when the model is ready.'
        : 'Start the local server or choose a cloud model.';
    if (cloud?.outputLimitSupported === false)
      return 'Choose a model that supports a response token limit to summarize earlier messages.';
    if (active.messages.length < 4)
      return 'A chat needs at least four messages to create a summary.';
    if (!contextSize && active.messages.length <= 4 && !active.summary)
      return 'The most recent four messages stay in context. Send another message to summarize earlier ones.';
    if (temporaryRef.current && temporaryRef.current !== value.id)
      return 'Leave the temporary chat to summarize another chat.';
    if (!temporaryRef.current && (!historyReady || storageError))
      return 'Resolve the chat storage error to create a summary.';
    if (active.projectId) {
      const project = projectFor(active);
      if (!project || !projects.ready || projects.error)
        return 'Reload the project to create a summary.';
      if (project.archived) return 'Restore the project to summarize this chat.';
    }
    if (active.summary) {
      const plan =
        active === chat && manualSummaryPlan
          ? manualSummaryPlan
          : compactionPlan(active, contextSize, 'manual');
      if (!plan.hasNewText) return 'No older messages to summarize yet.';
    }
  }

  async function generateCompactionSummary(
    original: Conversation,
    plan: ReturnType<typeof compactionPlan>,
    initialLimit: number,
    maximumLimit: number,
  ): Promise<{ text: string } | { message: string } | { stopped: true } | { needsRoom: true }> {
    let remaining = plan.source;
    let summary = '';
    let outputLimit = initialLimit;
    let chunkLimit = plan.inputLimit;
    let retriesLeft = 2;
    while (remaining) {
      if (cancelledRef.current === requestRef.current) return { stopped: true } as const;
      const requestId = crypto.randomUUID();
      requestRef.current = requestId;
      const inputLimit = contextSize
        ? Math.min(plan.inputLimit, contextSize - outputLimit - 1)
        : plan.inputLimit;
      const instructionsLimit = Number.isFinite(maximumLimit) ? outputLimit : undefined;
      const prompt = (chunk: string) =>
        summaryRequest(summary, chunk, systemRoleSupported === true, instructionsLimit);
      let budget = Math.min(chunkLimit, inputLimit - approximatePromptTokens(prompt('')) - 32);
      let piece = summaryChunk(remaining, budget);
      let messages = prompt(piece.chunk);
      while ((await estimatePromptTokens(messages)).tokens > inputLimit) {
        if (cancelledRef.current === requestId) return { stopped: true } as const;
        budget = Math.floor(budget / 2);
        piece = summaryChunk(remaining, budget);
        messages = prompt(piece.chunk);
      }
      if (cancelledRef.current === requestId) return { stopped: true } as const;
      const response = await invoke<Response>('generate', {
        request: {
          requestId,
          messages,
          cloud: cloud?.selection,
          maxOutputTokens: outputLimit,
          conversationId: temporaryRef.current ? undefined : original.id,
          temporaryId: temporaryRef.current ?? undefined,
          webSearch: false,
          imageIds: [],
          options:
            !cloud && serverDetails?.reasoningToggleSupported === true ? { reasoning: 'off' } : {},
        },
        onDelta: new Channel<Delta>(),
      });
      if (response.localFileProviders) {
        original.localFileProviders = response.localFileProviders;
        const current = chatRef.current;
        if (current.id === original.id) {
          updateChat({
            ...current,
            localFiles: true,
            localFileProviders: response.localFileProviders,
          });
        }
      }
      if (response.status === 'stopped' || cancelledRef.current === requestId)
        return { stopped: true } as const;
      const reachedLimit = response.status === 'length';
      const contextRejected = !!response.error && isContextRejection(response.error);
      if (!cloud && (reachedLimit || contextRejected) && retriesLeft > 0) {
        const smallerChunk = Math.floor(approximateTokens(piece.chunk) / 2);
        const largerOutput =
          reachedLimit && contextSize
            ? Math.max(
                outputLimit,
                Math.min(maximumLimit, 4096, Math.floor(contextSize / 2), outputLimit * 2),
              )
            : outputLimit;
        if (smallerChunk > 0 || largerOutput > outputLimit) {
          // Advance only after a complete summary so the rest of a rejected block is retried.
          if (smallerChunk > 0) chunkLimit = smallerChunk;
          outputLimit = largerOutput;
          retriesLeft--;
          continue;
        }
      }
      if (response.error) throw new Error(response.error);
      if (reachedLimit) {
        if (outputLimit >= maximumLimit) return { needsRoom: true };
        return {
          message:
            'The model reached its generation limit before finishing the summary. Try another model.',
        };
      }
      if (response.status !== 'complete' || !response.content.trim()) {
        return {
          message:
            response.status === 'complete'
              ? 'The model returned an empty summary. Try another model.'
              : 'The summary response was interrupted. Try again.',
        };
      }
      const error = summaryTextError(response.content);
      if (error) throw new Error(error);
      summary = response.content;
      remaining = piece.rest;
    }
    return { text: summary };
  }

  async function performCompaction(
    target: Conversation,
    { compareCompaction, recordCompaction, measureDraftCompaction }: CompactionContext,
    continuation?: CompactionContinuation,
  ) {
    if (compactReason(target)) return;
    const draft = input;
    const revision = inputRevision.current;
    const mayUseFolder = !!continuation && !!fileToolAccess;
    if (cloud && !(await ensureCloudConsent(!!target.localFiles || mayUseFolder))) return;
    if (compactReason(target) || (continuation && revision !== inputRevision.current)) return;
    const original = structuredClone(chatRef.current);
    const automatic = continuation === 'automatic';
    requestRef.current = crypto.randomUUID();
    setSummaryError(null);
    setGenerating(true);
    setGenerationPhase('waiting');
    let compacted: CompactedDraft | undefined;
    let committing = false;
    let useOriginal = false;
    let triedCompacting = false;
    function reportCompactionStopped() {
      setFileNotice(summaryCanceled);
    }
    function reportDraftNeedsRoom() {
      setContextError({
        message: 'Shorten your message or review included files to make room for a reply.',
        kind: 'space-after-compaction',
      });
    }
    function draftChanged() {
      if (!continuation || revision === inputRevision.current) return false;
      setFileNotice('Your draft changed. Review it before sending.');
      return true;
    }
    try {
      const draftPlan = continuation
        ? await measureDraftCompaction(
            automatic,
            () => cancelledRef.current === requestRef.current || revision !== inputRevision.current,
          )
        : null;
      if (requestRef.current && cancelledRef.current === requestRef.current)
        return reportCompactionStopped();
      if (draftChanged()) return;
      if (continuation && !draftPlan) {
        if (!automatic) {
          reportDraftNeedsRoom();
          return;
        }
        useOriginal = true;
      } else {
        const plan = compactionPlan(original, contextSize, draftPlan?.keepFrom ?? 'manual');
        if (!plan.hasNewText || !plan.throughMessageId) {
          setSummaryError({
            message: 'There are no earlier messages to summarize while keeping the recent chat.',
          });
          return;
        }
        setSummarizing(true);
        await flushSaves();
        const result = await generateCompactionSummary(
          original,
          plan,
          draftPlan?.initial ?? plan.outputLimit,
          draftPlan?.maximum ?? Infinity,
        );
        if ('stopped' in result || cancelledRef.current === requestRef.current)
          return reportCompactionStopped();
        if (draftChanged()) return;
        if ('needsRoom' in result) return reportDraftNeedsRoom();
        if ('message' in result) {
          setSummaryError({ message: result.message });
          useOriginal = automatic;
        } else {
          const next: Conversation = {
            ...original,
            updatedAt: Date.now(),
            summary: {
              throughMessageId: plan.throughMessageId,
              text: result.text,
              model: cloud?.model.id ?? server.model ?? original.model ?? 'Unknown model',
              createdAt: Date.now(),
            },
          };
          const comparison = await compareCompaction(original, next);
          if (cancelledRef.current === requestRef.current) return reportCompactionStopped();
          if (draftChanged()) return;
          if (comparison.after >= comparison.before) {
            recordCompaction(original, { result: comparison, applied: false });
            useOriginal = !!continuation;
            triedCompacting = true;
          } else {
            if (!continuation) {
              // For a submitted draft, send checks the complete request before saving.
              requestRef.current = null;
              setSummarizing(false);
              setGenerating(false);
              mutation.current = true;
              committing = true;
              setEditingBusy(true);
              await save(next);
              updateChat(next);
              setContextError(null);
            }
            compacted = {
              chat: next,
              recordCompaction,
              report: { result: comparison, applied: true },
            };
          }
        }
      }
    } catch (failure) {
      if (requestRef.current && cancelledRef.current === requestRef.current)
        return reportCompactionStopped();
      setSummaryError({
        message: 'Check the technical details and try again.',
        details: errorDetail(failure).message,
      });
      useOriginal = automatic;
    } finally {
      requestRef.current = null;
      setSummarizing(false);
      setGenerating(false);
      if (committing) {
        mutation.current = false;
        setEditingBusy(false);
      }
    }
    if (!continuation) {
      if (compacted) recordCompaction(compacted.chat, compacted.report);
      return;
    }
    if (draftChanged()) return;
    if (compacted) await send(undefined, draft, { compacted });
    else if (useOriginal) await send(undefined, draft, { triedCompacting });
  }
  function compact(
    target: Conversation,
    context: CompactionContext,
    continuation?: CompactionContinuation,
  ) {
    const pending = performCompaction(target, context, continuation);
    sendPromise.current = pending;
    return pending;
  }
  async function changeSummary(text: string | null) {
    if (requestRef.current || mutation.current || editingBusy) return;
    const original = chatRef.current;
    if (!original.summary || projectFor(original)?.archived) return;
    if (text !== null) {
      const error = summaryTextError(text);
      if (error) throw new Error(error);
    }
    const next = {
      ...original,
      updatedAt: Date.now(),
      summary: text === null ? undefined : { ...original.summary, text },
    };
    mutation.current = true;
    setEditingBusy(true);
    try {
      await save(next);
      updateChat(next);
      setFileNotice(
        text === null ? 'Summary removed. Original messages are used again.' : 'Summary updated.',
      );
    } finally {
      mutation.current = false;
      setEditingBusy(false);
    }
  }

  async function updateChatMetadata(
    value: Conversation,
    patch: Partial<Pick<Conversation, 'title' | 'tags' | 'starred'>>,
  ) {
    if (
      patch.title !== undefined &&
      (!patch.title.trim() || Array.from(patch.title.trim()).length > 80)
    ) {
      throw new Error('Chat titles must contain between 1 and 80 characters.');
    }
    if (
      storageError &&
      chatRef.current.id !== value.id &&
      (chatRef.current.messages.length || chatRef.current.attachments?.length)
    ) {
      throw new Error('Save the current chat before changing another chat.');
    }
    await runConversationMutation(async () => {
      const current =
        chatRef.current.id === value.id
          ? chatRef.current
          : conversations.find((chat) => chat.id === value.id);
      if (!current) throw new Error('This chat no longer exists.');
      const updated = {
        ...current,
        ...patch,
        ...(patch.title !== undefined ? { titleCustomized: true } : {}),
      };
      await save(updated);
      acceptStoredConversation(updated);
    }, false).catch((failure) => {
      setStorageError(errorDetail(failure).message);
      throw failure;
    });
  }

  function acceptStoredConversation(value: Conversation) {
    if (chatRef.current.id === value.id) updateChat(value);
    updateConversations(value);
  }

  async function runConversationMutation(operation: () => Promise<void>, persistCurrent = true) {
    if (requestRef.current || mutation.current)
      throw new Error('Wait for the current chat operation to finish.');
    mutation.current = true;
    setEditingBusy(true);
    try {
      if (persistCurrent) await saveQueue.current;
      else await saveQueue.current.catch(() => {});
      if (persistCurrent) await save(chatRef.current);
      const pending = operation();
      saveQueue.current = pending;
      await pending;
    } finally {
      mutation.current = false;
      setEditingBusy(false);
    }
  }

  async function branchChat(messageId: string) {
    const id = chatRef.current.id;
    if (!historyReady || storageError || temporaryRef.current) return;
    setBranchError(null);
    try {
      await runConversationMutation(async () => {
        try {
          const branch = await invoke<Conversation>('history_branch', { id, messageId });
          messageScroll.pause();
          updateConversations(branch);
          updateChat(branch);
          setEditor(null);
        } catch (e) {
          setBranchError({ chatId: id, messageId, detail: errorDetail(e).message });
        }
      }, false);
    } catch (e) {
      setBranchError({ chatId: id, messageId, detail: errorDetail(e).message });
    }
  }

  async function importChat(review: (values: Conversation[]) => void) {
    if (mutation.current || importBusy) return;
    let path: string | null = null;
    mutation.current = true;
    setImportBusy(true);
    try {
      const paths = await chooseConversationImport();
      if (!paths?.length) return;
      path = paths.length === 1 ? paths[0] : paths.length + ' files';
      setImportError(null);
      const imported = await invoke<ImportedConversation[]>('read_conversation_imports', { paths });
      const latest = conversations.reduce(
        (latest, item) => Math.max(latest, item.updatedAt + 1),
        Date.now(),
      );
      if (imported.length > 1) {
        review(
          imported.map((chat, index) => materializeImport(chat, latest + imported.length - index)),
        );
        return;
      }
      // Validate before disturbing an active response or writing any conversation.
      await cancel();
      await sendPromise.current;
      await saveQueue.current;
      const value = materializeImport(imported[0], latest);
      await save(value, true);
      setEditor(null);
      updateChat(value);
      setInput('');
      messageScroll.followLatest();
      return value;
    } catch (error) {
      setImportError({
        fileName: path ? fileName(path) : 'File selection',
        details: errorDetail(error).message,
      });
    } finally {
      mutation.current = false;
      setImportBusy(false);
    }
  }

  async function exportChat(value: Conversation, kind: ConversationExportKind) {
    setFileError('');
    try {
      if (temporaryRef.current === value.id) throw new Error('Save this chat before exporting it.');
      const snapshot = value.id === chatRef.current.id ? chatRef.current : value;
      const contents =
        kind === 'markdown'
          ? serializeConversationMarkdown(snapshot)
          : serializeConversation(
              snapshot,
              kind === 'json-with-reasoning',
              new Date().toISOString(),
              settings,
              projectFor(snapshot),
            );
      if (
        await saveConversationExport(snapshot.title, kind === 'markdown' ? 'md' : 'json', contents)
      )
        setFileNotice('Chat exported.');
    } catch (error) {
      setFileError(errorDetail(error).message);
    }
  }

  function beginEdit(message: Message) {
    if (requestRef.current || mutation.current || projectFor(chatRef.current)?.archived) return;
    setEditor({ messageId: message.id, text: message.content });
  }

  async function regenerate(messageId: string, text?: string, searchRetry?: WebSearchRetry) {
    const original = chatRef.current;
    const value =
      text === undefined ? original : replaceMessage(original, messageId, text, Date.now());
    const pending = send(regenerationHistory(value, messageId), undefined, { searchRetry });
    sendPromise.current = pending;
    await pending;
  }

  async function saveEdit() {
    if (!editor || mutation.current || requestRef.current) return;
    if (projectFor(chatRef.current)?.archived) return;
    if (editor.messageId === 'summary') {
      await changeSummary(editor.text);
      setEditor(null);
      return;
    }
    const original = chatRef.current;
    const message = original.messages.find((value) => value.id === editor.messageId);
    if (!message) return;
    if (message.role === 'user') {
      await regenerate(message.id, editor.text);
      return;
    }
    mutation.current = true;
    setEditingBusy(true);
    try {
      const value = replaceMessage(original, message.id, editor.text, Date.now());
      await save(value);
      if (original.summary && !value.summary)
        setFileNotice('Summary removed because earlier messages changed.');
      updateChat(value);
      setEditor(null);
    } finally {
      mutation.current = false;
      setEditingBusy(false);
    }
  }

  function setChatOptions(patch: Partial<ChatOptions>) {
    if (requestRef.current || mutation.current || projectFor(chatRef.current)?.archived) return;
    const value = {
      ...chatRef.current,
      options: { ...inheritedChatOptions, ...chatRef.current.options, ...patch },
      ...(Object.hasOwn(patch, 'systemPrompt')
        ? { ownSystemPrompt: patch.systemPrompt ?? null }
        : {}),
      updatedAt: Date.now(),
    };
    updateChat(value);
    if (value.messages.length || value.attachments?.length) void save(value).catch(() => {});
  }

  function openConversation(value: Conversation) {
    if (requestRef.current || mutation.current) return;
    setEditor(null);
    updateChat(structuredClone(value));
    setInput('');
    messageScroll.followLatest();
  }

  function enterTemporary(value: Conversation) {
    temporaryRef.current = value.id;
    setTemporaryId(value.id);
    openConversation(value);
  }

  async function finishTemporary(store: boolean, restart = true) {
    const id = temporaryRef.current;
    if (!id) return;
    await cancel();
    await sendPromise.current;
    await saveQueue.current;
    const snapshot = structuredClone(chatRef.current);
    const warning = await invoke<string | null>('temporary_finish', {
      id,
      conversation: store ? snapshot : null,
      restart,
    });
    temporaryRef.current = null;
    setTemporaryId(null);
    if (store) {
      updateConversations(snapshot);
      if (warning) setFileNotice(`Chat saved. ${warning}`);
    } else {
      updateChat(newConversation(settings?.chat_history));
      setInput('');
      setEditor(null);
    }
    if (warning && !store) setFileNotice(warning);
  }

  return {
    summarizing,
    summaryError,
    setSummaryError,
    compact,
    compactReason,
    changeSummary,
    editingSummary: editor?.messageId === 'summary',
    beginSummaryEdit: () => {
      if (
        requestRef.current ||
        mutation.current ||
        !chatRef.current.summary ||
        projectFor(chatRef.current)?.archived
      )
        return;
      // Native message identifiers are UUIDs, so this editor key cannot collide.
      setEditor({ messageId: 'summary', text: chatRef.current.summary.text });
    },
    resourceContext,
    filePlan,
    searchActivity,
    fileSearchResult,
    reasoningProviderId,
    webSearchOn,
    fileTools,
    fileToolUnavailable,
    bashAvailable,
    fileToolContextWarning,
    fileToolBlock,
    temporaryId,
    temporaryRef,
    enterTemporary,
    finishTemporary,
    chatOptionsDisabled: generating || editingBusy || importBusy,
    flushSaves,
    runConversationMutation,
    acceptStoredConversation,
    updateChatMetadata,
    contextError,
    rejectedUserId:
      rejectedDraft.current?.chatId === chat.id ? rejectedDraft.current.userId : undefined,
    branchChat,
    branchError,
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
  };
}

export type ConversationController = ReturnType<typeof useConversation>;
