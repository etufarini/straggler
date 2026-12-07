import { useEffect, useRef, useState } from 'react';
import { errorDetail } from '../../../domain/errors';
import { reconcileFileOperations } from '../../../domain/fileTools';
import type {
  AgentsPreview,
  EditPolicy,
  FileChangeLog,
  FileOperation,
  FileSettings,
  FileToolAccess,
  FileToolActivity,
  FileUndoChoice,
  FileUndoError,
} from '../../../domain/fileTools';
import type { Conversation } from '../../../domain/types';
import { fileToolService } from '../../../services/desktop';

interface LinkedFolder extends FileSettings {
  name: string;
  grantId?: string;
  automaticWarning?: boolean;
  activity?: { messageId: string; value: FileToolActivity };
  operations?: { messageId: string; entries: FileOperation[] };
  notice?: string;
}

export default function useFileTools(
  chat: Conversation,
  saved: boolean,
  onLinkedDraft: (draft: Conversation) => void,
  turnOffWebSearch: () => void,
) {
  const chatId = chat.id;
  const turnOffWebSearchRef = useRef(turnOffWebSearch);
  turnOffWebSearchRef.current = turnOffWebSearch;
  const [chats, setChats] = useState<Record<string, LinkedFolder>>({});
  const [feedback, setFeedback] = useState<{ chatId: string; text: string }>();
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [checkedChat, setCheckedChat] = useState<string>();
  const [agents, setAgentsState] = useState<Record<string, AgentsPreview | null>>({});
  const [history, setHistory] = useState<Record<string, FileChangeLog>>({});
  const [undoResult, setUndoResult] = useState<{
    chatId: string;
    messageId: string;
    errors: FileUndoError[];
  }>();
  const folder = chats[chatId];
  const hasFolder = !!folder;
  const grantId = folder?.grantId;

  useEffect(() => {
    if (!saved || hasFolder) return;
    let active = true;
    void fileToolService
      .preferences(chatId)
      .then(async (record) => {
        if (!active || !record) return;
        const linked: LinkedFolder = { name: record.name, ...record.settings };
        if (linked.read) {
          try {
            const connection = await fileToolService.resume(chatId);
            if (!active) return;
            linked.grantId = connection.grantId;
            turnOffWebSearchRef.current();
          } catch (error) {
            if (!active) return;
            linked.read = false;
            setFeedback({ chatId, text: errorDetail(error).message });
          }
        }
        setChats((previous) => (previous[chatId] ? previous : { ...previous, [chatId]: linked }));
      })
      .catch((error) => {
        if (active) setFeedback({ chatId, text: errorDetail(error).message });
      })
      .finally(() => {
        if (active) setCheckedChat(chatId);
      });
    return () => {
      active = false;
    };
  }, [chatId, hasFolder, saved]);

  useEffect(() => {
    if (!saved) return;
    let active = true;
    void fileToolService.changes(chatId, grantId).then(
      (log) => {
        if (active) setHistory((previous) => ({ ...previous, [chatId]: log }));
      },
      (error) => {
        if (active) setFeedback({ chatId, text: errorDetail(error).message });
      },
    );
    return () => {
      active = false;
    };
  }, [chatId, grantId, saved]);

  useEffect(() => {
    if (!grantId) return;
    let active = true;
    void fileToolService.agents(chatId, grantId).then(
      (preview) => {
        if (active) setAgentsState((previous) => ({ ...previous, [chatId]: preview }));
      },
      (error) => {
        if (active) setFeedback({ chatId, text: errorDetail(error).message });
      },
    );
    return () => {
      active = false;
    };
  }, [chatId, grantId]);

  async function refreshAgents(requestGrant = grantId) {
    if (!requestGrant) return;
    try {
      const preview = await fileToolService.agents(chatId, requestGrant);
      setAgentsState((previous) => ({ ...previous, [chatId]: preview }));
    } catch (error) {
      setFeedback({ chatId, text: errorDetail(error).message });
    }
  }

  async function refreshChanges() {
    try {
      const log = await fileToolService.changes(chatId, grantId);
      setHistory((previous) => ({ ...previous, [chatId]: log }));
      update((current) => {
        const { operations } = current;
        if (!operations) return current;
        return {
          ...current,
          operations: {
            ...operations,
            entries: reconcileFileOperations(operations.entries, log.changes, operations.messageId),
          },
        };
      });
    } catch (error) {
      setFeedback({ chatId, text: errorDetail(error).message });
    }
  }

  function update(change: (folder: LinkedFolder) => LinkedFolder) {
    setChats((previous) =>
      previous[chatId] ? { ...previous, [chatId]: change(previous[chatId]) } : previous,
    );
  }

  async function perform(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await action();
    } catch (error) {
      setFeedback({ chatId, text: errorDetail(error).message });
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function saveSettings(settings: FileSettings, requestGrant = grantId) {
    const saved = await fileToolService.setPreferences(chatId, requestGrant, settings);
    update((value) => ({
      ...value,
      ...saved.settings,
      automaticWarning: value.automaticWarning || saved.showAutomaticWarning,
    }));
  }

  function finishReview(
    messageId: string,
    outcomes: Map<string, FileOperation['status']>,
    notice?: string,
  ) {
    update((current) => {
      const { activity, operations } = current;
      if (activity?.messageId !== messageId) return current;
      return {
        ...current,
        activity: {
          ...activity,
          value: {
            ...activity.value,
            proposals: activity.value.proposals.filter((item) => !outcomes.has(item.id)),
          },
        },
        operations:
          operations?.messageId === messageId
            ? {
                ...operations,
                entries: operations.entries.map((entry) => {
                  const status = entry.changeId && outcomes.get(entry.changeId);
                  return status ? { ...entry, status } : entry;
                }),
              }
            : operations,
        notice,
      };
    });
  }

  return {
    folder,
    agents: grantId ? agents[chatId] : undefined,
    refreshAgents,
    changes: history[chatId],
    undoResult: undoResult?.chatId === chatId ? undoResult : undefined,
    refreshChanges,
    busy: busy || (saved && !hasFolder && checkedChat !== chatId),
    error: feedback?.chatId === chatId ? feedback.text : undefined,
    getRequest(): FileToolAccess | undefined {
      if (folder?.read && folder.grantId)
        return {
          grantId: folder.grantId,
          ...(folder.edit && { edit: folder.edit }),
          execute: folder.execute,
        };
    },
    connect: () =>
      perform(async () => {
        const connection = await fileToolService.connect(chatId, saved ? undefined : chat);
        if (!connection) return;
        turnOffWebSearch();
        setChats((previous) => ({
          ...previous,
          [chatId]: { ...connection, read: true, edit: null, execute: false },
        }));
        if (!saved) onLinkedDraft(chat);
      }),
    disconnect: () =>
      perform(async () => {
        if (!folder) return;
        await fileToolService.disconnect(chatId, folder.grantId);
        setChats((previous) => {
          const next = { ...previous };
          delete next[chatId];
          return next;
        });
      }),
    setRead: (read: boolean) =>
      perform(async () => {
        if (!folder) return;
        let granted = folder.grantId;
        if (read && !granted) {
          const connection = await fileToolService.resume(chatId);
          granted = connection.grantId;
          update((value) => ({ ...value, ...connection }));
        }
        await saveSettings({ read, edit: folder.edit, execute: folder.execute }, granted);
        if (read) turnOffWebSearch();
      }),
    setEdit: (edit: EditPolicy | null) =>
      perform(async () => {
        if (folder?.read) await saveSettings({ read: true, edit, execute: folder.execute });
      }),
    setExecute: (execute: boolean) =>
      perform(async () => {
        if (folder?.read) await saveSettings({ read: true, edit: folder.edit, execute });
      }),
    setAgents: (approved: string | null) =>
      perform(async () => {
        if (!grantId) return;
        try {
          await fileToolService.setAgents(chatId, grantId, approved);
        } finally {
          await refreshAgents(grantId);
        }
      }),
    beginTurn: () =>
      update((value) => ({
        ...value,
        activity: undefined,
        operations: undefined,
        notice: undefined,
      })),
    report: (messageId: string, value: FileToolActivity) =>
      update((current) => ({ ...current, activity: { messageId, value } })),
    reportOperation: (messageId: string, entry: FileOperation) =>
      update((current) => {
        const entries =
          current.operations?.messageId === messageId ? current.operations.entries : [];
        return {
          ...current,
          operations: {
            messageId,
            entries:
              entries.at(-1)?.id === entry.id
                ? [...entries.slice(0, -1), entry]
                : [...entries, entry],
          },
        };
      }),
    reportOperations: (messageId: string, entries: FileOperation[]) =>
      update((current) => ({ ...current, operations: { messageId, entries } })),
    review: (id: string, apply: boolean) =>
      perform(async () => {
        const activity = folder?.activity;
        if (!folder?.grantId || !activity) return;
        const isDelete =
          activity.value.proposals.find((proposal) => proposal.id === id)?.kind === 'delete';
        let status: FileOperation['status'] = 'failed';
        let notice: string | undefined;
        try {
          await fileToolService.review(chatId, folder.grantId, id, apply);
          status = apply ? 'applied' : 'discarded';
          notice = apply ? (isDelete ? 'Item removed.' : 'File saved.') : 'File change discarded.';
        } finally {
          // A native review consumes its proposal, including when a conflict is detected.
          finishReview(activity.messageId, new Map([[id, status]]), notice);
          if (apply) await refreshChanges();
        }
      }),
    reviewAll: () =>
      perform(async () => {
        const activity = folder?.activity;
        if (!grantId || !activity) return;
        const result = await fileToolService.reviewAll(chatId, grantId);
        const outcomes = new Map<string, FileOperation['status']>();
        for (const id of result.removed) {
          // A failed batch ends with the consumed proposal that failed.
          outcomes.set(id, result.error && id === result.removed.at(-1) ? 'failed' : 'applied');
        }
        finishReview(activity.messageId, outcomes, result.error ?? 'File changes applied.');
        await refreshChanges();
      }),
    undo: (messageId: string, choice: FileUndoChoice) =>
      perform(async () => {
        if (!grantId) return;
        try {
          const result = await fileToolService.undo(chatId, grantId, choice);
          setHistory((previous) => ({ ...previous, [chatId]: result.log }));
          setUndoResult({ chatId, messageId, errors: result.errors });
        } catch (error) {
          setUndoResult({
            chatId,
            messageId,
            errors: [{ path: '', message: errorDetail(error).message }],
          });
        }
      }),
  };
}
