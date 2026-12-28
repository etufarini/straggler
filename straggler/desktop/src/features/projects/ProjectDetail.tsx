import { SearchShortcut } from '../settings/FileSearchSettings';
import { useListSelection } from '../../app/useListSelection';
import { useMultiSelection } from '../../app/useMultiSelection';
import { SelectionBar } from '../../app/SelectionActions';
import WebSearchMenu from '../websearch/WebSearchMenu';
import RichComposer, { FormattingToggle, composerHint } from '../chat/composer/RichComposer';
import type { ComposerContext } from '../chat/composer/commands';
import useComposerDensity from '../chat/useComposerDensity';
import Select from '../../components/Select';
import { tagMatch, searchText } from '../../domain/chatSearch';
import { countLabel } from '../../domain/text';
import usePagePrimaryAction from '../../app/usePagePrimaryAction';
import { useEffect, useRef, useState } from 'react';
import {
  PanelRight,
  ArrowLeft,
  ArrowUp,
  Star,
  Trash2,
  FileUp,
  RotateCcw,
  Pencil,
  Search,
  RefreshCw,
} from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { Project } from '../../domain/projects';
import { planFiles } from '../../domain/fileRetrieval';
import { documentTypesLabel } from '../../domain/attachments';
import { ProjectCapacity, ProjectLimitFeedback } from './ProjectCapacity';
import Feedback from '../../components/Feedback';
import AttachmentRow from '../attachments/AttachmentRow';
import ConversationMenu from '../../app/ConversationMenu';
import ProjectMenu from './ProjectMenu';
import { projectActions, relativeTime } from './ProjectsPage';
import { controlSlug } from '../../components/ActionMenu';
import { useAttachmentDrop } from '../attachments/useAttachmentDrop';

