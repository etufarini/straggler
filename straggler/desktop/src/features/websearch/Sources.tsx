import { useMemo, type ReactNode } from 'react';
import { citedSources } from '../../domain/citations';
import { passageLocation, type ProjectPassage } from '../../domain/types';
import type { WebSource } from '../../domain/webSearch';
import WebLink from './WebLink';

const noFiles: ProjectPassage[] = [];
const noWeb: WebSource[] = [];
type Source = WebSource | ProjectPassage;
function marker(source: Source) {
  return ('fileId' in source ? (source.projectId ? 'P' : 'A') : '') + source.n;
}
function amount(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's');
}

export default function Sources({
  children,
  content = '',
  sources = noWeb,
  projectSources = noFiles,
  attachmentSources = noFiles,
  onProjectSource,
  compact = false,
}: {
  children?: ReactNode;
  content?: string;
  sources?: WebSource[];
  projectSources?: ProjectPassage[];
  attachmentSources?: ProjectPassage[];
  onProjectSource?: (source: ProjectPassage) => void;
  compact?: boolean;
}) {
  const files = [...projectSources, ...attachmentSources];
  const cited = useMemo(
    () => citedSources(content, sources, projectSources, attachmentSources),
    [content, sources, projectSources, attachmentSources],
  );
  const groups = new Map<string, Source[]>();
  for (const source of [...files, ...sources]) {
    const key =
      'fileId' in source ? marker(source)[0] + ':' + source.fileId : 'web:' + source.domain;
    const group = groups.get(key) ?? [];
    group.push(source);
    groups.set(key, group);
  }
  const websites = new Set(sources.map((s) => s.domain)).size;
  const documents = groups.size - websites;
  const summary = [
    documents && amount(documents, 'document'),
    websites && amount(websites, 'website'),
  ]
    .filter(Boolean)
    .join(' · ');
  function entries(group: Source[]) {
    return (
      <ol className="web-source-list">
        {group.map((source) => (
          <li key={marker(source)}>
            <span className="source-number">{cited.get(marker(source)) ?? '·'}</span>
            {'fileId' in source ? (
              <button
                type="button"
                className="text-button project-source-link"
                aria-label={source.name + ' · ' + passageLocation(source)}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  onProjectSource?.(source);
                }}
              >
                {compact && source.name + ' · '}
                {passageLocation(source)}
                {!compact && referenced(source) && (
                  <small className="source-excerpt">{source.text}</small>
                )}
              </button>
            ) : (
              <span>
                <WebLink url={source.url}>{source.title}</WebLink>
                {source.published_at && <small>{source.published_at}</small>}
              </span>
            )}
          </li>
        ))}
      </ol>
    );
  }
  const referenced = (s: Source) => cited.has(marker(s));
  const ordered = [...groups.entries()].sort(
    (a, b) => Number(b[1].some(referenced)) - Number(a[1].some(referenced)),
  );
  return (
    <section
      className={compact ? 'presence-section web-sources-panel' : 'message-sources'}
      aria-label={compact ? 'Latest response sources' : 'Sources'}
    >
      {groups.size ? (
        <details className="source-groups">
          <summary>
            {cited.size ? 'Sources' : 'Consulted'} · {summary}
          </summary>
          {children}
          {ordered.map(([key, group]) => {
            const first = group[0];
            const used = group
              .filter(referenced)
              .sort((a, b) => cited.get(marker(a))! - cited.get(marker(b))!);
            const other = group.filter((s) => !referenced(s));
            return (
              <div key={key} className="source-group">
                <strong>{'fileId' in first ? first.name : first.domain}</strong>
                {'fileId' in first && <small> · {amount(group.length, 'passage')}</small>}
                {used.length > 0 && (
                  <>
                    <small> · Cited</small>
                    {entries(used)}
                  </>
                )}
                {other.length > 0 &&
                  (used.length || other.length > 3 ? (
                    <details>
                      <summary>
                        {other.length} {used.length ? 'additional' : 'consulted'}{' '}
                        {other.length === 1 ? 'result' : 'results'}
                      </summary>
                      {entries(other)}
                    </details>
                  ) : (
                    entries(other)
                  ))}
              </div>
            );
          })}
        </details>
      ) : (
        <p className="presence-empty">Web search sources appear here.</p>
      )}
    </section>
  );
}
