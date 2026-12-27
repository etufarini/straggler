import { useState } from 'react';
import { reportLayout } from './report';
import { TriangleAlert, BookOpen, Network, Sparkles } from 'lucide-react';
import type { Bot, ReportItem, Row } from './domain';
import { countLabel } from '../../domain/text';

type Props = {
  bot: Bot;
  isolated: Row[];
  canRun: boolean;
  refreshing: boolean;
  refresh: () => void;
  open: (row: Row) => void;
  graph: (topic: string) => void;
};

function Sources({
  item,
  byId,
  open,
}: Pick<Props, 'open'> & { item: ReportItem; byId: Map<string, Row> }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="report-sources" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{countLabel(item.sources.length, 'source')}</summary>
      {expanded &&
        item.sources.map((id) => {
          const row = byId.get(id);
          if (!row) return null;
          return (
            <div key={id}>
              <button onClick={() => open(row)}>
                <BookOpen size={14} />
                {row.name}
              </button>
              {row.quote && <blockquote>{row.quote}</blockquote>}
              <small>{[row.location, row.reason].filter(Boolean).join(' · ')}</small>
            </div>
          );
        })}
    </details>
  );
}

export function Overview({ bot, isolated, canRun, refreshing, refresh, open, graph }: Props) {
  const { report, overview } = bot;
  const { groups, coverage } = reportLayout(bot);
  const byId = new Map(bot.rows.map((row) => [row.id, row]));
  const doubts = bot.rows.filter((row) => row.status === 'Needs review' && !row.failure);
  const topics = overview?.topics ?? [];
  function sources(item: ReportItem) {
    return <Sources item={item} byId={byId} open={open} />;
  }
  function facts(title: string, items: ReportItem[]) {
    if (!items.length) return null;
    return (
      <section>
        <h3>{title}</h3>
        {items.map((item, i) => (
          <div className="report-fact" key={i}>
            <span>{item.label}</span>
            {sources(item)}
          </div>
        ))}
      </section>
    );
  }
  function topic(item: ReportItem) {
    return (
      <div className="report-topic" key={item.label}>
        <div>
          <span>{item.label}</span>
          {sources(item)}
        </div>
        {item.sources.length > 1 && bot.kind !== 'privacy' && (
          <button
            aria-label={'Explore ' + item.label + ' in Graph'}
            title="Explore in Graph"
            onClick={() => graph(item.label)}
          >
            <Network size={16} />
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="bot-report">
      <div>
        {bot.kind !== 'privacy' && (
          <section className="report-summary">
            {!bot.stale && <div className="report-coverage">{coverage}</div>}
            {!groups.length && (
              <h3>
                <Sparkles size={17} /> Summary
              </h3>
            )}
            {bot.stale ? (
              <p>
                These results belong to the previous task. Refresh all files to update the report.
              </p>
            ) : report?.queued || refreshing ? (
              <p>
                {report?.queued
                  ? 'Report update queued. You can continue merging tags.'
                  : 'Preparing a new summary…'}
              </p>
            ) : report?.pending ? (
              <>
                <p>
                  The summary is incomplete. You can build it from saved results without scanning
                  the files again.
                </p>
                <button disabled={!canRun} onClick={refresh}>
                  Build report
                </button>
                {!canRun && (
                  <small>Start a local model and wait for any active run to finish.</small>
                )}
              </>
            ) : !groups.length ? (
              <p>No supported passages available for a summary.</p>
            ) : (
              <>
                {groups.map(({ section, title, items }) => (
                  <div
                    key={section}
                    className={section === 'Conflict' ? 'report-conflicts' : undefined}
                  >
                    <h3>
                      {section === 'Summary' && <Sparkles size={17} />}
                      {section === 'Conflict' && <TriangleAlert size={17} />}
                      {title}
                    </h3>
                    {items.map((item) => (
                      <div key={item.label} className="report-entry">
                        <p>{item.label}</p>
                        {sources(item)}
                      </div>
                    ))}
                  </div>
                ))}
                <small>Check the supporting passages before relying on conclusions.</small>
              </>
            )}
          </section>
        )}
        {facts(
          bot.kind === 'invoice' ? 'Invoice totals and suppliers' : 'Deadlines and notice terms',
          overview?.facts ?? [],
        )}
        {facts(
          'Needs your attention',
          doubts.map((r) => ({ label: r.reason || r.name, sources: [r.id] })),
        )}
        {facts('Shared topics', overview?.connections ?? [])}
        {bot.kind !== 'privacy' && isolated.length > 0 && (
          <section>
            <h3>Outside the connected graph</h3>
            <details>
              <summary>{countLabel(isolated.length, 'file')}</summary>
              {isolated.map((r) => (
                <div key={r.id}>
                  <button onClick={() => open(r)}>{r.name}</button>
                  <p>{r.answer || r.groups.join(', ')}</p>
                </div>
              ))}
            </details>
          </section>
        )}
      </div>
      {!!topics.length && (
        <section className="report-topics">
          <h3>{bot.kind === 'privacy' ? 'Masked categories' : 'Topics'}</h3>
          {topics.slice(0, 8).map(topic)}
          {topics.length > 8 && (
            <details>
              <summary>Show {topics.length - 8} more</summary>
              {topics.slice(8).map(topic)}
            </details>
          )}
        </section>
      )}
    </div>
  );
}
