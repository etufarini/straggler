import { useState } from 'react';
import { Check, Ellipsis } from 'lucide-react';
import { countLabel } from '../../domain/text';
import Select from '../../components/Select';
import { RenameGroup } from './RenameGroup';
import type { Bot } from './domain';
import { tagKey } from './network';
import { categories, type Category, type explore } from './topicSummary';
import './explore.css';

type Props = {
  bot: Bot;
  summary: ReturnType<typeof explore>;
  groups: string[];
  topics: string[];
  category?: Category;
  toggle: (name: string) => void;
  narrow: (category?: Category) => void;
  rename: (from: string, into: string, count: number) => Promise<void>;
  merge: (from: string, into: string) => void;
  running: boolean;
};

export function ExploreSearch({
  label,
  value,
  search,
}: {
  label: string;
  value: string;
  search: (value: string) => void;
}) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={label + '…'}
      value={value}
      onChange={(event) => search(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !value || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        search('');
      }}
    />
  );
}

export function Explore({
  bot,
  summary,
  groups,
  topics,
  category,
  toggle,
  narrow,
  rename,
  merge,
  running,
}: Props) {
  const [query, search] = useState('');
  const [manage, setManage] = useState('');
  const { buckets, options, matches } = summary;
  const total = buckets.Analyzed.length;
  const visible = options.filter(({ name }) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const editable = bot.kind !== 'privacy' && !running && !bot.stale;
  return (
    <aside className="topic-browser" aria-label="Topics">
      <h3>
        Topics <span>{options.length}</span>
      </h3>
      {(options.length > 10 || query) && (
        <ExploreSearch label="Find a topic" value={query} search={search} />
      )}
      <div className="topic-options">
        {!visible.length && <p>No matching topics</p>}
        {visible.map(({ name, count }) => {
          const active = topics.some((topic) => tagKey(topic) === tagKey(name));
          const expanded = manage === name;
          return (
            <div key={tagKey(name)}>
              <div className="topic-row">
                <button
                  className="topic-choice"
                  aria-pressed={active}
                  disabled={!count && !active}
                  aria-label={name + ' · ' + countLabel(count, 'file')}
                  onClick={() => toggle(name)}
                >
                  {active && <Check size={15} />}
                  <span>{name}</span>
                  <strong>{count}</strong>
                  <i
                    style={{ width: (matches.length ? (100 * count) / matches.length : 0) + '%' }}
                  />
                </button>
                {editable && (
                  <button
                    className="topic-more"
                    aria-label={'Manage ' + name}
                    aria-expanded={expanded}
                    onClick={() => setManage(expanded ? '' : name)}
                  >
                    <Ellipsis size={16} />
                  </button>
                )}
              </div>
              {expanded && editable && (
                <div className="topic-management">
                  <RenameGroup
                    bot={bot}
                    name={name}
                    rename={async (into, count) => {
                      await rename(name, into, count);
                      setManage('');
                    }}
                  />
                  {groups.length > 1 && (
                    <Select
                      aria-label="Merge selected tag into"
                      value=""
                      searchPlaceholder="Find a tag"
                      onChange={(into) => merge(name, into)}
                      options={[
                        { value: '', label: 'Merge tag into…', disabled: true },
                        ...groups
                          .filter((group) => tagKey(group) !== tagKey(name))
                          .map((group) => ({ value: group, label: group })),
                      ]}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <details className="topic-coverage">
        <summary>Topic coverage</summary>
        <p>{total} analyzed · counted once per file</p>
        <div className="topic-strip" aria-hidden="true">
          {categories.map((name, i) => (
            <i key={name} className={'tone-' + i} style={{ flex: buckets[name].length }} />
          ))}
        </div>
        {([...categories, 'Unconnected', 'Analyzed'] as const).map((name, i) => {
          const size = buckets[name].length;
          return (
            <button
              key={name}
              aria-pressed={category === name}
              disabled={!size && category !== name}
              onClick={() => narrow(category === name ? undefined : name)}
            >
              {i < categories.length && <i className={'tone-' + i} />}
              <span>{name}</span>
              <strong>{size}</strong>
              <small>{total ? Math.round((1000 * size) / total) / 10 : 0}%</small>
            </button>
          );
        })}
        <p>Unconnected files have topics but no visible links to other files in this run.</p>
      </details>
    </aside>
  );
}
