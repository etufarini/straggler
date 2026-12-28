import StatusChip from '../../components/StatusChip';
import usePagePrimaryAction from '../../app/usePagePrimaryAction';
import Select from '../../components/Select';
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import Feedback from '../../components/Feedback';
import { openWebUrl } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import { searchEngineName, webSearchError } from '../../domain/webSearch';
import type { WebSearchController } from './useWebSearch';

export default function WebSearchSettings({
  controller,
  onPrimaryActionChange,
}: {
  controller: WebSearchController;
  onPrimaryActionChange: (active: boolean) => void;
}) {
  const { status, provider, busy, maxSearches, onPreferences, refresh } = controller;
  const keyService = status?.providers.find((service) => service.signupUrl);
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [linkError, setLinkError] = useState('');
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const canSaveKey = !busy && !refreshingUsage && !!key.trim() && !!keyService;
  usePagePrimaryAction(canSaveKey, onPrimaryActionChange);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function refreshUsage() {
    setRefreshingUsage(true);
    try {
      await refresh(true);
    } finally {
      setRefreshingUsage(false);
    }
  }
  async function save(remove: boolean) {
    setMessage('');
    if (await controller.saveKey(remove ? null : key.trim())) {
      setKey('');
      setMessage(
        remove
          ? 'Key removed from the system keychain.'
          : 'Key verified and saved in the system keychain.',
      );
    }
  }
  const quota = status?.quota;
  const percentage = quota?.limit ? (quota.used / quota.limit) * 100 : 0;
  const error = controller.error || status?.error || linkError;
  const usageError = status?.errorKind;
  const catalog = status?.directEngines ?? [];
  const canChooseService = !!status && status.providers.length > 1;
  const engines = controller.engines;
  const [firstEngine, ...fallbacks] = engines;
  const names = (id: string) => searchEngineName(id, catalog);
  return (
    <>
      <p className="field-help">
        Web search stays on across chats and restarts until you turn it off in the composer. Queries
        can include conversation details. Changing the active service or its search engines turns
        search off.
      </p>
      <section className="web-search-settings-group" aria-labelledby="web-search-service">
        <h3 id="web-search-service">Service</h3>
        <div className="setting-field">
          {canChooseService ? (
            <Select
              aria-label="Search service"
              value={status.selected}
              options={status.providers.map((provider) => ({
                value: provider.id,
                label: provider.name,
                description: provider.signupUrl
                  ? status.saved
                    ? 'Key saved'
                    : 'Add a key below'
                  : 'No API key required',
                disabled: !!provider.signupUrl && !status.saved,
              }))}
              disabled={busy || refreshingUsage}
              onChange={(value) => void controller.selectProvider(value)}
            />
          ) : (
            <span>{provider?.name ?? 'Loading service…'}</span>
          )}
          {provider?.planDescription && <small>{provider.planDescription}</small>}
        </div>
        <fieldset className="choice-group" aria-describedby="search-limit-help">
          <legend>Searches per message</legend>
          <div className="segmented">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n}>
                <input
                  type="radio"
                  name="web-search-limit"
                  value={n}
                  checked={maxSearches === n}
                  onChange={() => onPreferences({ webSearchMaxSearches: n })}
                />
                <span>
                  {n}
                  {n === 3 && <small>Default</small>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="field-help" id="search-limit-help">
          Maximum searches per message.
          {status?.selected === 'direct' &&
            ' Direct search counts a query and its fallback engines as one search.'}
          {status?.selected === 'tavily' && ' Tavily uses credits for uncached searches.'}
        </p>
      </section>
      {catalog.length > 0 && (
        <section className="web-search-settings-group" aria-labelledby="direct-search-engines">
          <div className="settings-note-group">
            <h3 id="direct-search-engines" tabIndex={-1}>
              Direct search engines
            </h3>
            <p className="field-help">
              Enable the engines that can receive your search queries. No account or API key is
              required. Anonymous searches can be rate limited.
            </p>
          </div>
          <div className="web-search-engine-list">
            {catalog.map(({ id, name }) => (
              <div className="setting-switch" key={id}>
                <label htmlFor={`web-search-engine-${id}`}>Use {name}</label>
                <button
                  type="button"
                  className="toggle-switch"
                  id={`web-search-engine-${id}`}
                  role="switch"
                  aria-checked={engines.includes(id)}
                  disabled={busy}
                  onClick={() =>
                    void controller.saveDirectEngines(
                      engines.includes(id)
                        ? engines.filter((engine) => engine !== id)
                        : [...engines, id],
                    )
                  }
                />
              </div>
            ))}
          </div>
          {firstEngine ? (
            <label className="setting-field">
              <span>Search first with</span>
              <Select
                aria-label="Search first with"
                value={firstEngine}
                options={engines.map((id) => ({ value: id, label: names(id) }))}
                disabled={busy || engines.length === 1}
                onChange={(id) =>
                  void controller.saveDirectEngines([
                    id,
                    ...engines.filter((engine) => engine !== id),
                  ])
                }
              />
              {fallbacks.length > 0 && (
                <small>Then {fallbacks.map(names).join(', then ')} if needed.</small>
              )}
            </label>
          ) : (
            <p className="field-help">Enable an engine to use Direct search.</p>
          )}
          {controller.engineError && (
            <Feedback title="Could not save search engines" severity="warning">
              {controller.engineError}
            </Feedback>
          )}
        </section>
      )}
      {keyService && (
        <section className="web-search-settings-group" aria-labelledby="web-search-connection">
          <div className="web-search-settings-heading">
            <h3 id="web-search-connection">{keyService.name} connection</h3>
            <StatusChip
              live
              tone={status?.error ? 'attention' : status?.saved ? 'positive' : 'neutral'}
            >
              {status?.saved ? 'Key saved' : status?.error ? 'Couldn’t check key' : 'No key saved.'}
            </StatusChip>
          </div>
          <label className="setting-field">
            <span>{keyService.name} API key</span>
            <input
              aria-label={`${keyService.name} API key`}
              id="web-search-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={keyService.keyPlaceholder ?? undefined}
              value={key}
              onChange={(event) => setKey(event.target.value)}
              disabled={busy}
            />
            <small>Stored only in the system keychain and never shown again.</small>
          </label>
          <div className="row-actions">
            <button
              type="button"
              disabled={!keyService.signupUrl}
              onClick={() => {
                if (keyService.signupUrl)
                  void openWebUrl(keyService.signupUrl).catch((failure) =>
                    setLinkError(errorDetail(failure).message),
                  );
              }}
            >
              Get a free key <ExternalLink size={12} />
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={!canSaveKey}
              onClick={() => void save(false)}
            >
              {busy ? 'Verifying…' : 'Save and verify'}
            </button>
            <button
              type="button"
              disabled={busy || refreshingUsage || !status?.saved}
              onClick={() => void save(true)}
            >
              Remove key
            </button>
          </div>
          {error && (
            <Feedback title={webSearchError(error, keyService.name)}>
              {webSearchError(error, keyService.name)} The saved key is kept if verification fails.
            </Feedback>
          )}
          {message && (
            <p className="success-message" role="status">
              {message}
            </p>
          )}
          {(status?.saved || status?.error) && (
            <>
              <div className="web-search-settings-heading">
                <h3>Usage this month</h3>
                <button
                  type="button"
                  disabled={busy || refreshingUsage}
                  onClick={() => void refreshUsage()}
                >
                  {refreshingUsage ? 'Refreshing usage…' : 'Refresh usage'}
                </button>
              </div>
              {usageError && (
                <Feedback title={webSearchError(usageError, keyService.name)} severity="warning">
                  {quota && 'Showing the last available usage total.'}
                </Feedback>
              )}
              {quota ? (
                <>
                  {quota.limit !== null && (
                    <meter
                      className={`web-usage ${percentage >= 100 ? 'is-full' : percentage >= 80 ? 'is-high' : ''}`}
                      low={(quota.limit || 1) * 0.8}
                      high={(quota.limit || 1) * 0.99}
                      optimum={0}
                      min={0}
                      max={quota.limit || 1}
                      value={quota.used}
                      aria-label="Credits used this month"
                    />
                  )}
                  <p>
                    {quota.used.toLocaleString('en-US')}
                    {quota.limit !== null ? ` of ${quota.limit.toLocaleString('en-US')}` : ''}{' '}
                    credits used
                    {quota.resets_on
                      ? ` · resets ${quota.resets_on}`
                      : ' · renewal date unavailable'}
                  </p>
                  {percentage >= 80 && (
                    <p role="status" className="field-help">
                      {percentage >= 100
                        ? 'Monthly credits are used up.'
                        : '80% of this month’s credits used.'}
                    </p>
                  )}
                </>
              ) : (
                <p className="field-help">
                  Usage is unavailable. You can still use the local model.
                </p>
              )}
            </>
          )}
          <p className="field-help">
            Free: pages read on this computer and repeated searches within 15 minutes. The service
            may charge when a page can’t be read locally.
          </p>
        </section>
      )}
    </>
  );
}
