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
import type { Conversation, Response } from '../../../domain/types';
import { fileToolService } from '../../../services/desktop';

interface LinkedFolder extends FileSettings {
  name: string;
  grantId?: string;
  automaticWarning?: boolean;
  turn?: {
    messageId: string;
    activity?: FileToolActivity;
    operations: FileOperation[];
    notice?: string;
  };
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
        const { turn } = current;
        if (!turn?.operations.length) return current;
        return {
          ...current,
          turn: {
            ...turn,
            operations: reconcileFileOperations(turn.operations, log.changes, turn.messageId),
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
      const { turn } = current;
      if (turn?.messageId !== messageId || !turn.activity) return current;
      const proposals = turn.activity.proposals.filter((item) => !outcomes.has(item.id));
      return {
        ...current,
        turn: {
          ...turn,
          activity: {
            ...turn.activity,
            proposals,
            workspaceStatus: proposals.length ? turn.activity.workspaceStatus : undefined,
          },
          operations: turn.operations.map((entry) => {
            const status = entry.changeId && outcomes.get(entry.changeId);
            return status ? { ...entry, status } : entry;
          }),
          notice,
        },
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
    getRequest(local: boolean): FileToolAccess | undefined {
      if (folder?.read && folder.grantId)
        return {
          grantId: folder.grantId,
          ...(folder.edit && { edit: folder.edit }),
          bash: local ? folder.bash : null,
        };
    },
    connect: () =>
      perform(async () => {
        const connection = await fileToolService.connect(chatId, saved ? undefined : chat);
        if (!connection) return;
        turnOffWebSearch();
        setChats((previous) => ({
          ...previous,
          [chatId]: { ...connection, read: true, edit: null, bash: null },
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
        await saveSettings({ read, edit: folder.edit, bash: folder.bash }, granted);
        if (read) turnOffWebSearch();
      }),
    setEdit: (edit: EditPolicy | null) =>
      perform(async () => {
        if (folder?.read)
          await saveSettings({
            read: true,
            edit,
            bash:
              folder.bash && (!edit || edit.edit === 'off')
                ? { ...folder.bash, writable: false }
                : folder.bash,
          });
      }),
    setBash: (bash: FileSettings['bash']) =>
      perform(async () => {
        if (folder?.read) await saveSettings({ read: true, edit: folder.edit, bash });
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
    beginTurn: () => update((current) => ({ ...current, turn: undefined })),
    reportTurn(
      messageId: string,
      {
        fileTools,
        fileOperation,
        fileOperations,
      }: Pick<Response, 'fileTools' | 'fileOperation' | 'fileOperations'>,
    ) {
      if (!fileTools && !fileOperation && !fileOperations) return;
      update((current) => {
        const turn = current.turn?.messageId === messageId ? current.turn : undefined;
        let operations = fileOperations ?? turn?.operations ?? [];
        if (!fileOperations && fileOperation) {
          // Native tool calls arrive in order, with up to two events per call.
          const index =
            operations.at(-1)?.id === fileOperation.id ? operations.length - 1 : operations.length;
          operations = operations.slice();
          operations[index] = fileOperation;
        }
        return {
          ...current,
          turn: {
            ...turn,
            messageId,
            activity: fileTools ?? turn?.activity,
            operations,
          },
        };
      });
    },
    review: (id: string, apply: boolean) =>
      perform(async () => {
        const turn = folder?.turn;
        if (!grantId || !turn?.activity) return;
        const isDelete =
          turn.activity.proposals.find((proposal) => proposal.id === id)?.kind === 'delete';
        const result = await fileToolService.review(chatId, grantId, id, apply);
        const status = result.error ? 'failed' : apply ? 'applied' : 'discarded';
        const notice = apply
          ? isDelete
            ? 'Item removed.'
            : 'File saved.'
          : 'File change discarded.';
        finishReview(
          turn.messageId,
          new Map(result.removed.map((removed) => [removed, status])),
          result.error ? undefined : notice,
        );
        if (apply) await refreshChanges();
        if (result.error) throw new Error(result.error);
      }),
    reviewAll: () =>
      perform(async () => {
        const turn = folder?.turn;
        if (!grantId || !turn?.activity) return;
        const result = await fileToolService.reviewAll(chatId, grantId);
        // A failed batch ends with the consumed proposal that failed.
        const failedId = result.error ? result.removed.at(-1) : undefined;
        const outcomes = new Map<string, FileOperation['status']>();
        for (const id of result.removed) {
          outcomes.set(id, id === failedId ? 'failed' : 'applied');
        }
        finishReview(turn.messageId, outcomes, result.error ?? 'File changes applied.');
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
