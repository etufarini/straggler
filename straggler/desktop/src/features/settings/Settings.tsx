import { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, Save, CircleAlert } from 'lucide-react';
import type { Section } from './sections';
import ChatDefaults from './ChatDefaults';
import useChatDefaults from './useChatDefaults';
import CloudSettings from '../cloud/CloudSettings';
import type { CloudController } from '../cloud/useCloudModels';
import SystemPromptsSettings from '../prompts/SystemPromptsSettings';
import { settingsForModel } from '../../domain/types';
import usePagePrimaryAction from '../../app/usePagePrimaryAction';
import WebSearchSettings from '../websearch/WebSearchSettings';
import type { WebSearchController } from '../websearch/useWebSearch';
import FolderBrowser from '../../components/FolderBrowser';
import { useSettings } from './useSettings';
import type { SettingsProps } from './useSettings';
import { ConfigurationsPage, UpdateConfiguration } from './Configurations';
import type { ConfigurationController } from './useConfigurations';
import FolderSettings from './FolderSettings';
import LlamaSettings from '../llama/LlamaSettings';
import HuggingFaceSettings from '../huggingface/HuggingFaceSettings';
import useHubTokenStatus from '../huggingface/useHubTokenStatus';
import Feedback from '../../components/Feedback';
import StatusChip from '../../components/StatusChip';

import SettingsHeader from './SettingsHeader';
import SettingsOverview from './SettingsOverview';
import { LocalModels } from './ModelSettings';
import PerformanceSettings from './PerformanceSettings';
import ServerSettings from './ServerSettings';
import UnifiedModelSettings from './UnifiedModelSettings';
import { ChangedSettingsContext } from './ChangedSetting';
import { selectedValues } from './configurations';
import { availableSectionGroups, focusSettingsTarget, overviewEntry } from './settingsNavigation';
import FileRecoverySettings from './FileRecoverySettings';

const scopes: Partial<Record<Section, string>> = {
  profiles: 'Choose which parts to load. Chat settings apply only while a configuration is active.',
  overview: 'What Straggler uses now. Select a card to change it.',
  'chat-defaults':
    'For every model, on this computer and in the cloud. A chat can change its system prompt and reasoning from the message box.',
  prompts:
    'Reusable system prompts for every model. Insert a copy in chat defaults, a project or a chat.',
  models: 'Select a local GGUF to view its settings.',
  model: 'For the model on this computer. Changes apply when the server restarts.',
  llama: 'The llama.cpp backend on this computer. Stop the server before changing its build.',
  'model-files':
    'Model files on this computer. Folders are saved after you accept and validate them.',
  'file-recovery': 'Restore items to their original linked folder.',
  cloud:
    'Optional services for chatting with models hosted elsewhere. Messages leave this computer only when you choose a cloud model and send.',
  websearch:
    'Optional web search. Search queries and page addresses go to the service only when you turn on web search.',
};

