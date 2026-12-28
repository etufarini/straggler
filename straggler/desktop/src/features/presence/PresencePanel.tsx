import { SearchShortcut } from '../settings/FileSearchSettings';
import Sources from '../websearch/Sources';
import type { WebSource } from '../../domain/webSearch';
import AttachmentSection from '../attachments/AttachmentSection';
import type { AttachmentController } from '../attachments/useAttachments';
import { X } from 'lucide-react';
import AssistantPresence from './AssistantPresence';
import type { PresenceState } from '../../domain/presence';
import type { GenerationMetrics, ProjectPassage } from '../../domain/types';
export default function PresencePanel({
  search,
  openSearch,
  methods,
  state,
  content,
  sources = [],
  projectSources,
  attachmentSources,
  onProjectSource,
  metrics,
  expanded,
  overlay,
  onClose,
  attachments,
  cloudProvider,
}: {
  search: import('../settings/useFileSearch').SearchController;
  methods?: Partial<Record<'attachments' | 'project', 'Standard' | 'Enhanced'>>;
  openSearch: () => void;
  state: PresenceState;
  cloudProvider?: string;
  content?: string;
  sources?: WebSource[];
  projectSources?: ProjectPassage[];
  attachmentSources?: ProjectPassage[];
  onProjectSource: (source: ProjectPassage) => void;
  metrics?: GenerationMetrics;
  expanded: boolean;
  overlay: boolean;
  onClose: () => void;
  attachments: AttachmentController & {
    confirm: (value: import('../../domain/types').Confirmation) => void;
  };
}) {
  return (
    <aside
      id="chat-details"
      hidden={!expanded}
      className={overlay ? 'presence is-overlay' : 'presence'}
      aria-label="Assistant"
    >
      {overlay && (
        <button
          className="details-close"
          aria-label="Collapse assistant panel"
          aria-expanded={expanded}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      )}
      <AssistantPresence state={state} metrics={metrics} provider={cloudProvider} />
      {!!attachments.rows.length && <SearchShortcut search={search} open={openSearch} />}
      <AttachmentSection key={attachments.chatId} controller={attachments} />
      {methods?.project && <small>Project search · {methods.project}</small>}
      {methods?.attachments && <small>Attachment search · {methods.attachments}</small>}
      <Sources
        content={content}
        sources={sources}
        projectSources={projectSources}
        attachmentSources={attachmentSources}
        onProjectSource={onProjectSource}
        compact
      />
    </aside>
  );
}
