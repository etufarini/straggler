import { Globe } from 'lucide-react';
import { DIRECT_SEARCH_NOTICE_VERSION, webSearchDisclosure } from '../../domain/webSearch';
import Popover from '../../components/Popover';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function WebSearchMenu({ controller }: { controller: WorkspaceController }) {
  const { webSearch: search, webSearchOn: on, disableWebSearch } = controller;
  const { status, provider, preferences, maxSearches, available } = search;
  const direct = provider?.id === 'direct';
  const noticeSeen = direct
    ? (preferences.directSearchNoticeVersion ?? 0) >= DIRECT_SEARCH_NOTICE_VERSION
    : preferences.webSearchNoticeSeen;
  const linkedFiles = controller.chat.localFiles || controller.fileTools.folder?.read;
  const title = available
    ? `${on ? 'Web search is on' : 'Turn on web search'} for this message · ${provider?.name}`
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
        controller.chatOptionsDisabled ||
        search.busy ||
        (direct && !!search.engineError) ||
        !!controller.currentProject?.archived ||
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
        if (!available) return true;
        if (on) {
          disableWebSearch();
          return false;
        }
        if (!noticeSeen) return true;
        if (provider) controller.enableWebSearch(provider.id);
        return false;
      }}
    >
      {(close) =>
        !available ? (
          <>
            <p>
              {direct
                ? 'Enable Keenable or Parallel in Settings to use web search without a key.'
                : `${provider?.planDescription ?? ''} You add the key once, in Settings.`}
            </p>
            {search.error && <p role="status">{search.error}</p>}
            <div className="row-actions">
              <button type="button" onClick={close}>
                Not now
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  controller.reviewSettings(
                    'websearch',
                    direct ? 'direct-search-engines' : 'web-search-key',
                  );
                }}
              >
                {direct ? 'Choose search engines' : 'Add API key'}
              </button>
            </div>
          </>
        ) : (
          <>
            {provider && <p>{webSearchDisclosure(provider, preferences, status?.directEngines)}</p>}
            <p>
              Queries can include details from the conversation. Up to {maxSearches} searches,{' '}
              {provider?.searchCostDescription}. Turns off after you send.
            </p>
            {search.error && <p role="status">{search.error}</p>}
            <div className="row-actions">
              <button type="button" onClick={close}>
                Not now
              </button>
              <button
                type="button"
                disabled={search.busy || !provider}
                onClick={async () => {
                  if (!provider) return;
                  try {
                    await search.acknowledge(provider.id);
                  } catch {
                    return;
                  }
                  controller.enableWebSearch(provider.id);
                  close();
                }}
              >
                Got it
              </button>
            </div>
          </>
        )
      }
    </Popover>
  );
}
