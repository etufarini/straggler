import { useRef, useState } from 'react';
import { errorDetail } from '../../../domain/errors';
import type {
  FileToolAccess,
  FileToolActivity,
  FileToolConnection,
} from '../../../domain/fileTools';
import { fileToolService } from '../../../services/desktop';

interface LinkedFolder {
  connection: FileToolConnection;
  read: boolean;
  write: boolean;
  execute: boolean;
  activity?: { messageId: string; value: FileToolActivity };
  notice?: string;
}

export default function useFileTools(chatId: string, turnOffWebSearch: () => void) {
  const [chats, setChats] = useState<Record<string, LinkedFolder>>({});
  const [feedback, setFeedback] = useState<{ chatId: string; text: string }>();
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const folder = chats[chatId];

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
    busy,
    error: feedback?.chatId === chatId ? feedback.text : undefined,
    getRequest(): FileToolAccess | undefined {
      if (folder?.read)
        return {
          grantId: folder.connection.grantId,
          write: folder.write,
          execute: folder.execute,
        };
    },
    connect: () =>
      perform(async () => {
        const connection = await fileToolService.connect(chatId);
        if (!connection) return;
        turnOffWebSearch();
        setChats((previous) => ({
          ...previous,
          [chatId]: { connection, read: true, write: false, execute: false },
        }));
      }),
    disconnect: () =>
      perform(async () => {
        if (!folder) return;
        await fileToolService.disconnect(chatId, folder.connection.grantId);
        setChats((previous) => {
          const next = { ...previous };
          delete next[chatId];
          return next;
        });
      }),
    setRead: (read: boolean) => {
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
        if (!folder || !activity) return;
        try {
          await fileToolService.review(chatId, folder.connection.grantId, id, apply);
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
          notice: apply ? 'File saved.' : 'File change discarded.',
        }));
      }),
  };
}
