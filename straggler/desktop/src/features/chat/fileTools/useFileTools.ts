import { useEffect, useRef, useState } from 'react';
import { errorDetail } from '../../../domain/errors';
import type {
  FileChangeLog,
  FileToolAccess,
  FileToolActivity,
  FileUndoChoice,
  FileUndoError,
} from '../../../domain/fileTools';
import type { Conversation } from '../../../domain/types';
import { fileToolService } from '../../../services/desktop';

interface LinkedFolder {
  name: string;
  grantId?: string;
  read: boolean;
  write: boolean;
  execute: boolean;
  activity?: { messageId: string; value: FileToolActivity };
  notice?: string;
}

export default function useFileTools(
  chat: Conversation,
  saved: boolean,
  onLinkedDraft: (draft: Conversation) => void,
  turnOffWebSearch: () => void,
) {
  const chatId = chat.id;
  const [chats, setChats] = useState<Record<string, LinkedFolder>>({});
  const [feedback, setFeedback] = useState<{ chatId: string; text: string }>();
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [checkedChat, setCheckedChat] = useState<string>();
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
      .remembered(chatId)
      .then(
        (name) => {
          if (active && name) {
            setChats((previous) => {
              if (previous[chatId]) return previous;
              return { ...previous, [chatId]: { name, read: false, write: false, execute: false } };
            });
          }
        },
        (error) => {
          if (active) setFeedback({ chatId, text: errorDetail(error).message });
        },
      )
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

  async function refreshChanges() {
    try {
      const log = await fileToolService.changes(chatId, grantId);
      setHistory((previous) => ({ ...previous, [chatId]: log }));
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

  return {
    folder,
    changes: history[chatId],
    undoResult: undoResult?.chatId === chatId ? undoResult : undefined,
    refreshChanges,
    busy: busy || (saved && !hasFolder && checkedChat !== chatId),
    error: feedback?.chatId === chatId ? feedback.text : undefined,
    getRequest(): FileToolAccess | undefined {
      if (folder?.read && folder.grantId)
        return {
          grantId: folder.grantId,
          write: folder.write,
          ...(folder.write && { edit: { edit: 'ask', move: 'ask', delete: 'ask' } }),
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
          [chatId]: { ...connection, read: true, write: false, execute: false },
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
    setRead: (read: boolean) => {
      if (read && folder && !folder.grantId) {
        void perform(async () => {
          const connection = await fileToolService.resume(chatId);
          turnOffWebSearch();
          update((value) => ({ ...value, ...connection, read: true }));
        });
        return;
      }
      if (read) turnOffWebSearch();
      update((value) => ({
        ...value,
        read,
        write: read && value.write,
        execute: read && value.execute,
      }));
    },
    setWrite: (write: boolean) => update((value) => ({ ...value, write: value.read && write })),
    setExecute: (execute: boolean) =>
      update((value) => ({ ...value, execute: value.read && execute })),
    beginTurn: () =>
      update((value) => ({
        ...value,
        write: false,
        execute: false,
        activity: undefined,
        notice: undefined,
      })),
    report: (messageId: string, value: FileToolActivity) =>
      update((current) => ({ ...current, activity: { messageId, value } })),
    review: (id: string, apply: boolean) =>
      perform(async () => {
        const activity = folder?.activity;
        if (!folder?.grantId || !activity) return;
        try {
          await fileToolService.review(chatId, folder.grantId, id, apply);
        } finally {
          // A native review consumes its proposal, including when a conflict is detected.
          update((current) => ({
            ...current,
            activity: {
              messageId: activity.messageId,
              value: {
                ...activity.value,
                proposals: activity.value.proposals.filter((item) => item.id !== id),
              },
            },
            notice: undefined,
          }));
        }
        update((current) => ({
          ...current,
          notice:
            apply &&
            activity.value.proposals.find((proposal) => proposal.id === id)?.kind === 'delete'
              ? 'Moved to Trash.'
              : apply
                ? 'File saved.'
                : 'File change discarded.',
        }));
        if (apply) await refreshChanges();
      }),
    reviewAll: () =>
      perform(async () => {
        const activity = folder?.activity;
        if (!grantId || !activity) return;
        const result = await fileToolService.reviewAll(chatId, grantId);
        update((current) => ({
          ...current,
          activity: {
            ...activity,
            value: {
              ...activity.value,
              proposals: activity.value.proposals.filter(
                (item) => !result.removed.includes(item.id),
              ),
            },
          },
          notice: result.error ?? 'File changes applied.',
        }));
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
