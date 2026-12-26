import type { SearchSelection } from '../domain/fileRetrieval';
import {
  assertProjectWritable,
  moveConversationToProject,
  projectDescriptionError,
  projectNameError,
  removeConversationFromProject,
} from '../domain/projects';
import type { Project, ProjectUndo, BatchRequest, BatchResult } from '../domain/projects';
import type { Conversation } from '../domain/types';
import { documentTypes } from '../domain/attachments';

export function fixtureFileMatch(args: Record<string, unknown>) {
  const selection = args.selection as SearchSelection | undefined;
  const query = String(args.query).toLowerCase();
  const terms = query.split(/\W+/).filter(Boolean);
  return (file: { id: string; name: string; text: string }) =>
    (!selection || selection.fileIds.includes(file.id)) &&
    ((selection && selection.mode !== 'lookup') ||
      query.includes(file.name.toLowerCase()) ||
      terms.some((word) => file.text.toLowerCase().includes(word)));
}

// Development transport only. Native storage/rollback is verified independently.
export function createProjectFixture(
  key: string,
  history: Conversation[],
  persistHistory: () => void,
  generating: () => string | null,
) {
  let projects: Project[] = JSON.parse(localStorage.getItem(key) || '[]');
  const inverses = new Map<string, { expires: number; reverse: () => ProjectUndo }>();
  function find(id: unknown) {
    const project = projects.find((value) => value.id === id);
    if (!project) throw new Error('Project does not exist.');
    return project;
  }
  function persist() {
    localStorage.setItem(key, JSON.stringify(projects));
  }
  function undo(reverse: () => ProjectUndo) {
    const token = crypto.randomUUID();
    inverses.set(token, { expires: Date.now() + 8000, reverse });
    return token;
  }
  function timestamp(project: Project) {
    project.updatedAt = Math.max(Date.now(), project.updatedAt + 1);
  }
  function projectBusy(id: string) {
    return history.some((chat) => chat.id === generating() && chat.projectId === id);
  }
  function assertChatWritable(chat: Conversation) {
    if (chat.id === generating()) throw new Error('Available when the response ends.');
    if (chat.projectId) assertProjectWritable(find(chat.projectId));
  }
  async function invoke(command: string, args: Record<string, unknown>): Promise<unknown> {
    if (command === 'projects_list') return structuredClone(projects);
    if (command === 'project_file_text') {
      const file = find(args.projectId).files.find((value) => value.id === args.fileId);
      if (!file) throw new Error('This file is no longer in the project.');
      return file.text;
    }
    if (command === 'project_search') {
      if (localStorage.getItem('straggler-fixture-project-search-error'))
        throw new Error('Project search is unavailable.');
      const project = find(args.projectId);
      const matches = fixtureFileMatch(args);
      const file = project.files.find((value) => value.included && matches(value));
      if (!file || Number(args.budget) < 32) return [];
      return [
        {
          n: 1,
          projectId: project.id,
          fileId: file.id,
          name: file.name,
          section: 1,
          text: file.text.slice(0, 40),
        },
      ];
    }
    if (localStorage.getItem('straggler-fixture-project-save-error'))
      throw new Error('Project storage is not writable.');
    if (command === 'project_batch') {
      const { items, action } = args.request as BatchRequest;
      const ids = new Set(items.map((item) => item.id));
      const result: BatchResult = {
        projects: [],
        conversations: [],
        deletedProjectIds: [],
        deletedConversationIds: [],
      };
      const changed = new Error('The selection changed. Review the items and try again.');
      if (!ids.size || ids.size !== items.length) throw changed;
      const chatById = (id: string) => {
        const chat = history.find((value) => value.id === id);
        if (!chat) throw changed;
        assertChatWritable(chat);
        return chat;
      };
      const inverse: (() => void)[] = [];
      if (action.kind === 'deleteProjects') {
        const members = history.filter((chat) => chat.projectId && ids.has(chat.projectId));
        if (
          members.length !== action.members.length ||
          members.some(
            (chat) =>
              !action.members.some(
                (value) => value.id === chat.id && value.updatedAt === chat.updatedAt,
              ),
          )
        )
          throw changed;
        for (const item of items) {
          const project = find(item.id);
          assertProjectWritable(project);
          if (projectBusy(item.id) || project.updatedAt !== item.updatedAt) throw changed;
        }
        for (const item of items) {
          const deleted = (await invoke('project_delete', {
            projectId: item.id,
            deleteChats: action.deleteChats,
          })) as BatchResult;
          result.deletedProjectIds.push(item.id);
          result.deletedConversationIds.push(...deleted.deletedConversationIds);
          result.conversations.push(...deleted.conversations);
        }
      } else if (action.kind === 'starProjects' || action.kind === 'archive') {
        const field = action.kind === 'archive' ? 'archived' : 'starred';
        const value = action.kind === 'archive' ? action.archived : action.starred;
        const selected = items.map((item) => find(item.id));
        for (const project of selected) {
          if (field === 'starred') assertProjectWritable(project);
          else if (projectBusy(project.id)) throw changed;
        }
        for (const project of selected) {
          if (project[field] === value) continue;
          project[field] = value;
          timestamp(project);
          result.projects.push(project);
          inverse.push(() => {
            const current = find(project.id);
            current[field] = !value;
            timestamp(current);
          });
        }
      } else {
        const selected = items.map((item) => {
          const chat = chatById(item.id);
          if (action.kind !== 'starChats' && chat.updatedAt !== item.updatedAt) throw changed;
          return chat;
        });
        if (action.kind === 'move' && action.destination)
          assertProjectWritable(find(action.destination));
        for (const chat of selected) {
          if (action.kind === 'deleteChats') {
            history.splice(history.indexOf(chat), 1);
            result.deletedConversationIds.push(chat.id);
            continue;
          }
          if (action.kind === 'move' && (chat.projectId ?? null) === action.destination) continue;
          if (action.kind === 'starChats' && !!chat.starred === action.starred) continue;
          const replace = (current: Conversation, target?: string | null, reverse = false) => {
            const next =
              action.kind === 'starChats'
                ? { ...current, starred: reverse ? chat.starred : action.starred }
                : target
                  ? moveConversationToProject(current, find(target), Date.now())
                  : removeConversationFromProject(current, Date.now());
            history[history.indexOf(current)] = next;
            return next;
          };
          result.conversations.push(
            replace(chat, action.kind === 'move' ? action.destination : null),
          );
          inverse.push(() => {
            replace(chatById(chat.id), chat.projectId, true);
          });
        }
      }
      persistHistory();
      persist();
      if (inverse.length)
        result.undoToken = undo(() => {
          inverse.forEach((reverse) => reverse());
          persistHistory();
          persist();
          return structuredClone({
            projects: result.projects.map((project) => find(project.id)),
            conversations: result.conversations.map((chat) => chatById(chat.id)),
          });
        });
      return structuredClone(result);
    }
    if (command === 'project_export') {
      const project = find(args.id);
      if (projectBusy(project.id)) throw new Error('Available when the response ends.');
      localStorage.setItem('straggler-fixture-project-export', project.id);
      return;
    }
    if (command === 'project_duplicate') {
      const project = structuredClone(find(args.id));
      assertProjectWritable(project);
      if (projectBusy(project.id)) throw new Error('Available when the response ends.');
      project.id = crypto.randomUUID();
      project.starred = false;
      project.createdAt = project.updatedAt = Date.now();
      const original = project.name;
      for (let index = 1; ; index++) {
        const suffix = index === 1 ? ' (copy)' : ' (copy ' + index + ')';
        project.name =
          Array.from(original)
            .slice(0, 80 - suffix.length)
            .join('')
            .trimEnd() + suffix;
        if (!projectNameError(project.name, projects, project.id)) break;
      }
      const conversations = history
        .filter((chat) => chat.projectId === args.id)
        .map((chat) => ({
          ...structuredClone(chat),
          id: crypto.randomUUID(),
          projectId: project.id,
        }));
      projects.push(project);
      history.push(...conversations);
      persist();
      persistHistory();
      return { project, conversations };
    }
    if (command === 'project_save') {
      const next = structuredClone(args.project as Project);
      const previous = projects.find((value) => value.id === next.id);
      const error =
        projectNameError(next.name, projects, next.id) || projectDescriptionError(next.description);
      if (error) throw new Error(error);
      next.name = next.name.trim();
      next.description = next.description.trim();
      if (previous?.archived && next.archived) assertProjectWritable(previous);
      if (previous && previous.archived !== next.archived && projectBusy(previous.id))
        throw new Error('Available when the response ends.');
      timestamp(next);
      const undoToken =
        previous && previous.archived !== next.archived
          ? undo(() => {
              const current = find(next.id);
              if (current.archived !== next.archived || projectBusy(next.id))
                throw new Error('The project changed. This action cannot be undone.');
              current.archived = previous.archived;
              timestamp(current);
              persist();
              return { project: structuredClone(current) };
            })
          : undefined;
      projects = [...projects.filter((value) => value.id !== next.id), next];
      persist();
      return { project: structuredClone(next), undoToken };
    }
    if (command === 'project_file_add') {
      const charactersPerToken = Number(args.charactersPerToken);
      if (!Number.isSafeInteger(charactersPerToken) || charactersPerToken <= 0)
        throw new Error('The project token estimate requires a positive character count.');
      const project = find(args.projectId);
      assertProjectWritable(project);
      const name = String(args.path).split('/').at(-1)!;
      const extension = documentTypes.find((type) => name.toLowerCase().endsWith(`.${type}`));
      if (!extension) throw new Error('This file type is not supported.');
      while (localStorage.getItem('straggler-fixture-reading-paused'))
        await new Promise((resolve) => setTimeout(resolve, 20));
      const text = `Extracted fixture text from ${name}.`;
      const replaceIndex = args.replaceFileId
        ? project.files.findIndex((file) => file.id === args.replaceFileId)
        : -1;
      if (args.replaceFileId && replaceIndex < 0)
        throw new Error('This file is no longer in the project.');
      const replacement = {
        id: crypto.randomUUID(),
        name,
        extension,
        size: 1234,
        included: replaceIndex < 0 ? true : project.files[replaceIndex].included,
        text,
        tokens: Math.ceil(Array.from(text).length / charactersPerToken),
        tokenSource: 'approximate' as const,
      };
      if (replaceIndex < 0) project.files.push(replacement);
      else project.files[replaceIndex] = replacement;
      timestamp(project);
      persist();
      return { project: structuredClone(project) };
    }
    if (command === 'project_files_remove') {
      const project = find(args.projectId);
      assertProjectWritable(project);
      const ids = args.ids as string[];
      const original = structuredClone(project.files);
      const kept = project.files.filter((file) => !ids.includes(file.id));
      if (!args.confirmed || !ids.length || kept.length + ids.length !== original.length)
        throw new Error('Review project files again.');
      project.files = kept;
      timestamp(project);
      persist();
      return {
        project: structuredClone(project),
        undoToken: undo(() => {
          const current = find(project.id);
          assertProjectWritable(current);
          if (JSON.stringify(current.files) !== JSON.stringify(kept))
            throw new Error('Project files changed.');
          current.files = original;
          timestamp(current);
          persist();
          return { project: structuredClone(current) };
        }),
      };
    }
    if (command === 'project_file_remove') {
      const project = find(args.projectId);
      assertProjectWritable(project);
      const index = project.files.findIndex((file) => file.id === args.fileId);
      if (index < 0) throw new Error('Project file does not exist.');
      const [removed] = project.files.splice(index, 1);
      timestamp(project);
      persist();
      return {
        project: structuredClone(project),
        undoToken: undo(() => {
          const current = find(project.id);
          assertProjectWritable(current);
          if (current.files.some((file) => file.id === removed.id))
            throw new Error('This file has already been restored.');
          current.files.splice(index, 0, removed);
          timestamp(current);
          persist();
          return { project: structuredClone(current) };
        }),
      };
    }
    if (command === 'project_move_chat') {
      const index = history.findIndex((chat) => chat.id === args.conversationId);
      if (index < 0) throw new Error('Conversation does not exist.');
      const previous = structuredClone(history[index]);
      assertChatWritable(previous);
      const next = args.projectId
        ? moveConversationToProject(previous, find(args.projectId), Date.now())
        : removeConversationFromProject(previous, Date.now());
      history[index] = next;
      if (args.projectId) timestamp(find(args.projectId));
      persistHistory();
      persist();
      return {
        conversation: structuredClone(next),
        undoToken: undo(() => {
          const currentIndex = history.findIndex((chat) => chat.id === next.id);
          const current = history[currentIndex];
          if (!current || current.projectId !== next.projectId)
            throw new Error('The conversation moved again. This action cannot be undone.');
          assertChatWritable(current);
          const restored = previous.projectId
            ? moveConversationToProject(current, find(previous.projectId), Date.now())
            : removeConversationFromProject(current, Date.now());
          history[currentIndex] = restored;
          persistHistory();
          return { conversation: structuredClone(restored) };
        }),
      };
    }
    if (command === 'project_delete') {
      const project = find(args.projectId);
      assertProjectWritable(project);
      if (projectBusy(project.id)) throw new Error('Available when the response ends.');
      const members = history.filter((chat) => chat.projectId === project.id);
      const conversations: Conversation[] = [];
      const deletedConversationIds: string[] = [];
      for (const chat of members) {
        const index = history.findIndex((value) => value.id === chat.id);
        if (args.deleteChats) {
          history.splice(index, 1);
          deletedConversationIds.push(chat.id);
        } else {
          const detached = removeConversationFromProject(chat, Date.now());
          history[index] = detached;
          conversations.push(detached);
        }
      }
      projects = projects.filter((value) => value.id !== project.id);
      persistHistory();
      persist();
      return { conversations: structuredClone(conversations), deletedConversationIds };
    }
    if (command === 'project_undo') {
      const token = String(args.token);
      const operation = inverses.get(token);
      if (!operation || operation.expires < Date.now())
        throw new Error('This action can no longer be undone.');
      const result = operation.reverse();
      inverses.delete(token);
      return result;
    }
    throw new Error(`Unexpected project fixture command: ${command}`);
  }
  return { invoke, find, assertChatWritable };
}
