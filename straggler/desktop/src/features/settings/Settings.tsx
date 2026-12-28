import { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, CircleAlert } from 'lucide-react';
import type { Section } from './sections';
import ChatDefaults from './ChatDefaults';
import useChatDefaults from './useChatDefaults';
import CloudSettings from '../cloud/CloudSettings';
import type { CloudController } from '../cloud/useCloudModels';
import SystemPromptsSettings from '../prompts/SystemPromptsSettings';
import usePagePrimaryAction from '../../app/usePagePrimaryAction';
import WebSearchSettings from '../websearch/WebSearchSettings';
import type { WebSearchController } from '../websearch/useWebSearch';
import FolderBrowser from '../../components/FolderBrowser';
import { useSettings } from './useSettings';
import type { SettingsProps } from './useSettings';
import { ConfigurationsPage, UpdateConfiguration } from './ConfigurationControls';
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
import FileSearchSettings from './FileSearchSettings';
import type { SearchController } from './useFileSearch';
import type { HuggingFaceController } from '../huggingface/useHuggingFace';
import FileRecoverySettings from './FileRecoverySettings';

const scopes: Partial<Record<Section, string>> = {
  profiles: 'Choose which parts to load. Chat settings apply only while a configuration is active.',
  overview: 'Review your current setup and choose a section to edit.',
  'chat-defaults':
    'For every model, on this computer and in the cloud. A chat can change its system prompt and reasoning from the message box.',
  prompts: 'Link a preset in Configurations or insert a copy in Chat or a project.',
  models: 'Select a local GGUF to view its settings.',
  model: 'Changes save automatically for this model.',
  server: 'Manage the local chat server port and check for other programs using it.',
  llama: 'Hardware settings save automatically. Stop the server before changing its build.',
  'model-files':
    'Model files on this computer. Folders are saved after you accept and validate them.',
  'file-search':
    'Find relevant passages in chat attachments, project files and private bot knowledge.',
  'file-recovery': 'Restore items to their original linked folder.',
  cloud:
    'Optional services for chatting with models hosted elsewhere. Messages leave this computer only when you choose a cloud model and send.',
  websearch:
    'Optional web search. Search queries and page addresses go to the service only when you turn on web search.',
};

export default function Settings({
  search,
  hub,
  library,
  webSearch,
  cloud,
  onPrimaryActionChange,
  ...props
}: SettingsProps & {
  search: SearchController;
  hub: HuggingFaceController;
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
    accept,
    onBack,
    section,
    setSection,
    busy,
    message,
    folder,
    setFolder,
    native,
    operation,
    failure,
  } = controller;
  usePagePrimaryAction(section === 'websearch' ? null : false, onPrimaryActionChange);
  const sectionGroups = availableSectionGroups(config.fileRecoveryAvailable);
  const group = sectionGroups.find((group) => group.sections.some((entry) => entry.id === section));
  const entry = group?.sections.find((entry) => entry.id === section) ?? overviewEntry;
  const title = entry.label;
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
        className={section === item.id ? 'selected' : ''}
        aria-label={item.label}
        aria-current={section === item.id ? 'page' : undefined}
        onClick={() => {
          setSection(item.id);
          fieldsViewport.current?.scrollTo({ top: 0 });
        }}
      >
        <item.icon size={16} aria-hidden="true" />
        {item.label}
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
                      Editing{' '}
                      <button className="text-button" onClick={library.manage}>
                        {library.name}
                      </button>
                      · Your defaults stay unchanged.
                    </>
                  ) : (
                    'Changes are saved automatically and apply from the next message.'
                  )}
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
              <UpdateConfiguration library={library} />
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
                  search={search}
                  controller={controller}
                  cloud={cloud}
                  webSearch={webSearch}
                  configurationCount={Object.keys(library.entries).length}
                  tokenStatus={tokenStatus.status}
                />
              )}
              {section === 'profiles' && <ConfigurationsPage library={library} config={config} />}
              {section === 'cloud' && <CloudSettings controller={cloud} />}
              {section === 'prompts' && (
                <SystemPromptsSettings confirm={props.confirm} entries={library.entries} />
              )}
              {section === 'file-recovery' && config.fileRecoveryAvailable && (
                <FileRecoverySettings />
              )}
              {section === 'chat-defaults' && (
                <ChatDefaults controller={controller} cloud={cloud} defaults={defaults} />
              )}
              {section === 'file-search' && (
                <FileSearchSettings
                  search={search}
                  hub={hub}
                  config={config}
                  accept={accept}
                  confirm={controller.confirm}
                  token={() => setSection('huggingface')}
                />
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
                  <div className="model-settings-block">
                    <HuggingFaceSettings tokenStatus={tokenStatus} />
                  </div>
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
                </>
              )}
              {section === 'server' && (
                <section id="model-server" className="model-settings-block">
                  <ServerSettings controller={controller} />
                </section>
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
          }}
        />
      )}
    </section>
  );
}
