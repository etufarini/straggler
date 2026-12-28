export type SearchGroup = 'chats' | 'projects' | 'bots';
export type SearchSettings = {
  startWithChat?: boolean;
  enhanced: boolean;
  model: string;
  device: string;
};
export type SearchStatus = {
  settings: SearchSettings;
  phase: string;
  indexing: boolean;
  lastFallback?: boolean;
  error: string | null;
  sizes: Partial<Record<SearchGroup, number>>;
};
export type SearchRequest =
  | { action: 'status' | 'start' | 'stop' }
  | { action: 'configure'; settings: SearchSettings }
  | { action: 'clear'; group: SearchGroup };

export function searchLabel(status: SearchStatus) {
  if (!status.settings.enhanced) return 'Standard';
  if (status.indexing) return 'Preparing index… · Standard available';
  if (status.error) return 'Standard · Check File search';
  if (status.lastFallback && status.phase === 'ready')
    return 'Enhanced · Last lookup used Standard';
  return status.phase === 'ready'
    ? 'Enhanced'
    : status.phase === 'loading'
      ? 'Standard · Loading…'
      : 'Standard · Embedding stopped';
}
