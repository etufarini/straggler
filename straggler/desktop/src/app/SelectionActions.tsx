import {
  Download,
  Archive,
  ArchiveRestore,
  FolderInput,
  FolderOutput,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Select from '../components/Select';
import { createPortal } from 'react-dom';
import { errorDetail } from '../domain/errors';
import type { BatchAction, Revision } from '../domain/projects';
import { countLabel } from '../domain/text';
import type { Conversation } from '../domain/types';
import type { WorkspaceController } from './useWorkspace';
import type { Item, Selection } from './useMultiSelection';

type Props = { controller: WorkspaceController; selection: Selection };
type Review = { kind: 'delete' | 'move' | 'archive'; items: Item[]; members: Conversation[] };

function revision({ id, updatedAt }: Revision) {
  return { id, updatedAt };
}
function count(items: Item[], projects: boolean) {
  return projects
    ? `${items.length} project${items.length === 1 ? '' : 's'}`
    : countLabel(items.length, 'chat');
}

export default function SelectionActions({ controller, selection }: Props) {
  const { selected, projects, sidebar } = selection;
  const [review, setReview] = useState<Review | null>(null);
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const { chat, generating, editingBusy } = controller;
  const archived = selection.archived;
  const readOnly = new Set(
    controller.projects.projects.filter((project) => project.archived).map((project) => project.id),
  );
  const available = selected.filter((value) => {
    if ('title' in value && value.projectId && readOnly.has(value.projectId)) return false;
    return !(generating || editingBusy) || value.id !== (projects ? chat.projectId : chat.id);
  });
  const blocked = available.length !== selected.length;
  const disabled =
    !selected.length ||
    blocked ||
    working ||
    controller.projects.busy ||
    controller.importBusy ||
    editingBusy ||
    !!controller.storageError;
  const label = count(selected, projects);
  function confirm(kind: Review['kind']) {
    const ids = new Set(selected.map((value) => value.id));
    const members = projects
      ? controller.conversations.filter((value) => value.projectId && ids.has(value.projectId))
      : [];
    if (
      projects &&
      chat.projectId &&
      ids.has(chat.projectId) &&
      !members.some((member) => member.id === chat.id)
    )
      members.push(chat);
    setFailure('');
    if (kind === 'delete') selection.deleteButton.current?.focus();
    setReview({ kind, items: selected, members });
  }
  async function perform(action: BatchAction, message: string) {
    if (disabled) return;
    setWorking(true);
    setFailure('');
    try {
      // A rejected first send can leave the open project chat only in memory.
      // Create it before native membership validation, without replacing a saved chat.
      if (
        action.kind === 'deleteProjects' &&
        action.members.some((member) => member.id === chat.id) &&
        !controller.conversations.some((value) => value.id === chat.id)
      ) {
        await controller.save(chat, true);
      }
      await controller.applyBatch(
        { items: (review?.items ?? selected).map(revision), action },
        message,
      );
      setReview(null);
      requestAnimationFrame(() => selection.trigger.current?.focus({ preventScroll: true }));
    } catch (error) {
      setFailure(errorDetail(error).message);
    } finally {
      setWorking(false);
    }
  }
  function star(starred: boolean) {
    return (
      <button
        disabled={disabled}
        title={starred ? 'Star' : 'Remove stars'}
        aria-label={starred ? 'Star' : 'Remove stars'}
        onClick={() =>
          void perform(
            { kind: projects ? 'starProjects' : 'starChats', starred },
            starred ? `Starred ${label}.` : `Removed stars from ${label}.`,
          )
        }
      >
        {starred ? <Star size={16} /> : <StarOff size={16} />}
        {!sidebar && (starred ? 'Star' : 'Remove stars')}
      </button>
    );
  }
  return (
    <div className="selection-actions" onKeyDown={selection.keyDown}>
      {blocked && (
        <div role="status">
          {selected.length - available.length} unavailable while busy or read-only.
          {!!available.length && (
            <button
              className="text-button"
              onClick={() => selection.start(available.map((value) => value.id))}
            >
              Select {available.length} available
            </button>
          )}
        </div>
      )}
      {failure && !review && <span role="alert">{failure}</span>}
      {!archived && (!selected.length || selected.some((value) => !value.starred)) && star(true)}
      {!archived && selected.some((value) => value.starred) && star(false)}
      {projects ? (
        <button
          disabled={disabled}
          onClick={() =>
            archived
              ? void perform({ kind: 'archive', archived: false }, `Restored ${label}.`)
              : confirm('archive')
          }
        >
          {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          {archived ? 'Restore' : 'Archive'}
        </button>
      ) : (
        <>
          <button
            disabled={
              !selected.length ||
              working ||
              editingBusy ||
              controller.importBusy ||
              (generating && selected.some((value) => value.id === chat.id))
            }
            title="Export selected chats"
            aria-label="Export selected chats"
            onClick={() =>
              controller.exportChats(
                selected.filter((item): item is Conversation => 'title' in item),
              )
            }
          >
            <Download size={16} />
            {!sidebar && 'Export'}
          </button>
          <button
            disabled={disabled}
            title="Move to project"
            aria-label="Move to project"
            onClick={() => confirm('move')}
          >
            <FolderInput size={16} />
            {!sidebar && 'Move'}
          </button>
          {selected.some((value) => 'projectId' in value && value.projectId) && (
            <button
              disabled={disabled}
              title="Remove from project"
              aria-label="Remove from project"
              onClick={() =>
                void perform(
                  { kind: 'move', destination: null },
                  `Removed ${countLabel(selected.filter((value) => 'projectId' in value && value.projectId).length, 'chat')} from projects.`,
                )
              }
            >
              <FolderOutput size={16} />
              {!sidebar && 'Remove from project'}
            </button>
          )}
        </>
      )}
      {!archived && (
        <button
          ref={selection.deleteButton}
          disabled={disabled}
          title="Delete selected"
          aria-label="Delete selected"
          className="selection-delete"
          onClick={() => confirm('delete')}
        >
          <Trash2 size={16} />
          {!sidebar && 'Delete'}
        </button>
      )}
      {review && (
        <ReviewDialog
          controller={controller}
          review={review}
          failure={failure}
          disabled={disabled}
          working={working}
          close={() => setReview(null)}
          perform={perform}
        />
      )}
    </div>
  );
}

function ReviewDialog({
  controller,
  review,
  failure,
  working,
  disabled,
  close,
  perform,
}: {
  controller: WorkspaceController;
  review: Review;
  failure: string;
  working: boolean;
  disabled: boolean;
  close: () => void;
  perform: (action: BatchAction, message: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [alsoChats, setAlsoChats] = useState(false);
  const [destination, setDestination] = useState('');
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement;
    node.showModal();
    node.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
    return () => {
      node.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  const { items, members, kind } = review;
  const projects = 'name' in items[0];
  const label = count(items, projects);
  const deleting = kind === 'delete';
  const moving = kind === 'move';
  const verb = deleting ? 'Delete' : moving ? 'Move' : 'Archive';
  const chats = countLabel(members.length, 'chat');
  const memberCount = new Map<string, number>();
  for (const chat of members) {
    if (chat.projectId) memberCount.set(chat.projectId, (memberCount.get(chat.projectId) ?? 0) + 1);
  }
  const files = items.reduce((sum, value) => sum + ('files' in value ? value.files.length : 0), 0);
  const targets = controller.projects.projects.filter((value) => !value.archived);
  const unchanged = items.filter(
    (item) => 'projectId' in item && item.projectId === destination,
  ).length;
  function submit() {
    if (moving)
      return perform(
        { kind: 'move', destination },
        `Moved ${countLabel(items.length - unchanged, 'chat')}.`,
      );
    if (!deleting) return perform({ kind: 'archive', archived: true }, `Archived ${label}.`);
    return perform(
      projects
        ? { kind: 'deleteProjects', members: members.map(revision), deleteChats: alsoChats }
        : { kind: 'deleteChats' },
      `Deleted ${label}${alsoChats ? ' and ' + chats : ''}.${!alsoChats && members.length ? ' Moved ' + chats + ' to Chats.' : ''}`,
    );
  }
  return createPortal(
    <dialog
      ref={dialog}
      role="dialog"
      className="confirmation project-dialog selection-dialog"
      aria-labelledby="selection-title"
      aria-busy={working}
      onCancel={(event) => {
        event.preventDefault();
        if (!working) close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id="selection-title">
        {verb} {label}
        {moving ? '' : '?'}
      </h2>
      <ul>
        {items.slice(0, expanded ? items.length : 3).map((item) => (
          <li key={item.id}>
            {'name' in item
              ? `${item.name} · ${countLabel(memberCount.get(item.id) ?? 0, 'chat')} · ${countLabel(item.files.length, 'file')}`
              : item.title}
          </li>
        ))}
      </ul>
      {!expanded && items.length > 3 && (
        <button className="text-button" onClick={() => setExpanded(true)}>
          Show all {items.length}
        </button>
      )}
      {deleting ? (
        <>
          {projects ? (
            <>
              <p>
                {files
                  ? `Project instructions and ${countLabel(files, 'file')} stored in the selected projects will be permanently deleted.`
                  : 'Project instructions will be permanently deleted.'}
              </p>
              {!!members.length && (
                <label className="project-check">
                  <input
                    type="checkbox"
                    checked={alsoChats}
                    disabled={working}
                    onChange={(event) => setAlsoChats(event.target.checked)}
                  />
                  <span>
                    Also delete {chats} and {members.length === 1 ? 'its' : 'their'} stored
                    attachments
                    <small>
                      Otherwise, chats move to Chats and keep their own prompt settings.
                    </small>
                  </span>
                </label>
              )}
            </>
          ) : (
            <p>
              These chats and their stored attachments will be permanently deleted from this device.
            </p>
          )}
          <p>Original files on disk are unaffected. This action cannot be undone.</p>
        </>
      ) : moving ? (
        <>
          <label className="setting-field">
            Destination
            <Select
              aria-label="Destination"
              value={destination}
              disabled={working || !targets.length}
              searchPlaceholder="Find a project"
              onChange={setDestination}
              options={[
                {
                  value: '',
                  label: targets.length ? 'Choose a project' : 'No active projects',
                  disabled: true,
                },
                ...targets.map((project) => ({ value: project.id, label: project.name })),
              ]}
            />
          </label>
          <p>
            From the next message, chats use the destination’s instructions and included files
            alongside their own prompt settings.
          </p>
          {!!unchanged && (
            <p>{countLabel(unchanged, 'chat')} already in this project will stay unchanged.</p>
          )}
        </>
      ) : (
        <p>These projects and their chats will be read-only until restored.</p>
      )}
      {failure && <p role="alert">{failure}</p>}
      <div className="panel-actions">
        <button data-cancel disabled={working} onClick={close}>
          Cancel
        </button>
        <button
          className={deleting ? 'danger-button' : 'primary-button'}
          disabled={disabled || (moving && (!destination || unchanged === items.length))}
          onClick={() => void submit()}
        >
          {working
            ? 'Working…'
            : `${verb} ${moving ? countLabel(items.length - unchanged, 'chat') : label}${alsoChats ? ' and ' + chats : ''}`}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
