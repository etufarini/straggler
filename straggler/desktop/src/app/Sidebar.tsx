import { useMultiSelection } from './useMultiSelection';
import SelectionActions from './SelectionActions';
import { useEffect, useRef, useState } from 'react';
import { version } from '../../package.json';
import ChatHistoryRow from './ChatHistoryRow';
import { searchChatMessages } from '../services/desktop';
import { tagMatch, titleMatch } from '../domain/chatSearch';
import {
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  X,
  Settings2,
  Import,
  Folder,
  Folders,
} from 'lucide-react';
import { controlSlug } from '../components/ActionMenu';
import { newConversation } from '../domain/types';
import { projectUpdatedAt } from '../domain/projects';
import type { Conversation } from '../domain/types';
import type { WorkspaceController } from './useWorkspace';
import brandMark from '../assets/brand-mark.svg';

export default function Sidebar({ controller }: { controller: WorkspaceController }) {
  const {
    chatOptionsDisabled,
    editingBusy,
    setPanel,
    panel,
    conversations,
    chat,
    openChat,
    preferences,
    preferencesReady,
    changePreferences,
    storageError,
    projects,
    view,
    projectId,
  } = controller;
  const starred = projects.projects
    .filter((project) => project.starred && !project.archived)
    .sort(
      (left, right) =>
        projectUpdatedAt(right, conversations) - projectUpdatedAt(left, conversations),
    );
  const conversationNavigationDisabled =
    controller.busy ||
    editingBusy ||
    controller.importBusy ||
    (!controller.temporary &&
      (chatOptionsDisabled || (!!storageError && chat.messages.length > 0)));

  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [bodyResult, setBodyResult] = useState<{
    query: string;
    conversations: Conversation[];
    ids: Set<string> | null;
  } | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (controller.renamingChatId) setQuery('');
  }, [controller.renamingChatId]);
  function openSearch() {
    changePreferences({ sidebarCollapsed: false });
    setSearching(true);
    requestAnimationFrame(() => searchInput.current?.focus());
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === 'KeyK'
      ) {
        event.preventDefault();
        searchButton.current?.click();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const needle = query.trim();
  useEffect(() => {
    if (!searching || !needle || needle.startsWith('#') || !controller.historyReady) return;
    let disposed = false;
    const timer = setTimeout(() => {
      void searchChatMessages(needle).then(
        (ids) => {
          if (!disposed) setBodyResult({ query: needle, conversations, ids: new Set(ids) });
        },
        () => {
          if (!disposed) setBodyResult({ query: needle, conversations, ids: null });
        },
      );
    }, 180);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [searching, needle, conversations, controller.historyReady]);
  const currentResult =
    bodyResult?.query === needle && bodyResult.conversations === conversations ? bodyResult : null;
  const searchingMessages =
    !!needle && !needle.startsWith('#') && controller.historyReady && !currentResult;
  const filtered = conversations.filter(
    (value) =>
      !needle ||
      tagMatch(value.tags, needle) ||
      (!needle.startsWith('#') &&
        (titleMatch(value.title, query) || currentResult?.ids?.has(value.id))),
  );
  const groups =
    searching && query.trim()
      ? [
          { key: 'chats', label: 'Chats', chats: filtered.filter((value) => !value.projectId) },
          {
            key: 'projects',
            label: 'In projects',
            chats: filtered.filter((value) => value.projectId),
          },
        ]
      : [
          { key: 'starred', label: 'Starred', chats: filtered.filter((value) => value.starred) },
          { key: 'chats', label: 'Chats', chats: filtered.filter((value) => !value.starred) },
        ];
  const selection = useMultiSelection(
    controller,
    'sidebar',
    groups.flatMap((group) => group.chats),
    searchingMessages,
  );
  return (
    <aside id="sidebar" className={`sidebar ${preferences.sidebarCollapsed ? 'is-compact' : ''}`}>
      <div className="brand">
        <img className="brand-symbol" src={brandMark} width={32} height={32} alt="" />
        <span className="brand-name">Straggler</span>
        <button
          className="sidebar-toggle"
          aria-expanded={!preferences.sidebarCollapsed}
          aria-controls="sidebar"
          aria-label={preferences.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={preferences.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          data-control-id={
            preferences.sidebarCollapsed ? 'button-expand-sidebar' : 'button-collapse-sidebar'
          }
          disabled={!preferencesReady}
          onClick={() => {
            selection.exit();
            changePreferences({ sidebarCollapsed: !preferences.sidebarCollapsed });
          }}
        >
          {preferences.sidebarCollapsed ? (
            <PanelLeftOpen size={18} />
          ) : (
            <PanelLeftClose size={18} />
          )}
        </button>
      </div>
      <button
        className="new-chat"
        aria-label="New chat"
        title="New chat"
        data-control-id="button-new-chat"
        disabled={conversationNavigationDisabled}
        onClick={() => openChat(newConversation())}
      >
        <Plus size={17} /> <span className="sidebar-label">New chat</span>
      </button>
      <div className="sidebar-projects">
        <div className="section-label has-action">
          <span>Projects</span>
          <button
            type="button"
            className="section-action"
            aria-label="New project"
            title="New project"
            data-control-id="button-new-project"
            disabled={!controller.native || !projects.ready || projects.busy}
            onClick={(event) =>
              controller.setProjectDialog({ kind: 'create' }, event.currentTarget)
            }
          >
            <Plus size={13} />
            <span>New</span>
          </button>
        </div>
        <div className="sidebar-project-list">
          {starred.map((project) => {
            const selected = view === 'project' && projectId === project.id && panel !== 'settings';
            return (
              <div key={project.id} className={`sidebar-project-row ${selected ? 'selected' : ''}`}>
                <button
                  type="button"
                  data-chat-destination={project.id}
                  title={project.name}
                  aria-current={selected ? 'page' : undefined}
                  data-control-id={`button-project-${controlSlug(project.name)}`}
                  onClick={() => controller.openProject(project.id)}
                >
                  <Folder size={15} />
                  <span>{project.name}</span>
                </button>
              </div>
            );
          })}
          {projects.ready && projects.projects.length === 0 && (
            <p className="project-sidebar-hint">Group chats that share instructions and files.</p>
          )}
          {projects.ready && projects.projects.length > 0 && starred.length === 0 && (
            <p className="project-sidebar-hint">Star a project to pin it here.</p>
          )}
          <div
            className={`sidebar-project-row is-all-projects ${view === 'projects' && panel !== 'settings' ? 'selected' : ''}`}
          >
            <button
              type="button"
              aria-current={view === 'projects' && panel !== 'settings' ? 'page' : undefined}
              data-control-id="button-all-projects"
              aria-label="All projects"
              onClick={controller.openProjects}
            >
              <Folders size={15} />
              <span className="sidebar-label">All projects</span>
            </button>
          </div>
        </div>
      </div>
      <div className="section-label has-action">
        <span>
          {!query.trim() && conversations.some((value) => value.starred) ? 'Starred' : 'Chats'}
        </span>
        <button
          ref={searchButton}
          className="section-action"
          aria-label="Search chats"
          title="Search chats (Ctrl/⌘ + K)"
          onClick={openSearch}
        >
          <Search size={13} />
        </button>
        {!preferences.sidebarCollapsed && selection.button}
        {!selection.active && (
          <button
            type="button"
            className="section-action"
            aria-label="Import JSON"
            title="Import a chat from a JSON export"
            data-control-id="button-import-conversation"
            disabled={!controller.native || controller.importBusy || editingBusy}
            onClick={() => {
              setPanel(null);
              void controller.importChat();
            }}
          >
            <Import size={13} />
            <span>Import JSON</span>
          </button>
        )}
      </div>
      {searching && (
        <div className="chat-search">
          <div className="chat-search-field">
            <Search size={14} aria-hidden="true" />
            <input
              ref={searchInput}
              aria-label="Search chats"
              placeholder="Search chats…"
              value={query}
              onChange={(event) => {
                selection.reset();
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  selection.reset();
                  setQuery('');
                  setSearching(false);
                  searchButton.current?.focus();
                }
              }}
            />

            {query && (
              <button
                aria-label="Clear search"
                title="Clear search"
                onClick={() => {
                  selection.reset();
                  setQuery('');
                  searchInput.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
          {(!selection.active || searchingMessages) && (
            <p role="status">
              {searchingMessages
                ? 'Searching chat text…'
                : filtered.length + (filtered.length === 1 ? ' chat' : ' chats')}
            </p>
          )}
        </div>
      )}
      {selection.header}
      <div className="conversation-list" onKeyDown={selection.keyDown}>
        {conversations.length === 0 && (
          <p className="history-empty">
            Your chats are saved
            <br />
            on this device.
          </p>
        )}
        {currentResult?.ids === null && (
          <p className="history-empty" role="alert">
            Couldn’t search chat text. Title matches are shown.
          </p>
        )}
        {needle && !searchingMessages && currentResult?.ids !== null && filtered.length === 0 && (
          <p className="history-empty">No chats match ‘{query}’</p>
        )}
        {groups.map(
          (group) =>
            group.chats.length > 0 && (
              <div key={group.key}>
                {(group.key === 'projects' ||
                  (group.key === 'chats' && groups[0].chats.length > 0)) && (
                  <div className="section-label">{group.label}</div>
                )}
                {group.chats.map((value) => (
                  <ChatHistoryRow
                    key={value.id}
                    controller={controller}
                    selection={selection}
                    value={value}
                    query={query}
                    messageMatch={!!currentResult?.ids?.has(value.id)}
                    navigationDisabled={conversationNavigationDisabled}
                  />
                ))}
              </div>
            ),
        )}
      </div>
      {selection.active && <SelectionActions controller={controller} selection={selection} />}
      <div className="sidebar-bottom">
        <button
          className={`nav-item ${panel === 'settings' ? 'selected' : ''}`}
          aria-label="Settings"
          aria-current={panel === 'settings' ? 'page' : undefined}
          title="Settings"
          data-control-id="button-settings"
          onClick={() => setPanel('settings')}
        >
          <Settings2 size={17} /> <span className="sidebar-label">Settings</span>
        </button>
        <span className="version">Desktop · {version}</span>
      </div>
    </aside>
  );
}
