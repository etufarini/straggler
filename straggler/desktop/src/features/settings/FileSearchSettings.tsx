import { useState } from 'react';
import Select from '../../components/Select';
import { formatBytes } from '../../domain/huggingFace';
import { searchLabel } from '../../domain/fileSearch';
import type { SearchGroup, SearchSettings } from '../../domain/fileSearch';
import type { Configuration, Confirmation } from '../../domain/types';
import type { SearchController } from './useFileSearch';
import type { HuggingFaceController } from '../huggingface/useHuggingFace';
import HuggingFaceBrowser from '../huggingface/HuggingFaceBrowser';
import HubDownloads from '../huggingface/HubDownloads';

export function SearchShortcut({ search, open }: { search: SearchController; open: () => void }) {
  const { status, busy, run, error } = search;
  return (
    <div className="file-search-shortcut">
      <button className="text-button" onClick={open}>
        File search{status ? ' · ' + searchLabel(status) : ''}
      </button>
      {status?.settings.enhanced && ['stopped', 'error'].includes(status.phase) && (
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() => void run({ action: 'start' })}
        >
          Start embedding model
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export default function FileSearchSettings({
  search,
  config,
  hub,
  accept,
  token,
  confirm,
}: {
  search: SearchController;
  config: Configuration;
  hub: HuggingFaceController;
  accept: (c: Configuration) => void;
  token: () => void;
  confirm: (value: Confirmation) => void;
}) {
  const { status, run, busy, error } = search;
  const [draft, setDraft] = useState<SearchSettings>();
  const [downloads, setDownloads] = useState(false);
  if (!status) return <p role="status">{error || 'Reading file search settings…'}</p>;
  const settings = draft ?? status.settings;
  const running = ['loading', 'ready', 'stopping'].includes(status.phase);
  const models = config.models
    .filter((m) => !m.engram && !m.missingShard)
    .sort((a, b) => Number(!!b.embedding) - Number(!!a.embedding));
  const model = models.find((m) => m.path === settings.model);
  const changed = Object.keys(settings).some(
    (k) => settings[k as keyof SearchSettings] !== status.settings[k as keyof SearchSettings],
  );
  function manage(group: SearchGroup, action: 'clear' | 'rebuild') {
    const label = action === 'clear' ? 'Clear' : 'Rebuild';
    confirm({
      title: label + ' vectors for ' + group + '?',
      destructive: true,
      actionLabel: label,
      text: 'Saved vectors will be removed. Original files, chats and bot results are kept. Enhanced search recreates vectors on next use.',
      action: () => run({ action, group }),
    });
  }
  if (downloads)
    return (
      <>
        <button className="text-button" onClick={() => setDownloads(false)}>
          Back to File search
        </button>
        <HuggingFaceBrowser
          initialKind="Embedding"
          controller={hub}
          config={config}
          onConfigured={accept}
          onTokenSettings={token}
        />
        <HubDownloads controller={hub} />
      </>
    );
  return (
    <div className="file-search-settings">
      <section className="model-settings-block">
        <h2>Search method</h2>
        <p className="field-help">
          Standard finds words, phrases and identifiers. Enhanced also finds related ideas using a
          second local model. Each bot searches only its own references.
        </p>
        <div className="setting-field">
          <Select
            aria-label="Search method"
            disabled={running || busy}
            value={settings.enhanced ? 'Enhanced' : 'Standard'}
            options={['Standard', 'Enhanced'].map((value) => ({ value, label: value }))}
            onChange={(value) => setDraft({ ...settings, enhanced: value === 'Enhanced' })}
          />
        </div>
        <p role="status">In use · {searchLabel(status)}</p>
      </section>
      {(settings.enhanced || settings.model || running) && (
        <section className="model-settings-block">
          <h2>Embedding model · {status.phase}</h2>
          <div className="setting-field">
            <label htmlFor="embedding-model">Local GGUF</label>
            <Select
              id="embedding-model"
              aria-label="Embedding model"
              alwaysSearch
              disabled={running || busy}
              value={settings.model}
              options={[
                { value: '', label: 'Choose a model' },
                ...models.map((m) => ({
                  value: m.path,
                  label: m.label,
                  description: m.embedding
                    ? 'Embedding candidate'
                    : 'Unverified · Check model compatibility',
                })),
              ]}
              onChange={(model) => setDraft({ ...settings, model })}
            />
            {model?.sizeBytes != null && (
              <p className="field-help">File size · {formatBytes(model.sizeBytes)}</p>
            )}
            <button className="text-button" onClick={() => setDownloads(true)}>
              Download models…
            </button>
          </div>
          <div className="setting-field">
            <label htmlFor="embedding-device">Device</label>
            <Select
              id="embedding-device"
              aria-label="Embedding device"
              disabled={running || busy}
              value={settings.device}
              options={[
                { value: 'CPU', label: 'CPU' },
                ...config.devices
                  .filter((d) => d.name !== 'CPU')
                  .map((d) => ({ value: d.name, label: d.label || d.name })),
              ]}
              onChange={(device) => setDraft({ ...settings, device })}
            />
          </div>
          <p className="field-help">
            Start manually after opening Straggler. Stop to change the model or device. Chat keeps
            running. Standard stays available during indexing or if the model stops.
          </p>
        </section>
      )}
      <div className="file-search-actions">
        {changed ? (
          <>
            <button
              className="secondary-button"
              disabled={busy || (settings.enhanced && !model)}
              onClick={() => void run({ action: 'configure', settings })}
            >
              Save file search
            </button>
            <button className="text-button" onClick={() => setDraft(undefined)}>
              Discard
            </button>
          </>
        ) : running ? (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void run({ action: 'stop' })}
          >
            Stop embedding model
          </button>
        ) : (
          settings.model && (
            <button
              className="secondary-button"
              disabled={busy || !model}
              onClick={() => void run({ action: 'start' })}
            >
              Start embedding model
            </button>
          )
        )}
      </div>
      {(error || status.error) && <p role="alert">{error || status.error}</p>}
      <details>
        <summary>Search data</summary>
        <p className="field-help">
          Vectors stay on this computer. Temporary chats use memory only. Rebuilding takes place on
          next use.
        </p>
        {(['chats', 'projects', 'bots'] as const).map((group) => (
          <div key={group} className="file-search-actions">
            <strong>
              {group} · {formatBytes(status.sizes[group] ?? 0)}
            </strong>
            {(['clear', 'rebuild'] as const).map((action) => (
              <button
                key={action}
                className="text-button"
                disabled={busy || !status.sizes[group]}
                onClick={() => manage(group, action)}
              >
                {action === 'clear' ? 'Clear' : 'Rebuild'}
              </button>
            ))}
          </div>
        ))}
      </details>
    </div>
  );
}
