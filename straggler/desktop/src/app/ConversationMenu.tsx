import {
  Tag,
  Copy,
  ListChecks,
  Download,
  FolderInput,
  FolderOutput,
  Trash2,
  Star,
  Pencil,
  FileArchive,
  FileJson,
  FileText,
} from 'lucide-react';
import ActionMenu, { controlSlug } from '../components/ActionMenu';
import type { ActionMenuItem } from '../components/ActionMenu';
import { summarizeMessagesLabel } from '../domain/compaction';
import type { ConversationExportKind } from '../domain/conversationExport';
import type { Conversation } from '../domain/types';

export default function ConversationMenu({
  conversation,
  disabled = false,
  readOnly = false,
  actionBusyReason,
  metadataBusyReason,
  controlId,
  onSelect,
  onStar,
  onRename,
  onDelete,
  onTags,
  onDuplicate,
  onExport,
  onMove,
  onRemove,
  onCompact,
  compactReason,
}: {
  conversation: Conversation;
  disabled?: boolean;
  readOnly?: boolean;
  actionBusyReason?: string;
  metadataBusyReason?: string;
  controlId?: string;
  onSelect: () => void;
  onStar: () => void;
  onRename: () => void;
  onDelete: () => void;
  onTags: () => void;
  onDuplicate: () => void;
  onExport: (kind: ConversationExportKind) => void;
  onMove: () => void;
  onRemove: () => void;
  onCompact: () => void;
  compactReason?: string;
}) {
  const hasReasoning = conversation.messages.some(
    (message) => message.role === 'assistant' && !!message.reasoning,
  );
  const mutationReason = readOnly ? 'Restore the project to change this chat.' : actionBusyReason;
  const metadataReason = mutationReason || metadataBusyReason;
  const items: ActionMenuItem[] = [
    {
      label: conversation.starred ? 'Unstar' : 'Star',
      controlId: 'button-star-chat',
      icon: <Star size={15} />,
      disabled: !!metadataReason,
      disabledReason: metadataReason,
      onSelect: onStar,
    },
    {
      label: 'Rename',
      controlId: 'button-rename-chat',
      icon: <Pencil size={15} />,
      disabled: !!metadataReason,
      disabledReason: metadataReason,
      onSelect: onRename,
    },
    { label: 'Select', icon: <ListChecks size={15} />, controlId: 'button-select-chat', onSelect },
    {
      label: 'Export',
      controlId: 'menu-export-chat',
      separatorBefore: true,
      icon: <Download size={15} />,
      submenu: [
        {
          label: 'JSON…',
          controlId: 'button-export-chat',
          icon: <FileJson size={15} />,
          onSelect: () => onExport('json'),
        },
        {
          label: 'JSON with reasoning…',
          controlId: 'button-export-with-reasoning',
          icon: <FileJson size={15} />,
          disabled: !hasReasoning,
          disabledReason: !hasReasoning ? 'This chat contains no reasoning.' : undefined,
          onSelect: () => onExport('json-with-reasoning'),
        },
        {
          label: 'Markdown transcript…',
          controlId: 'button-export-markdown',
          icon: <FileText size={15} />,
          onSelect: () => onExport('markdown'),
        },
      ],
    },
    {
      label: 'Tags…',
      icon: <Tag size={15} />,
      controlId: 'button-tags-chat',
      disabled: !!metadataReason,
      disabledReason: metadataReason,
      onSelect: onTags,
    },
    {
      label: 'Duplicate',
      icon: <Copy size={15} />,
      controlId: 'button-duplicate-chat',
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onDuplicate,
    },
    {
      label: conversation.projectId ? 'Move to another project…' : 'Move to project…',
      controlId: 'button-move-to-project',
      icon: <FolderInput size={15} />,
      separatorBefore: true,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onMove,
    },
  ];
  if (conversation.projectId) {
    items.push({
      label: 'Remove from project',
      controlId: 'button-remove-from-project',
      icon: <FolderOutput size={15} />,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onRemove,
    });
  }
  items.push(
    {
      label: summarizeMessagesLabel(conversation.summary),
      controlId: 'button-compact-chat',
      icon: <FileArchive size={15} />,
      separatorBefore: true,
      disabled: !!(mutationReason || compactReason),
      disabledReason: compactReason || mutationReason,
      onSelect: onCompact,
    },
    {
      label: 'Delete',
      ariaLabel: `Delete ${conversation.title}`,
      controlId: `button-delete-${controlSlug(conversation.title)}`,
      icon: <Trash2 size={15} />,
      separatorBefore: true,
      destructive: true,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onDelete,
    },
  );
  return (
    <ActionMenu
      label={`Options for ${conversation.title}`}
      title="Chat options"
      controlId={controlId ?? `button-options-for-${controlSlug(conversation.title)}`}
      disabled={disabled}
      items={items}
    />
  );
}
