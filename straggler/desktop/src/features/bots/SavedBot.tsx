import type { ReactNode } from 'react';
import {
  Bot as BotIcon,
  Brain,
  BookOpen,
  CalendarClock,
  FileText,
  ShieldCheck,
  ScanEye,
  Folder,
  Paperclip,
  Clock,
  Info,
} from 'lucide-react';
import { frequency, type Bot } from './domain';
import type { BotCard, BotsState } from './useBots';

export const icons = {
  brain: Brain,
  paper: BookOpen,
  invoice: FileText,
  contract: CalendarClock,
  privacy: ScanEye,
  security: ShieldCheck,
};

export function SavedBot({
  card,
  state,
  controls,
  management,
}: {
  card: BotCard;
  state: BotsState;
  controls: (bot: Bot, card?: BotCard) => ReactNode;
  management: (bot: Bot) => ReactNode;
}) {
  const { job, select } = state;
  const { bot: b, status, notice } = card;
  const Icon = b.kind === 'custom' ? BotIcon : icons[b.kind];
  const busy = job?.id === b.id;
  return (
    <article className="saved-bot">
      <header>
        <button className="saved-bot-title" onClick={() => select(b.id)}>
          <Icon size={22} aria-hidden="true" />
          {b.name}
        </button>
        {!busy && (
          <span className="saved-bot-status" data-warning={!!b.issue || card.action === 'retry'}>
            {status}
          </span>
        )}
        {!busy && controls(b, card)}
      </header>
      <div>{b.task}</div>
      <div className="bot-meta">
        <span>
          {b.source?.folder ? <Folder size={15} /> : <Paperclip size={15} />}
          {b.source?.name || 'Choose files'}
        </span>
        <span>
          <Clock size={15} />
          {frequency(b.schedule)}
          {!!b.next && !card.scheduled && !busy && !b.stale && (
            <>
              {' '}
              · Next run{' '}
              {new Date(b.next).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </>
          )}
        </span>
      </div>
      {busy ? (
        controls(b)
      ) : (
        <>
          {notice && (
            <div className="saved-bot-notice">
              <Info size={15} />
              {notice}
            </div>
          )}
          {card.needsRun && job && <div>Available when the current run finishes.</div>}
        </>
      )}
      {b.rows.length > 0 && <strong className="saved-bot-summary">{card.summary}</strong>}
      <footer>
        {b.last > 0 && (
          <span>
            Last run ·{' '}
            {new Date(b.last).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </span>
        )}
        {management(b)}
      </footer>
    </article>
  );
}
