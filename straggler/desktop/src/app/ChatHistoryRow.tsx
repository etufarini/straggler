import type { Selection } from './useMultiSelection';
import { useEffect, useRef, useState } from 'react';
import { GitBranch, MessageSquare, Star } from 'lucide-react';
import type { Conversation } from '../domain/types';
import type { WorkspaceController } from './useWorkspace';
import { titleMatch } from '../domain/chatSearch';
import { errorDetail } from '../domain/errors';
import { controlSlug } from '../components/ActionMenu';
import ConversationMenu from './ConversationMenu';

export default function ChatHistoryRow({
  selection,
  controller,
  value,
  query,
  messageMatch = false,
  navigationDisabled,
}: {
  selection: Selection;
  controller: WorkspaceController;
  value: Conversation;
  query: string;
  messageMatch?: boolean;
  navigationDisabled: boolean;
}) {
  const { projects, chat, panel, view } = controller;
  const project = projects.projects.find((item) => item.id === value.projectId);
  const selected = view === 'chat' && chat.id === value.id && panel !== 'settings';
  const renaming = controller.renamingChatId === value.id;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (renaming) {
      input.current?.focus();
      input.current?.select();
    }
  }, [renaming]);
  const match = titleMatch(value.title, query);
  const mutationReason =
    controller.generating && chat.id === value.id
      ? 'Available when the response ends.'
      : controller.editingBusy && chat.id === value.id
        ? 'Wait for this chat to finish saving.'
        : projects.busy
          ? 'Wait for the project change to finish.'
          : undefined;
  function finish() {
    controller.renameChat(null);
    requestAnimationFrame(() => button.current?.focus());
  }
  async function saveTitle() {
    if (saving) return;
    const title = input.current?.value ?? value.title;
    if (!title.trim()) {
      finish();
      return;
    }
    setSaving(true);
    try {
      await controller.updateChatMetadata(value, { title: title.trim() });
      finish();
    } catch (failure) {
      setError(errorDetail(failure).message);
    } finally {
      setSaving(false);
    }
  }
  if (selection.active)
    return (
      <div className="conversation-row">
        {selection.checkbox(
          value,
          <span className="project-row-text">
            <span>{value.title}</span>
            {project && (
              <span className="project-row-project">
                in {project.name}
                {project.archived ? ' · archived' : ''}
              </span>
            )}
          </span>,
        )}
      </div>
    );
  return (
    <div className={`conversation-row ${selected ? 'selected' : ''}`}>
      {renaming ? (
        <form
          className="chat-rename"
          onSubmit={(event) => {
            event.preventDefault();
            void saveTitle();
          }}
        >
          <input
            ref={input}
            aria-label="Chat title"
            defaultValue={value.title}
            disabled={saving}
            aria-invalid={!!error}
            onChange={() => {
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !saving) {
                event.preventDefault();
                event.stopPropagation();
                finish();
              }
            }}
          />
          {error && (
            <span role="alert" className="field-error">
              {error}
            </span>
          )}
          <span className="field-help">Enter to save · Esc to cancel</span>
        </form>
      ) : (
        <button
          ref={button}
          onPointerDown={(event) => selection.drag(event, value)}
          disabled={navigationDisabled && value.id !== chat.id}
          onClick={(event) => selection.open(event, value.id, () => controller.openChat(value))}
          title={value.title}
          aria-current={selected ? 'page' : undefined}
          data-control-id={`button-${value.projectId ? 'chat-' : ''}${controlSlug(value.title)}`}
        >
          {value.starred ? (
            <Star size={15} className="chat-star" fill="currentColor" aria-label="Starred" />
          ) : value.branchedFrom ? (
            <GitBranch size={15} aria-hidden="true" />
          ) : (
            <MessageSquare size={15} />
          )}
          <span className="project-row-text">
            <span>
              {match ? (
                <>
                  {value.title.slice(0, match.start)}
                  <mark>{value.title.slice(match.start, match.end)}</mark>
                  {value.title.slice(match.end)}
                </>
              ) : (
                value.title
              )}
            </span>
            {!!value.tags?.length && <span className="item-tags">#{value.tags.join('  #')}</span>}
            {messageMatch && !match && (
              <span className="project-row-project">Match in chat text</span>
            )}
            {project && (
              <span className="project-row-project">
                in {project.name}
                {project.archived ? ' · archived' : ''}
              </span>
            )}
          </span>
        </button>
      )}
      {!renaming && (
        <ConversationMenu
          onSelect={() => selection.start([value.id])}
          conversation={value}
          disabled={!controller.native}
          readOnly={!!project?.archived}
          actionBusyReason={mutationReason}
          metadataBusyReason={
            controller.generating || controller.editingBusy
              ? 'Available when the response ends.'
              : undefined
          }
          onStar={() =>
            void controller.updateChatMetadata(value, { starred: !value.starred }).catch(() => {})
          }
          onRename={() => {
            setError('');
            controller.renameChat(value.id);
          }}
          onCompact={() => void controller.compact(value)}
          compactReason={controller.compactReason(value)}
          onTags={() => controller.setProjectDialog({ kind: 'tags', conversationId: value.id })}
          onDuplicate={() => void controller.duplicateChat(value)}
          onExport={(kind) => void controller.exportChat(value, kind)}
          onMove={() => controller.setProjectDialog({ kind: 'move', conversationId: value.id })}
          onRemove={() =>
            void controller
              .moveChat(value, null)
              .catch((failure) => projects.setError(errorDetail(failure).message))
          }
          onDelete={() => controller.requestDeleteChat(value)}
        />
      )}
    </div>
  );
}
