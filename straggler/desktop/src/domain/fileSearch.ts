export type SearchGroup = 'chats' | 'projects' | 'bots';
export type SearchSettings = { enhanced: boolean; model: string; device: string };
export type SearchStatus = {
  settings: SearchSettings;
  phase: string;
  indexing: boolean;
  error: string | null;
  sizes: Partial<Record<SearchGroup, number>>;
};
export type SearchRequest =
  | { action: 'status' | 'start' | 'stop' }
  | { action: 'configure'; settings: SearchSettings }
  | { action: 'clear' | 'rebuild'; group: SearchGroup };

export function searchLabel(status: SearchStatus) {
  if (!status.settings.enhanced) return 'Standard';
  if (status.indexing) return 'Standard · Indexing…';
  if (status.error) return 'Standard · Check File search';
  return status.phase === 'ready'
    ? 'Enhanced'
    : status.phase === 'loading'
      ? 'Standard · Loading…'
      : 'Standard · Embedding stopped';
}
