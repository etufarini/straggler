import { useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { countLabel } from '../../domain/text';
import { categories, type Category, type explore } from './topicSummary';
import './explore.css';

type Summary = ReturnType<typeof explore>;
type Topics = Summary['related'];

function weight(topics: Topics) {
  return topics.reduce((sum, topic) => sum + topic.files.length, 0);
}

// Bisect by membership count, splitting along the longer estimated side.
function tiles(
  topics: Topics,
  choose: (name: string) => void,
  aspect = 1.6,
  offset = 0,
): React.ReactNode {
  if (topics.length === 1) {
    const { name, files } = topics[0];
    return (
      <button
        className={'topic-tile tone-' + (offset % 4)}
        title={name}
        aria-label={name + ' · ' + countLabel(files.length, 'file')}
        onClick={() => choose(name)}
      >
        <span>{name}</span>
        <strong>{files.length}</strong>
      </button>
    );
  }
  const total = weight(topics);
  let split = 1;
  let left = topics[0].files.length;
  while (split < topics.length - 1 && 2 * left + topics[split].files.length < total)
    left += topics[split++].files.length;
  // A thin column would split even short words. Stack uneven groups instead.
  const horizontal = aspect >= 1 && Math.min(left, total - left) / total >= 0.25;
  return (
    <div className="topic-split" style={{ flexDirection: horizontal ? 'row' : 'column' }}>
      {[topics.slice(0, split), topics.slice(split)].map((part, i) => {
        const share = weight(part) / total;
        return (
          <div key={i} style={{ flex: share }}>
            {tiles(
              part,
              choose,
              horizontal ? aspect * share : aspect / share,
              offset + (i ? split : 0),
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Explore({
  summary,
  category,
  choose,
  narrow,
  drill,
  show,
}: {
  summary: Summary;
  category?: Category;
  choose: (name: string) => void;
  narrow: (category?: Category) => void;
  drill: boolean;
  show: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  function openTopic(name: string) {
    choose(name);
    heading.current?.focus();
  }
  const { matches, related, buckets } = summary;
  const total = buckets.Analyzed.length;
  const count = matches.length;
  return (
    <section className="topic-browser" aria-label="Explore topics">
      <div className="topic-heading">
        <h3 ref={heading} tabIndex={-1} aria-live="polite">
          {countLabel(count, 'file')} · {related.length} {drill ? 'related ' : ''}
          {related.length === 1 ? 'topic' : 'topics'}
        </h3>
        <button disabled={!count} onClick={show}>
          View {countLabel(count, 'file')} in List <ArrowRight size={15} />
        </button>
      </div>
      {!total ? (
        <p>
          No matching analyzed files. Check filters or open List for skipped, failed or excluded
          files.
        </p>
      ) : (
        <div className="topic-columns">
          <section>
            <h3>{drill ? 'Related topics' : 'Topics'}</h3>
            <p>
              {drill
                ? 'Select another topic to narrow the intersection.'
                : 'Files can appear in more than one topic.'}
            </p>
            {!related.length ? (
              <p>
                {drill ? 'No additional topics in this selection.' : 'No topics in this selection.'}
              </p>
            ) : drill ? (
              <div className="topic-bars">
                {related.map(({ name, files }) => (
                  <button
                    key={name}
                    onClick={() => openTopic(name)}
                    aria-label={name + ' · ' + files.length + ' shared'}
                  >
                    <span>{name}</span>
                    <strong>{files.length}</strong>
                    <i style={{ width: (100 * files.length) / count + '%' }} />
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="topic-map">{tiles(related.slice(0, 10), openTopic)}</div>
                {related.length > 10 && (
                  <details>
                    <summary>More topics ({related.length - 10})</summary>
                    <div className="topic-bars">
                      {related.slice(10).map(({ name, files }) => (
                        <button key={name} onClick={() => openTopic(name)}>
                          <span>{name}</span>
                          <strong>{files.length}</strong>
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </section>
          <section className="topic-coverage">
            <h3>Topic coverage</h3>
            <p>Each file counts once ({total} total).</p>
            <div className="topic-strip" aria-hidden="true">
              {categories.map((name, i) => (
                <i className={'tone-' + i} key={name} style={{ flex: buckets[name].length }} />
              ))}
            </div>
            {([...categories, 'Unconnected'] as const).map((name, i) => {
              const size = buckets[name].length;
              return (
                <button
                  key={name}
                  aria-pressed={category === name}
                  disabled={!size && category !== name}
                  onClick={() => narrow(category === name ? undefined : name)}
                >
                  {name !== 'Unconnected' && <i className={'tone-' + i} />}
                  <span>{name}</span>
                  <strong>{size}</strong>
                  <small>{Math.round((1000 * size) / total) / 10}%</small>
                </button>
              );
            })}
            <p>Unconnected files have topics but no visible links to other files in this run.</p>
          </section>
        </div>
      )}
    </section>
  );
}
