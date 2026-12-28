import { EmbeddingBadge } from '../features/settings/FileSearchSettings';
import { registry } from '../domain/settingsRegistry';
import { fieldSection } from '../features/settings/sections';
import useConfigurations from '../features/settings/useConfigurations';
import {
  ConfigurationPicker,
  ConfigurationEditor,
  UpdateConfiguration,
} from '../features/settings/ConfigurationControls';
import { useLayoutEffect, useState } from 'react';
import PresencePanel from '../features/presence/PresencePanel';
import { assistantState } from '../domain/presence';
import {
  Menu,
  PanelRightOpen,
  PanelRightClose,
  HardDrive,
  ChevronDown,
  Square,
  Terminal,
  Eclipse,
  Cloud,
} from 'lucide-react';
import { fileName, sameServerConfiguration } from '../domain/types';
import { statusLabel } from '../components/statusLabels';
import { isFixture } from '../services/desktop';
import SettingsPage from '../features/settings/Settings';
import useChatPanels from './useChatPanels';
import Sidebar from './Sidebar';
import ConfirmationDialog from './ConfirmationDialog';
import ChatPanel from '../features/chat/ChatPanel';
import ServerPanel from '../features/server/ServerPanel';
import ServerFeedback from '../features/server/ServerFeedback';
import StorageFeedback from '../features/chat/StorageFeedback';
import Feedback from '../components/Feedback';
import { useWorkspace } from './useWorkspace';
import ProjectsPage from '../features/projects/ProjectsPage';
import ProjectDetail from '../features/projects/ProjectDetail';
import ProjectDialogs from '../features/projects/ProjectDialogs';
import ProjectSourceDialog from '../features/projects/ProjectSourceDialog';
import type { ProjectPassage } from '../domain/types';
import useTopbarDensity from './useTopbarDensity';
import { useBots } from '../features/bots/useBots';
import BotsPage from '../features/bots/BotsPage';
export default function App() {
  const controller = useWorkspace();
  const bots = useBots(controller);
  const panels = useChatPanels(controller);
  const library = useConfigurations(controller);
  const topbar = useTopbarDensity();
  const [projectSource, setProjectSource] = useState<ProjectPassage | null>(null);
  const [pageHasPrimaryAction, setPageHasPrimaryAction] = useState(false);
  const {
    setPanel,
    displayModel,
    server,
    active,
    busy,
    setConfirmation,
    native,
    selected,
    config,
    start,
    error,
    setError,
    storageError,
    draft,
    panel,
    launchEdits,
    acceptConfiguration,
    confirmation,
    requestStop,
    settingsSection,
    setSettingsSection,
    settingsFailure,
    setSettingsFailure,
    reportSettingsError,
  } = controller;
  const area =
    panel === 'bots'
      ? 'bots'
      : panel === 'settings' && config && draft
        ? 'settings'
        : controller.view !== 'chat'
          ? 'project'
          : controller.temporary
            ? 'temporary'
            : 'chat';
  const inChat = area === 'chat' || area === 'temporary';
  const cloudPalette = !!controller.cloud.active && area !== 'settings' && area !== 'bots';
  useLayoutEffect(() => {
    document.body.dataset.area = area;
    if (cloudPalette) document.body.dataset.model = 'cloud';
    else delete document.body.dataset.model;
    return () => {
      delete document.body.dataset.area;
      delete document.body.dataset.model;
    };
  }, [area, cloudPalette]);
  const restartRequired = !!(
    active &&
    config &&
    server.runningSettings &&
    !sameServerConfiguration(config.settings, server.runningSettings)
  );
  const lastResponse = controller.chat.messages
    .filter((message) => message.role === 'assistant')
    .at(-1);
  const cloudActive = controller.cloud.active;
  const cloudIdentity = cloudActive
    ? `${cloudActive.selection.providerId}:${cloudActive.selection.modelId}`
    : undefined;
  const presence = assistantState({
    serverPhase: cloudActive ? 'ready' : server.phase,
    generating: controller.generating,
    generationPhase: controller.generationPhase,
    serverRunId: cloudIdentity ?? server.runId,
    responseRunId:
      lastResponse?.cloud &&
      cloudActive &&
      lastResponse.cloud.providerId === cloudActive.selection.providerId &&
      lastResponse.model === cloudActive.selection.modelId
        ? cloudIdentity
        : lastResponse?.serverRunId,
    responseStatus: lastResponse?.status,
  });
  const modelName =
    cloudActive?.model.name ?? (displayModel ? fileName(displayModel) : 'Choose a local model');
  const setupNotices = (
    <>
      {server.lastLaunchWarning && (
        <div className="setup-notice" role="status">
          {server.lastLaunchWarning}
        </div>
      )}
      {launchEdits.failed && (
        <div className="setup-notice">
          <span role="status">Couldn’t save {registry[launchEdits.failed].label}.</span>
          <button
            className="text-button"
            onClick={() =>
              controller.reviewSettings(
                fieldSection(launchEdits.failed),
                'setting-' + launchEdits.failed,
              )
            }
          >
            Review field
          </button>
          <button className="text-button" onClick={launchEdits.retry}>
            Retry save
          </button>
          <button className="text-button" onClick={launchEdits.discard}>
            Discard edit
          </button>
        </div>
      )}
      {!library.editor &&
        (library.failure || library.message || (area !== 'settings' && library.modified)) && (
          <div className="setup-notice">
            {library.failure ? (
              <Feedback title="Couldn’t update configurations" details={library.failure}>
                {library.message} Check the details and try again.
              </Feedback>
            ) : (
              <span role="status">{library.message}</span>
            )}
            {area !== 'settings' && <UpdateConfiguration library={library} />}
            {(library.failure || library.message) && (
              <button className="text-button" onClick={library.dismiss}>
                Dismiss
              </button>
            )}
          </div>
        )}
    </>
  );
  const preferenceReadFailed = controller.preferenceError?.operation === 'read';
  const workspaceFeedback = (
    <>
      {!cloudActive && <ServerFeedback controller={controller} />}
      {controller.webSearch.disableError ? (
        <div className="workspace-feedback">
          <Feedback
            title="Couldn’t save the Web search setting"
            details={controller.webSearch.disableError}
            actions={
              <button
                type="button"
                disabled={controller.webSearch.busy}
                onClick={() => void controller.webSearch.setEnabled(false)}
              >
                Retry saving
              </button>
            }
          >
            Web search is off for this session. It may turn back on after a restart.
          </Feedback>
        </div>
      ) : (
        controller.preferenceError && (
          <div className="workspace-feedback">
            <Feedback
              title={
                preferenceReadFailed ? 'Couldn’t load preferences' : 'Couldn’t save preferences'
              }
              details={controller.preferenceError.message}
              onDismiss={controller.dismissPreferenceError}
            >
              {preferenceReadFailed
                ? 'Your file was kept. Layout changes only last until you close the app.'
                : 'The previous preferences are still in use. Try the change again.'}
            </Feedback>
          </div>
        )
      )}

      {error && (
        <div className="workspace-feedback">
          <Feedback
            title="Couldn’t complete the action"
            details={error}
            onDismiss={() => setError('')}
          >
            Check the details and try again.
          </Feedback>
        </div>
      )}
      {controller.projects.error && (
        <div className="workspace-feedback">
          <Feedback
            title="Couldn’t load or save project data"
            details={controller.projects.error}
            actions={
              <button className="text-button" onClick={() => void controller.projects.load()}>
                Retry loading projects
              </button>
            }
          >
            Project changes remain available for review. Retry the action or reload the saved
            projects.
          </Feedback>
        </div>
      )}
    </>
  );
  return (
    <div className="app-shell">
      {panels.open && (
        <div className="panel-backdrop" aria-hidden="true" onClick={() => panels.setOpen(null)} />
      )}
      <Sidebar
        botAttention={bots.overview.sidebar}
        openBots={() => {
          if (!bots.editor && bots.overview.sidebar.count) bots.select('');
          controller.setPanel('bots');
        }}
        controller={controller}
        drawer={panels.drawer}
        visible={panels.open === 'navigation'}
        onClose={() => panels.setOpen(null)}
        inert={panels.open === 'details'}
      />
      <span role="status" className="visually-hidden">
        {controller.attachments.announcement}
      </span>

      <main
        inert={panels.open === 'navigation'}
        className={`workspace${area === 'temporary' ? ' is-temporary' : ''} ${error || controller.webSearch.disableError || controller.preferenceError || storageError || server.issue || server.error || settingsFailure || lastResponse?.error ? 'has-feedback' : ''}`}
      >
        <header
          inert={panels.open === 'details'}
          ref={topbar}
          className={`topbar${pageHasPrimaryAction ? ' has-page-primary' : ''}`}
        >
          <div className="model-switch">
            {panels.drawer && (
              <button
                id="open-navigation"
                aria-label="Open navigation"
                aria-controls="sidebar"
                aria-expanded={panels.open === 'navigation'}
                onClick={() => panels.setOpen('navigation')}
              >
                <Menu size={20} />
              </button>
            )}
            <div className="model-label">
              <ConfigurationPicker library={library} modelName={modelName} />
              <button
                className="model-picker-trigger"
                aria-label={`Choose model · ${modelName}`}
                title={modelName}
                aria-expanded={panel === 'models'}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  setPanel('models');
                }}
              >
                {cloudActive ? <Cloud size={14} /> : <HardDrive size={14} />}
                <small>
                  {cloudActive ? 'Cloud model' : 'On this computer'}
                  {library.name ? ' · ' + modelName : ''}
                </small>
                <ChevronDown size={14} />
              </button>
            </div>
            {controller.visionSupported ? (
              <span className="vision-badge">Vision</span>
            ) : !cloudActive &&
              config?.capabilities.projector &&
              config.models.find((model) => model.path === controller.draft?.model)?.projector ? (
              <span className="vision-badge">Vision · restart to enable</span>
            ) : null}
          </div>
          <div className="header-controls">
            {controller.view === 'chat' &&
              panel !== 'settings' &&
              panel !== 'bots' &&
              (controller.temporary ? (
                <>
                  <button
                    className="temp-status"
                    aria-label="Temporary"
                    aria-pressed="true"
                    aria-disabled="true"
                    title="Temporary · not saved (Ctrl/⌘ + Shift + N)"
                  >
                    <Eclipse aria-hidden="true" />
                    <span className="temporary-label">Temporary · not saved</span>
                  </button>
                  <button
                    disabled={busy || controller.chatOptionsDisabled}
                    onClick={() => void controller.saveTemporary()}
                  >
                    Save chat
                  </button>
                </>
              ) : !controller.chat.messages.length &&
                !controller.chat.attachments?.length &&
                !controller.chat.projectId ? (
                <button
                  className="temp-toggle"
                  title="Open temporary chat (Ctrl/⌘ + Shift + N)"
                  aria-label="Temporary"
                  aria-pressed="false"
                  disabled={!native || busy || controller.chatOptionsDisabled}
                  onClick={() => void controller.beginTemporary()}
                >
                  <Eclipse aria-hidden="true" />
                  <span className="temporary-label">Temporary</span>
                </button>
              ) : null)}
            <EmbeddingBadge
              search={controller.fileSearch}
              open={() => controller.reviewSettings('file-search')}
            />
            {cloudActive ? (
              <span className="local-badge cloud-badge">
                <Cloud size={14} />
                Cloud · {cloudActive.providerName}
              </span>
            ) : (
              <>
                <button
                  className="local-badge"
                  aria-label={
                    config?.portStatus.includes('IN USE') && !active
                      ? `Port ${config.port} is in use · Review server settings`
                      : `Server log · ${statusLabel[server.phase]}`
                  }
                  aria-expanded={panel === 'logs'}
                  onClick={() => {
                    if (config?.portStatus.includes('IN USE') && !active)
                      controller.reviewSettings('server');
                    else setPanel('logs');
                  }}
                >
                  <span className={`status-dot ${server.phase}`} />
                  {controller.fileSearch.status?.settings.model ? (
                    <>
                      Chat · {server.phase === 'loading' ? 'Starting' : statusLabel[server.phase]}
                    </>
                  ) : (
                    statusLabel[server.phase]
                  )}
                  <Terminal size={14} />
                </button>
                {restartRequired && (
                  <button
                    className="restart-label"
                    disabled={!selected || busy || server.phase === 'stopping'}
                    onClick={() => void start()}
                  >
                    Settings changed · Restart
                  </button>
                )}
                {active ? (
                  <button disabled={busy || server.phase === 'stopping'} onClick={requestStop}>
                    <Square size={14} />
                    Stop server
                  </button>
                ) : (
                  <button
                    className="primary-button"
                    disabled={!native || !selected || busy || !config?.serverAvailable}
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      void start();
                    }}
                  >
                    Launch server
                  </button>
                )}
              </>
            )}
            {inChat && (
              <button
                id="open-details"
                onPointerDown={panels.rememberFocus}
                aria-hidden={panels.open === 'details' || undefined}
                title="Chat details"
                aria-label={panels.expanded ? 'Collapse assistant panel' : 'Expand assistant panel'}
                aria-controls="chat-details"
                aria-expanded={panels.expanded}
                disabled={!controller.preferencesReady}
                onClick={() => panels.showDetails(!panels.expanded)}
              >
                {panels.expanded ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}
                {!!controller.attachments.rows.length && (
                  <span className="file-count">{controller.attachments.rows.length}</span>
                )}
              </button>
            )}
          </div>
        </header>
        {!inChat && setupNotices}
        {config && library.editor && (
          <ConfigurationEditor library={library} config={config} editor={library.editor} />
        )}

        {isFixture() && (
          <div className="notice">
            Development scenario · simulated services and responses · no inference
          </div>
        )}
        {!native && (
          <div className="notice">
            This is the interface preview. Open the Straggler desktop app to use local models.
          </div>
        )}
        {(panel === 'bots' || panel === 'settings' || controller.view !== 'chat') &&
          workspaceFeedback}

        {(storageError ||
          controller.fileError ||
          controller.fileNotice ||
          controller.importError) &&
          (panel === 'bots' || panel === 'settings' || controller.view !== 'chat') && (
            <div className="workspace-feedback">
              <StorageFeedback controller={controller} />
            </div>
          )}

        {panel === 'bots' ? (
          <BotsPage controller={controller} state={bots} />
        ) : panel === 'settings' && config && draft ? (
          <SettingsPage
            search={controller.fileSearch}
            hub={controller.huggingFace}
            library={library}
            onPrimaryActionChange={setPageHasPrimaryAction}
            webSearch={controller.webSearch}
            cloud={controller.cloud}
            serverDetails={controller.localServerDetails}
            config={config}
            draft={draft}
            launchEdits={launchEdits}
            server={server}
            accept={acceptConfiguration}
            acceptChatDefaults={controller.acceptChatDefaults}
            confirm={setConfirmation}
            onError={reportSettingsError}
            onClearError={() => setSettingsFailure(null)}
            failure={settingsFailure}
            section={settingsSection}
            target={controller.settingsTarget}
            setSection={setSettingsSection}
            onBack={() => setPanel(null)}
          />
        ) : controller.view === 'projects' ? (
          <ProjectsPage controller={controller} onPrimaryActionChange={setPageHasPrimaryAction} />
        ) : controller.view === 'project' ? (
          (() => {
            const project = controller.projects.projects.find(
              (value) => value.id === controller.projectId,
            );
            return project ? (
              <ProjectDetail
                key={project.id}
                controller={controller}
                project={project}
                onPrimaryActionChange={setPageHasPrimaryAction}
              />
            ) : (
              <div className="workspace-feedback">
                <Feedback
                  title="Project unavailable"
                  actions={<button onClick={controller.openProjects}>All projects</button>}
                >
                  Reload projects to continue.
                </Feedback>
              </div>
            );
          })()
        ) : (
          <div className="chat-body">
            <div className="chat-main" inert={panels.open === 'details'}>
              {setupNotices}
              {workspaceFeedback}
              <ChatPanel
                library={library}
                showDetails={() => panels.showDetails(true)}
                controller={controller}
                onProjectSource={setProjectSource}
              />
            </div>
            <PresencePanel
              content={lastResponse?.content}
              methods={
                lastResponse && controller.fileSearchResult?.id === lastResponse.id
                  ? controller.fileSearchResult.status.methods
                  : undefined
              }
              search={controller.fileSearch}
              openSearch={() => controller.reviewSettings('file-search')}
              sources={lastResponse?.sources}
              projectSources={lastResponse?.projectSources}
              attachmentSources={lastResponse?.attachmentSources}
              onProjectSource={setProjectSource}
              attachments={controller.attachments}
              state={presence}
              overlay={panels.overlay}
              expanded={panels.expanded}
              onClose={() => panels.showDetails(false)}
              cloudProvider={lastResponse?.cloud?.name}
              metrics={lastResponse?.metrics}
            />
          </div>
        )}
      </main>

      {panel && panel !== 'bots' && panel !== 'settings' && <ServerPanel controller={controller} />}

      <ProjectDialogs controller={controller} />
      {projectSource && (
        <ProjectSourceDialog
          source={projectSource}
          attachmentText={
            controller.chat.attachments?.find((file) => file.id === projectSource.fileId)?.text
          }
          onClose={() => setProjectSource(null)}
        />
      )}

      {controller.projects.notice && (
        <div className="project-toast" role="status">
          <span>{controller.projects.notice.message}</span>
          {controller.projects.notice.undoToken && (
            <button
              data-control-id="button-undo"
              onClick={() =>
                void controller
                  .undoProjectAction(controller.projects.notice!.undoToken!)
                  .catch(() => {})
              }
            >
              Undo
            </button>
          )}
          <button
            data-control-id="button-dismiss-message"
            aria-label="Dismiss message"
            onClick={() => controller.projects.setNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {confirmation && <ConfirmationDialog controller={controller} />}
    </div>
  );
}
