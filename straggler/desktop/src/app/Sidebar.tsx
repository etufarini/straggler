import { Avatar, defaultProfile } from '../features/bots/AssistantProfile';
import { useMultiSelection } from './useMultiSelection';
import SelectionActions from './SelectionActions';
import { useEffect, useRef, useState } from 'react';
import { version } from '../../package.json';
import ChatHistoryRow from './ChatHistoryRow';
import { searchChatMessages } from '../services/desktop';
import { countLabel } from '../domain/text';
import { tagMatch, titleMatch } from '../domain/chatSearch';
import {
  ChevronDown,
  ChevronRight,
  ListChecks,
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
import { modifierLabel } from '../features/chat/composer/commands';
import ActionMenu, { controlSlug } from '../components/ActionMenu';
import { newConversation } from '../domain/types';
import { projectUpdatedAt } from '../domain/projects';
import type { Conversation } from '../domain/types';
import type { WorkspaceController } from './useWorkspace';
import brandMark from '../assets/brand-mark.svg';

export default function Sidebar({
  botAttention,
  openBots,
  controller,
  drawer,
  visible,
  onClose,
  inert,
}: {
  botAttention: { count: number; label: string; description: string };
  openBots: () => void;
  controller: WorkspaceController;
  drawer: boolean;
  visible: boolean;
  onClose: () => void;
  inert: boolean;
}) {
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

  const compact = !drawer && preferences.sidebarCollapsed;
  const [projectsOpen, setProjectsOpen] = useState(true);
  const profile = preferences.botProfile ?? defaultProfile;
  const [chatsOpen, setChatsOpen] = useState(true);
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
    if (controller.renamingChatId) {
      setQuery('');
      setChatsOpen(true);
    }
  }, [controller.renamingChatId]);
  function openSearch() {
    if (!drawer) changePreferences({ sidebarCollapsed: false });
    setChatsOpen(true);
    setSearching(true);
    requestAnimationFrame(() => searchInput.current?.focus());
  }
  function closeSearch() {
    selection.reset();
    setQuery('');
    setSearching(false);
    requestAnimationFrame(() => searchButton.current?.focus());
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
        if (inert) return;
        if (drawer && !visible) document.getElementById('open-navigation')?.click();
        searchButton.current?.click();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [inert, drawer, visible]);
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
    searching && needle
      ? [
          { key: 'chats', chats: filtered.filter((value) => !value.projectId) },
          {
            key: 'projects',
            chats: filtered.filter((value) => value.projectId),
          },
        ]
      : [
          { key: 'starred', chats: filtered.filter((value) => value.starred) },
          { key: 'chats', chats: filtered.filter((value) => !value.starred) },
        ];
  const selection = useMultiSelection(
    controller,
    'sidebar',
    groups.flatMap((group) => group.chats),
    searchingMessages,
  );
  return (
    <aside
      inert={inert}
      hidden={drawer && !visible}
      data-drawer={drawer || undefined}
      id="sidebar"
      className={`sidebar ${compact ? 'is-compact' : ''}`}
    >
      <div className="brand">
        <img className="brand-symbol" src={brandMark} width={32} height={32} alt="" />
        <span className="brand-name">Straggler</span>
        <button
          className="sidebar-toggle"
          aria-expanded={!compact}
          aria-controls="sidebar"
          aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          data-control-id={compact ? 'button-expand-sidebar' : 'button-collapse-sidebar'}
          disabled={!preferencesReady}
          onClick={() => {
            selection.exit();
            if (drawer) onClose();
            else changePreferences({ sidebarCollapsed: !compact });
          }}
        >
          {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>
      <button
        className="new-chat"
        aria-label="New chat"
        title="New chat"
        data-control-id="button-new-chat"
        disabled={conversationNavigationDisabled}
        onClick={() => openChat(newConversation(controller.config?.settings.chat_history))}
      >
        <Plus size={17} /> <span className="sidebar-label">New chat</span>
      </button>
      <button
        ref={searchButton}
        className="nav-item sidebar-search"
        aria-label="Search chats"
        title={`Search chats (${modifierLabel()} + K)`}
        onClick={openSearch}
        hidden={searching && !compact}
      >
        <Search size={16} />
        <span className="sidebar-label">Search chats</span>
        <kbd className="sidebar-label">{modifierLabel()} K</kbd>
      </button>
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
                  closeSearch();
                }
              }}
            />

            {query ? (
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
            ) : (
              <button aria-label="Close search" title="Close search" onClick={closeSearch}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="sidebar-projects">
        <div className="sidebar-heading">
          <button
            className="sidebar-disclosure"
            aria-expanded={projectsOpen}
            onClick={() => setProjectsOpen(!projectsOpen)}
          >
            {projectsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Projects
          </button>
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
            <Plus size={16} />
          </button>
        </div>
        {(projectsOpen || compact) && (
          <div className="sidebar-project-list">
            <div
              className={`sidebar-project-row is-all-projects ${view === 'projects' && panel !== 'settings' && panel !== 'bots' ? 'selected' : ''}`}
            >
              <button
                type="button"
                aria-current={
                  view === 'projects' && panel !== 'settings' && panel !== 'bots'
                    ? 'page'
                    : undefined
                }
                data-control-id="button-all-projects"
                title="All projects"
                aria-label="All projects"
                onClick={controller.openProjects}
              >
                <Folders size={15} />
                <span className="sidebar-label">All projects</span>
              </button>
            </div>
            {!compact &&
              starred.map((project) => {
                const selected =
                  view === 'project' &&
                  projectId === project.id &&
                  panel !== 'settings' &&
                  panel !== 'bots';
                return (
                  <div
                    key={project.id}
                    className={`sidebar-project-row ${selected ? 'selected' : ''}`}
                  >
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
          </div>
        )}
      </div>
      <div
        className="sidebar-heading"
        onKeyDown={chatsOpen && !compact ? selection.keyDown : undefined}
      >
        <button
          className="sidebar-disclosure"
          aria-expanded={chatsOpen}
          disabled={selection.active || (chatsOpen && !!controller.renamingChatId)}
          onClick={() => {
            if (chatsOpen && searching) {
              setSearching(false);
              setQuery('');
            }
            setChatsOpen(!chatsOpen);
          }}
        >
          {chatsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Chats
        </button>
        {searching && !compact && (!selection.active || searchingMessages) && (
          <span className="chat-search-status" role="status">
            {searchingMessages ? 'Searching chat text…' : countLabel(filtered.length, 'chat')}
          </span>
        )}
        {!selection.active && (
          <ActionMenu
            label="Chat actions"
            title="Chat actions"
            className="section-action"
            triggerRef={selection.trigger}
            controlId="button-chat-actions"
            items={[
              {
                label: 'Select chats',
                controlId: 'button-select-chats',
                icon: <ListChecks size={16} />,
                disabled: !selection.canStart,
                onSelect: () => {
                  if (compact) changePreferences({ sidebarCollapsed: false });
                  setChatsOpen(true);
                  selection.start();
                },
              },
              {
                label: 'Import JSON',
                title: 'Import a chat from a JSON export',
                controlId: 'button-import-conversation',
                icon: <Import size={16} />,
                disabled: !controller.native || controller.importBusy || editingBusy,
                onSelect: () => {
                  setPanel(null);
                  void controller.importChat();
                },
              },
            ]}
          />
        )}
      </div>
      {selection.header}
      {chatsOpen && (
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
                  {group.key === 'projects' && <div className="section-label">In projects</div>}
                  {group.key === 'chats' && !needle && groups[0].chats.length > 0 && <hr />}
                  {group.chats.map((value) => (
                    <ChatHistoryRow
                      key={value.id}
                      controller={controller}
                      onNavigate={onClose}
                      visible={!drawer || visible}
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
      )}
      {selection.active && <SelectionActions controller={controller} selection={selection} />}
      <div className="sidebar-bottom">
        <button
          className={`nav-item ${panel === 'bots' ? 'selected' : ''}`}
          aria-current={panel === 'bots' ? 'page' : undefined}
          aria-label={profile.name}
          aria-description={botAttention.description || undefined}
          title={botAttention.description || profile.name}
          data-control-id="button-bots"
          onClick={() => {
            onClose();
            openBots();
          }}
        >
          <Avatar profile={profile} size={24} />
          <span className="sidebar-label">
            {profile.name}
            {botAttention.label && <small className="bot-caption">{botAttention.label}</small>}
          </span>
          {compact && botAttention.count > 0 && (
            <span aria-hidden="true" className="bot-attention">
              {botAttention.count}
            </span>
          )}
        </button>
        <button
          className={`nav-item ${panel === 'settings' ? 'selected' : ''}`}
          aria-label="Settings"
          aria-current={panel === 'settings' ? 'page' : undefined}
          title="Settings"
          data-control-id="button-settings"
          onClick={() => {
            onClose();
            setPanel('settings');
          }}
        >
          <Settings2 size={17} /> <span className="sidebar-label">Settings</span>
        </button>
        <span className="version">Desktop · {version}</span>
      </div>
    </aside>
  );
}
