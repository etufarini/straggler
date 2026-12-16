import { createContext, useContext } from 'react';
import type { Settings } from '../../domain/types';
import { fileName } from '../../domain/types';

export const ChangedSettingsContext = createContext<{
  draft: Settings;
  saved: Partial<Settings>;
} | null>(null);

export default function ChangedSetting({ field }: { field?: keyof Settings }) {
  const values = useContext(ChangedSettingsContext);
  if (!values || !field) return null;
  const previous = values.saved[field];
  if (previous === undefined || previous === values.draft[field]) return null;
  const display = ['model', 'engram_file', 'chat_template_file', 'mtp_file'].includes(field)
    ? fileName(previous)
    : previous;
  return (
    <small className="changed-setting" role="note">
      Changed · was {display || 'empty'}
    </small>
  );
}