export default function Settings({
  library,
  webSearch,
  cloud,
  onPrimaryActionChange,
  ...props
}: SettingsProps & {
  library: ConfigurationController;
  webSearch: WebSearchController;
  cloud: CloudController;
  onPrimaryActionChange: (active: boolean) => void;
}) {
  const controller = useSettings(props);
  const defaults = useChatDefaults(controller);
  const tokenStatus = useHubTokenStatus();

  const fieldsViewport = useRef<HTMLDivElement>(null);
  const {
    config,
    draft,
    setDraft,
    accept,
    onBack,
    section,
    setSection,
    busy,
    message,
    setMessage,
    folder,
    setFolder,
    native,
    active,
    dirty,
    restart,
    apply,
    run,
    operation,
    failure,
  } = controller;
  const showApply =
    section === 'model' ||
    section === 'llama' ||
    (section === 'chat-defaults' &&
      draft.chat_reasoning_effort !== config.settings.chat_reasoning_effort);
  usePagePrimaryAction(
    showApply ? !busy && native : section === 'websearch' ? null : false,
    onPrimaryActionChange,
  );
  const sectionGroups = availableSectionGroups(config.fileRecoveryAvailable);
  const current = section === 'model' ? 'models' : section;
  const group = sectionGroups.find((group) => group.sections.some((entry) => entry.id === current));
  const entry = group?.sections.find((entry) => entry.id === current) ?? overviewEntry;
  const title = section === 'model' ? 'Model settings' : entry.label;
  useLayoutEffect(() => {
    const viewport = fieldsViewport.current;
    if (!viewport) return;
    // An edit may leave the field offscreen without resizing the status row.
    // Wait for input so focusing a select label cannot move its popup anchor.
    const revealFocusedControl = () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== viewport && viewport.contains(focused)) {
        const bounds = focused.getBoundingClientRect();
        const visibleTop = viewport.getBoundingClientRect().top + viewport.clientTop;
        const visibleBottom = visibleTop + viewport.clientHeight;
        // Scroll padding can exceed the room left around a field in a short viewport.
        if (bounds.top < visibleTop) {
          viewport.scrollTop += Math.floor(bounds.top - visibleTop);
        } else if (bounds.bottom > visibleBottom) {
          viewport.scrollTop += Math.ceil(bounds.bottom - visibleBottom);
        }
      }
    };
    const resize = new ResizeObserver(revealFocusedControl);
    resize.observe(viewport);
    viewport.addEventListener('input', revealFocusedControl);
    return () => {
      resize.disconnect();
      viewport.removeEventListener('input', revealFocusedControl);
    };
  }, [section]);
  useLayoutEffect(() => {
    const target = controller.target;
    if (!target) return;
    const frame = requestAnimationFrame(() => focusSettingsTarget(target));
    return () => cancelAnimationFrame(frame);
  }, [section, controller.target]);
  function navEntry(item: typeof overviewEntry) {
    const unavailable =
      item.id === 'models'
        ? !config.models.some((model) => model.path === draft.model)
        : item.id === 'llama' && !config.serverAvailable;
    return (
      <button
        key={item.id}
        className={current === item.id ? 'selected' : ''}
        aria-label={item.label}
        aria-current={current === item.id ? 'page' : undefined}
        onClick={() => {
          setSection(item.id);
          fieldsViewport.current?.scrollTo({ top: 0 });
        }}
      >
        <item.icon size={16} aria-hidden="true" />
        {item.label}
        {item.id === 'models' && dirty && (
          <span className="settings-dirty-dot" role="img" aria-label="Unapplied changes" />
        )}
        {unavailable && (
          <CircleAlert size={14} role="img" aria-label={`${item.label} unavailable`} />
        )}
      </button>
    );
  }
  return (
    <section className="settings-page" aria-label="Settings">
      <div className="settings-layout">
        <aside className="settings-sidebar">
          <div className="settings-heading">
            <button className="text-button" onClick={onBack}>
              <ArrowLeft size={16} />
              Back to chat
            </button>
            <h1>Settings</h1>
          </div>
          <nav className="settings-nav" aria-label="Settings sections">
            {navEntry(overviewEntry)}
            {sectionGroups.map((group) => (
              <div
                key={group.label}
                className="settings-nav-group"
                role="group"
                aria-label={group.label}
              >
                <span className="settings-nav-heading">
                  <group.icon size={14} aria-hidden="true" />
                  <span>{group.label}</span>
                </span>
                {group.sections.map(navEntry)}
              </div>
            ))}
          </nav>
        </aside>
        <div className="settings-content" key={section}>
          <fieldset className="settings-fields" disabled={busy || !native}>
            <SettingsHeader title={title} scope={scopes[section] ?? scopes.overview!} group={group}>
              {section === 'chat-defaults' && (
                <p className="autosave-note">
                  {config.defaultChat ? (
                    <>
                      Using temporary chat settings from{' '}
                      <button className="text-button" onClick={library.manage}>
                        {library.name}
                      </button>
                      . Edits leave your defaults unchanged.
                    </>
                  ) : (
                    'Changes are saved automatically and apply from the next message.'
                  )}{' '}
                  <UpdateConfiguration library={library} />
                </p>
              )}
              {section === 'cloud' && (
                <p className="autosave-note">
                  Changes are saved automatically. Chat defaults apply to cloud models too. Values a
                  service doesn’t accept aren’t sent.
                </p>
              )}
              {['prompts', 'websearch'].includes(section) && (
                <p className="autosave-note">Changes are saved automatically.</p>
              )}
              {showApply && (
                <div className="configuration-heading">
                  <div className="configuration-choice">
                    {section === 'model' && <UpdateConfiguration library={library} />}
                    <span>
                      {dirty && (
                        <b
                          role="note"
                          title="Select Apply changes to use these values."
                          aria-label="Unapplied changes. Select Apply changes to use these values."
                        >
                          Unapplied changes
                        </b>
                      )}
                      {active && restart && (
                        <b
                          role="note"
                          title="Stop and launch the server to use the new values."
                          aria-label="Restart required. Stop and launch the server to use the new values."
                        >
                          Restart required
                        </b>
                      )}
                    </span>
                  </div>
                  <button
                    className="primary-button"
                    disabled={busy || !native}
                    onClick={() =>
                      void run(async () => {
                        await apply();
                        setMessage('Settings applied.');
                      })
                    }
                  >
                    <Save size={14} />
                    Apply changes
                  </button>
                </div>
              )}
            </SettingsHeader>
            <div
              ref={fieldsViewport}
              className="settings-section"
              role="region"
              aria-label={title}
              tabIndex={0}
            >
              {busy && (
                <p role="status" className="field-help">
                  Loading…
                </p>
              )}
              {failure && !failure.field && failure.section === props.section && (
                <Feedback
                  title={
                    section === 'llama'
                      ? 'Couldn’t complete the llama.cpp action'
                      : 'Couldn’t update settings'
                  }
                  details={failure.message}
                >
                  Check the details and try again. Your edits are kept.
                </Feedback>
              )}
              {message && (
                <StatusChip live tone="positive">
                  {message}
                </StatusChip>
              )}
              {section === 'overview' && (
                <SettingsOverview
                  controller={controller}
                  cloud={cloud}
                  webSearch={webSearch}
                  configurationCount={Object.keys(library.entries).length}
                  tokenStatus={tokenStatus.status}
                />
              )}
              {section === 'profiles' && <ConfigurationsPage library={library} config={config} />}
              {section === 'cloud' && <CloudSettings controller={cloud} />}
              {section === 'prompts' && <SystemPromptsSettings confirm={props.confirm} />}
              {section === 'file-recovery' && config.fileRecoveryAvailable && (
                <FileRecoverySettings />
              )}
              {section === 'chat-defaults' && (
                <ChatDefaults controller={controller} cloud={cloud} defaults={defaults} />
              )}
              {section === 'models' && <LocalModels controller={controller} />}
              {section === 'model' && (
                <ChangedSettingsContext.Provider
                  value={library.active ? { draft, saved: selectedValues(library.active) } : null}
                >
                  <UnifiedModelSettings controller={controller} />
                </ChangedSettingsContext.Provider>
              )}
              {section === 'model-files' && (
                <>
                  <FolderSettings controller={controller} />
                  <HuggingFaceSettings tokenStatus={tokenStatus} />
                </>
              )}
              {section === 'llama' && (
                <>
                  <LlamaSettings controller={controller} />
                  <section id="model-speed" className="model-settings-block">
                    <h3>Hardware</h3>
                    <p className="field-help">Auto lets llama.cpp choose for your hardware.</p>
                    <PerformanceSettings controller={controller} />
                  </section>
                  <section id="model-server" className="model-settings-block">
                    <h3>Server</h3>
                    <ServerSettings controller={controller} />
                  </section>
                </>
              )}
              {section === 'websearch' && (
                <WebSearchSettings
                  controller={webSearch}
                  onPrimaryActionChange={onPrimaryActionChange}
                />
              )}
            </div>
          </fieldset>
        </div>
      </div>
      {folder && (
        <FolderBrowser
          initial={config.llamaDir}
          onClose={() => setFolder(false)}
          onSelect={async (path) => {
            const value = await operation('set-path', ['llama', path]);
            accept(value);
            setDraft(settingsForModel(draft, value.settings.model, value));
          }}
        />
      )}
    </section>
  );
}
