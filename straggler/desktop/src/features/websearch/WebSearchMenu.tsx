import { Globe } from 'lucide-react';
import { webSearchDisclosure } from '../../domain/webSearch';
import Popover from '../../components/Popover';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function WebSearchMenu({
  controller,
  newProjectChat = false,
}: {
  controller: WorkspaceController;
  newProjectChat?: boolean;
}) {
  const { webSearch: search } = controller;
  const on = newProjectChat ? !!search.activeProvider : controller.webSearchOn;
  const { status, provider, preferences, maxSearches, available } = search;
  const direct = provider?.id === 'direct';
  const firstEngines = ['keenable', 'parallel'];
  const offerBoth =
    direct &&
    !available &&
    preferences.directSearchEngines == null &&
    !preferences.directSearchParallel &&
    firstEngines.every((id) => status?.directEngines.some((engine) => engine.id === id));
  const linkedFiles =
    !newProjectChat && (controller.chat.localFiles || controller.fileTools.folder?.read);
  const title = available
    ? `${on ? 'Web search is on' : 'Turn on web search'} · ${provider?.name}`
    : direct
      ? 'Choose a web search engine'
      : `Web search needs a ${provider?.name ?? 'search service'} API key`;
  return (
    <Popover
      label="Web search"
      title={linkedFiles ? 'Web search is unavailable when using linked files' : title}
      pressed={on}
      className={`web-search-menu ${on ? 'is-on' : ''} ${!available ? 'is-unavailable' : ''}`}
      disabled={
        !controller.preferencesReady ||
        controller.chatOptionsDisabled ||
        search.busy ||
        (direct && !!search.engineError) ||
        (!newProjectChat && !!controller.currentProject?.archived) ||
        !status ||
        linkedFiles
      }
      containFocus
      heading={available ? `Search with ${provider?.name}` : title}
      trigger={
        <>
          <Globe size={14} />
          <span>Web search</span>
          {on && <span className="chip-value">On</span>}
        </>
      }
      onTrigger={() => {
        if (!available || !search.noticeSeen) return true;
        void search.setEnabled(!on);
        return false;
      }}
    >
      {(close) => (
        <>
          {!available && !offerBoth ? (
            <p>
              {direct
                ? 'Enable Keenable or Parallel in Settings to use web search without a key.'
                : `${provider?.planDescription ?? ''} You add the key once, in Settings.`}
            </p>
          ) : (
            <>
              {provider && (
                <p>
                  {webSearchDisclosure(
                    provider,
                    offerBoth ? { ...preferences, directSearchEngines: firstEngines } : preferences,
                    status?.directEngines,
                  )}
                </p>
              )}
              <p>
                Queries can include conversation details. Up to {maxSearches} searches per message,{' '}
                {provider?.searchCostDescription}.
              </p>
              <p>
                Web search stays on across chats and restarts until you turn it off. This includes
                projects and temporary chats.
              </p>
            </>
          )}
          {search.error && <p role="status">{search.error}</p>}
          <div className="row-actions">
            <button type="button" onClick={close}>
              Not now
            </button>
            <button
              type="button"
              disabled={search.busy || !provider}
              onClick={async () => {
                if (!available) {
                  close();
                  controller.reviewSettings(
                    'websearch',
                    direct ? 'direct-search-engines' : 'web-search-key',
                  );
                  return;
                }
                if (await search.setEnabled(true)) close();
              }}
            >
              {available ? 'Got it' : direct ? 'Choose search engines' : 'Add API key'}
            </button>
            {offerBoth && (
              <button
                type="button"
                disabled={search.busy}
                onClick={async () => {
                  if (await search.setEnabled(true, firstEngines)) close();
                }}
              >
                Use both
              </button>
            )}
          </div>
        </>
      )}
    </Popover>
  );
}