export default function ProjectDetail({
  controller,
  project,
  onPrimaryActionChange,
}: {
  controller: WorkspaceController;
  project: Project;
  onPrimaryActionChange: (active: boolean) => void;
}) {
  const { projects } = controller;
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [chatQuery, setChatQuery] = useState('');
  const [chatSort, setChatSort] = useState('recent');
  const composerRef = useComposerDensity();
  const [composerMode, setComposerMode] = useState<ComposerContext>('text');
  const toolbarVisible = controller.preferences.formattingToolbarVisible !== false;
  const draft = controller.projectDrafts[project.id] ?? '';
  const setDraft = (text: string) =>
    controller.setProjectDrafts((values) => ({ ...values, [project.id]: text }));
  const filesHeading = useRef<HTMLHeadingElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const context = projects.context(project);
  const filePlan = context.search
    ? planFiles(project, [], draft, context.fileAllowance!)
    : undefined;
  const chats = controller.conversations
    .filter(
      (chat) =>
        chat.projectId === project.id &&
        (tagMatch(chat.tags, chatQuery) ||
          (!chatQuery.trim().startsWith('#') &&
            searchText(chat.title).includes(searchText(chatQuery.trim())))),
    )
    .sort(
      chatSort === 'name'
        ? (a, b) => a.title.localeCompare(b.title)
        : (a, b) => b.updatedAt - a.updatedAt,
    );
  const selection = useMultiSelection(controller, project.id, chats);
  const files = useListSelection('project files', project.files, project.archived || projects.busy);
  const [undoFiles, setUndoFiles] = useState<{
    before: typeof project.files;
    after: typeof project.files;
  } | null>(null);
  function reviewFilesAction(action: 'Include' | 'Exclude' | 'Remove') {
    const ids = files.selected.map((file) => file.id);
    controller.setConfirmation({
      title: action + ' ' + ids.length + ' project files?',
      actionLabel: action + ' selected',
      destructive: action === 'Remove',
      text:
        files.selected.map((file) => file.name).join('\n') +
        '\nOriginal files are unchanged. Changes affect future messages.',
      action: async () => {
        if (action === 'Remove') {
          const result = await projects.removeFiles(project.id, ids);
          projects.setNotice({ message: 'Project files removed.', undoToken: result.undoToken });
          setUndoFiles(null);
        } else {
          const result = await projects.update(project.id, (current) => {
            if (current.updatedAt !== project.updatedAt)
              throw new Error('Review the project files again.');
            return {
              ...current,
              files: current.files.map((file) =>
                ids.includes(file.id) ? { ...file, included: action === 'Include' } : file,
              ),
            };
          });
          if (result.project) setUndoFiles({ before: project.files, after: result.project.files });
        }
        files.exit();
      },
    });
  }
  const actions = projectActions(controller, project);
  const generatingHere = controller.generating && controller.chat.projectId === project.id;
  const included = project.files.filter((file) => file.included).length;
  const pendingFiles = projects.pendingFiles[project.id] ?? [];
  useEffect(() => {
    pageHeading.current?.focus();
  }, [project.id]);
  useEffect(() => {
    if (controller.reviewFiles) {
      reviewFiles();
      controller.setReviewFiles(false);
    }
  }, [project.id, controller.reviewFiles, controller.setReviewFiles]);
  useAttachmentDrop(
    (event) => {
      if (event.type === 'drop' && !project.archived) {
        setDetailsOpen(true);
        void projects.addFiles(project.id, event.paths).catch(() => {});
      }
    },
    (error) => projects.setError(String(error)),
  );
  const canStartChat =
    !!draft.trim() &&
    !project.archived &&
    (context.level !== 'over' || context.search) &&
    !controller.generating &&
    !controller.webSearch.busy &&
    controller.modelReady &&
    controller.historyReady &&
    !controller.storageError &&
    !projects.error;
  usePagePrimaryAction(canStartChat, onPrimaryActionChange);
  function reviewFiles() {
    setDetailsOpen(true);
    requestAnimationFrame(() => {
      filesHeading.current?.focus({ preventScroll: true });
      filesHeading.current?.scrollIntoView({ block: 'start' });
    });
  }
  const limitFeedback = !project.archived && (
    <ProjectLimitFeedback
      context={context}
      onReviewFiles={reviewFiles}
      onChangeContext={() => controller.reviewSettings('model', 'context-size')}
    />
  );
  return (
    <section className="settings-page project-page project-detail" aria-labelledby="project-title">
      <div className="project-navigation">
        <button
          className="text-button"
          data-control-id="button-back-to-projects"
          onClick={controller.openProjects}
        >
          <ArrowLeft size={15} />
          All projects
        </button>
        <button
          className="text-button"
          aria-expanded={detailsOpen}
          aria-controls="project-details"
          onClick={() => setDetailsOpen((open) => !open)}
        >
          <PanelRight size={16} /> Project details · {countLabel(project.files.length, 'file')}
        </button>
      </div>
      <div className="project-detail-layout">
        <div className="project-detail-main">
          <header className="project-detail-head">
            <div className="project-title-row">
              <h1 id="project-title" ref={pageHeading} tabIndex={-1}>
                {project.name}
              </h1>
              <div className="project-head-actions">
                {project.archived ? (
                  <button data-control-id="button-restore-project" onClick={actions.onRestore}>
                    <RotateCcw size={15} />
                    Restore project
                  </button>
                ) : (
                  <button
                    className="project-icon-button project-star"
                    data-control-id="button-star-current-project"
                    aria-label={`Star ${project.name}`}
                    aria-pressed={project.starred}
                    onClick={actions.onStar}
                  >
                    <Star size={18} />
                  </button>
                )}
                <ProjectMenu {...actions} controlId="button-options-for-current-project" />
              </div>
            </div>
            <p>{project.description || 'No description.'}</p>
          </header>
          {project.archived && (
            <Feedback severity="warning" title="This project is archived">
              Its chats stay readable. Restore it to start chats or change its instructions and
              files.
            </Feedback>
          )}
          {(!context.search || !detailsOpen) && limitFeedback}
          {context.level === 'high' && !project.archived && (
            <Feedback severity="warning" title="Close to the limit">
              Long chats in this project will run out of room sooner. Exclude files you do not need
              right now.
            </Feedback>
          )}
          <form
            className="composer project-start"
            ref={composerRef}
            onSubmit={(event) => {
              event.preventDefault();
              if (canStartChat) controller.startProjectChat(project.id, draft);
            }}
          >
            <RichComposer
              key={project.id}
              label="Message"
              placeholder={
                project.archived
                  ? 'Restore the project to start a chat'
                  : !controller.modelReady
                    ? 'Load a model to start chatting…'
                    : `Start a chat in ${project.name}…`
              }
              controlId="textarea-start-chat"
              value={draft}
              disabled={project.archived || !controller.modelReady}
              toolbarVisible={toolbarVisible}
              onChange={setDraft}
              onContextChange={setComposerMode}
              onSubmit={() => composerRef.current?.requestSubmit()}
            />
            <div className="composer-footer">
              <div className="composer-tools">
                <FormattingToggle
                  visible={toolbarVisible}
                  disabled={!controller.preferencesReady}
                  onChange={(visible) =>
                    controller.changePreferences({ formattingToolbarVisible: visible })
                  }
                />
                {!project.archived && controller.webSearch.available && (
                  <WebSearchMenu controller={controller} newProjectChat />
                )}
                <span className="project-start-note">
                  {!project.archived &&
                    !controller.modelReady &&
                    draft &&
                    'Load a model to start chatting. '}
                  {project.instructions.trim()
                    ? 'Uses the project instructions'
                    : 'No instructions yet · uses the system prompt from Settings'}
                  {context.search ? ' and searches ' : ' and '}
                  {included} of {countLabel(project.files.length, 'file')}
                </span>
              </div>
              <div className="composer-send">
                <span className="keyboard-hint">{composerHint(composerMode)}</span>
                <button
                  className="send-button"
                  type="submit"
                  data-control-id="button-start-chat"
                  disabled={!canStartChat}
                >
                  <ArrowUp size={15} />
                  Start chat
                </button>
              </div>
            </div>
          </form>
          {controller.generating && <p className="field-help">Available when the response ends.</p>}
          <div className="project-section-head">
            <h2 id="project-chats-title">
              Chats <span className="project-meta">({chats.length})</span>
            </h2>
            {!project.archived && selection.button}
          </div>
          <div className="project-toolbar">
            <label className="project-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="Search project chats"
                placeholder="Search chats"
                value={chatQuery}
                onChange={(event) => {
                  selection.reset();
                  setChatQuery(event.target.value);
                }}
              />
            </label>
            <label className="project-sort">
              <span>Sort</span>
              <Select
                aria-label="Sort chats"
                value={chatSort}
                onChange={setChatSort}
                options={[
                  { value: 'recent', label: 'Recent' },
                  { value: 'name', label: 'Name' },
                ]}
              />
            </label>
          </div>
          <SelectionBar controller={controller} selection={selection} />
          {chats.length ? (
            <ul
              onKeyDown={selection.keyDown}
              className="project-chat-list"
              aria-labelledby="project-chats-title"
            >
              {chats.map((chat) => (
                <li key={chat.id}>
                  {selection.active ? (
                    selection.checkbox(chat, <span>{chat.title}</span>)
                  ) : (
                    <>
                      <button
                        onPointerDown={(event) => selection.drag(event, chat)}
                        data-control-id={`button-open-${controlSlug(chat.title)}`}
                        disabled={
                          (controller.generating || !!controller.storageError) &&
                          chat.id !== controller.chat.id
                        }
                        onClick={(event) =>
                          selection.open(event, chat.id, () => controller.openChat(chat))
                        }
                      >
                        <span>{chat.title}</span>
                        <small>
                          {chat.tags?.length ? '#' + chat.tags.join(' #') + ' · ' : ''}
                          {relativeTime(chat.updatedAt)}
                        </small>
                      </button>
                      <ConversationMenu
                        controller={controller}
                        onSelect={() => selection.start([chat.id])}
                        conversation={chat}
                        onRename={() => controller.renameChat(chat.id)}
                        controlId={`button-options-in-project-${controlSlug(chat.title)}`}
                        readOnly={project.archived}
                        actionBusyReason={
                          controller.generating && controller.chat.id === chat.id
                            ? 'Available when the response ends.'
                            : undefined
                        }
                        onRemove={() => void controller.moveChat(chat, null).catch(() => {})}
                      />
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="project-no-results">
              {chatQuery.trim()
                ? `No chats match ‘${chatQuery}’`
                : 'No chats yet. Start one above or move one here from its menu.'}
            </p>
          )}
        </div>
        <div className="project-side" id="project-details" hidden={!detailsOpen}>
          <section className="project-side-section" aria-labelledby="project-instructions-title">
            <div className="project-section-head">
              <h2 id="project-instructions-title">Instructions</h2>
              {!project.archived && (
                <button
                  className="text-button"
                  data-control-id="button-edit-instructions"
                  onClick={() =>
                    controller.setProjectDialog({ kind: 'instructions', id: project.id })
                  }
                >
                  <Pencil size={13} />
                  {project.instructions.trim() ? 'Edit' : 'Add'}
                </button>
              )}
            </div>
            <InstructionsPreview key={project.instructions} instructions={project.instructions} />
            <p className="field-help">
              Shared instructions are added before each chat’s system prompt.
            </p>
            {generatingHere && <p className="field-help">Changes apply from the next message.</p>}
          </section>
          <section className="project-side-section" aria-labelledby="project-files-title">
            <div className="project-section-head">
              <h2 id="project-files-title" ref={filesHeading} tabIndex={-1}>
                Files
              </h2>
              {!project.archived && files.button}
            </div>
            {undoFiles && !project.archived && !files.active && (
              <button
                className="text-button"
                onClick={() =>
                  void projects
                    .update(project.id, (current) => {
                      if (JSON.stringify(current.files) !== JSON.stringify(undoFiles.after))
                        throw new Error('Project files changed. Undo is unavailable.');
                      return { ...current, files: undoFiles.before };
                    })
                    .then(() => setUndoFiles(null))
                    .catch(() => {})
                }
              >
                Undo file selection
              </button>
            )}
            {files.bar(
              <>
                <button onClick={() => reviewFilesAction('Include')}>Include</button>
                <button onClick={() => reviewFilesAction('Exclude')}>Exclude</button>
                <button
                  ref={files.remove}
                  className="selection-delete"
                  onClick={() => reviewFilesAction('Remove')}
                >
                  Remove
                </button>
              </>,
            )}
            {!!project.files.length && (
              <SearchShortcut
                search={controller.fileSearch}
                open={() => controller.reviewSettings('file-search')}
              />
            )}
            <ProjectCapacity context={context} serverRunning={controller.modelReady} />
            {context.search && detailsOpen && limitFeedback}
            {generatingHere && <p className="field-help">Changes apply from the next message.</p>}
            {project.files.length || pendingFiles.length ? (
              <ul onKeyDown={files.keyDown} className="file-list" aria-label="Project files">
                {project.files.map((file) =>
                  files.active ? (
                    <li key={file.id}>
                      {files.row(file, file.included ? ' · Included' : ' · Excluded')}
                    </li>
                  ) : (
                    <AttachmentRow
                      onClickCapture={files.modifier(file.id)}
                      key={file.id}
                      row={{ ...file, state: 'ready', attachment: file }}
                      project
                      searched={filePlan?.search.project.fileIds.includes(file.id)}
                      estimate={projects.estimate(file.text)}
                      excluded={!file.included}
                    >
                      <button
                        type="button"
                        className="toggle-switch"
                        role="switch"
                        aria-checked={file.included}
                        aria-label={`Include ${file.name} in ${context.search ? 'project search' : 'context'}`}
                        data-control-id={`switch-include-${controlSlug(file.name)}`}
                        disabled={project.archived}
                        onClick={() =>
                          void projects
                            .update(project.id, (current) => ({
                              ...current,
                              files: current.files.map((value) =>
                                value.id === file.id
                                  ? { ...value, included: !value.included }
                                  : value,
                              ),
                            }))
                            .catch(() => {})
                        }
                      />
                      <button
                        className="project-icon-button"
                        aria-label={`Replace ${file.name}…`}
                        title="Replace file…"
                        disabled={project.archived || projects.busy}
                        onClick={() =>
                          void projects.replaceFile(project.id, file.id).catch(() => {})
                        }
                      >
                        <RefreshCw size={14} />
                      </button>
                      <button
                        className="project-icon-button"
                        aria-label={`Remove ${file.name} from the project`}
                        data-control-id={`button-remove-file-${controlSlug(file.name)}`}
                        disabled={project.archived}
                        onClick={() =>
                          void projects
                            .removeFile(project.id, file.id)
                            .then((result) =>
                              projects.setNotice({
                                message: `Removed ${file.name} from ${project.name}.`,
                                undoToken: result.undoToken,
                              }),
                            )
                            .catch(() => {})
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </AttachmentRow>
                  ),
                )}
                {pendingFiles.map((row) => (
                  <AttachmentRow key={row.id} row={row} project>
                    <button
                      className="project-icon-button"
                      aria-label={`Remove ${row.name} from the project`}
                      disabled={row.state === 'reading'}
                      onClick={() => projects.removePendingFile(project.id, row.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </AttachmentRow>
                ))}
              </ul>
            ) : (
              <p className="field-help">
                No files yet. Their text is added to every chat in this project.
              </p>
            )}
            {!project.archived && (
              <button
                className="dropzone"
                data-control-id="button-add-project-files"
                aria-describedby="project-file-types"
                onClick={() => void projects.addFiles(project.id).catch(() => {})}
              >
                <span className="dropzone-icon">
                  <FileUp size={15} />
                </span>
                <span className="dropzone-text">
                  <strong>Add files</strong>
                  <small className="dropzone-types" id="project-file-types">
                    {documentTypesLabel}
                  </small>
                </span>
              </button>
            )}
            {projects.busy && (
              <p role="status" className="field-help">
                Saving project…
              </p>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}

function InstructionsPreview({ instructions }: { instructions: string }) {
  const preview = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);
  useEffect(() => {
    const element = preview.current;
    if (!element || expanded) return;
    const observer = new ResizeObserver(() => {
      setTruncated(element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [instructions, expanded]);

  return (
    <div className={`project-instructions-box${instructions.trim() ? '' : ' is-empty'}`}>
      <p
        ref={preview}
        id="project-instructions-text"
        className={`project-instructions-preview${expanded ? '' : ' is-clamped'}`}
      >
        {instructions.trim() ? instructions : 'No shared instructions.'}
      </p>
      {truncated && (
        <button
          className="text-button"
          aria-expanded={expanded}
          aria-controls="project-instructions-text"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}
