import {
  Bot as BotIcon,
  Brain,
  BookOpen,
  CalendarClock,
  FileText,
  ShieldCheck,
  ScanEye,
} from 'lucide-react';
import type { Kind } from './domain';
export const icons = {
  custom: BotIcon,
  brain: Brain,
  paper: BookOpen,
  invoice: FileText,
  contract: CalendarClock,
  privacy: ScanEye,
  security: ShieldCheck,
};

const labels = {
  custom: 'Robot',
  brain: 'Brain',
  paper: 'Book',
  invoice: 'Document',
  contract: 'Calendar',
  privacy: 'Eye',
  security: 'Shield',
};
export function BotIconPicker({ value, choose }: { value: Kind; choose: (value: Kind) => void }) {
  return (
    <div className="bot-tools bot-icon-picker" role="group" aria-label="Bot icon">
      {(Object.keys(icons) as Kind[]).map((key) => {
        const Icon = icons[key];
        return (
          <button
            key={key}
            aria-label={labels[key]}
            title={labels[key]}
            aria-pressed={key === value}
            onClick={() => choose(key)}
          >
            <Icon size={20} />
          </button>
        );
      })}
    </div>
  );
}
