import Sources from '../websearch/Sources';
import type { WebSource } from '../../domain/webSearch';
import AttachmentSection from '../attachments/AttachmentSection';
import type { AttachmentController } from '../attachments/useAttachments';
import { X } from 'lucide-react';
import AssistantPresence from './AssistantPresence';
import type { PresenceState } from '../../domain/presence';
import type { GenerationMetrics, ProjectPassage } from '../../domain/types';
export default function PresencePanel({
  state,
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
  state: PresenceState;
  cloudProvider?: string;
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
      <AttachmentSection key={attachments.chatId} controller={attachments} />
      <Sources
        sources={sources}
        projectSources={projectSources}
        attachmentSources={attachmentSources}
        onProjectSource={onProjectSource}
        compact
      />
    </aside>
  );
}
