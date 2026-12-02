import {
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
  onStar,
  onRename,
  onDelete,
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
  onStar?: () => void;
  onRename?: () => void;
  onDelete: () => void;
  onExport?: (kind: ConversationExportKind) => void;
  onMove?: () => void;
  onRemove?: () => void;
  onCompact?: () => void;
  compactReason?: string;
}) {
  const hasReasoning = conversation.messages.some(
    (message) => message.role === 'assistant' && !!message.reasoning,
  );
  const mutationReason = readOnly ? 'Restore the project to change this chat.' : actionBusyReason;
  const items: ActionMenuItem[] = [
    ...(onStar
      ? [
          {
            label: conversation.starred ? 'Unstar' : 'Star',
            controlId: 'button-star-chat',
            icon: <Star size={15} />,
            disabled: !!(mutationReason || metadataBusyReason),
            disabledReason: mutationReason || metadataBusyReason,
            onSelect: onStar,
          },
        ]
      : []),
    ...(onRename
      ? [
          {
            label: 'Rename',
            controlId: 'button-rename-chat',
            icon: <Pencil size={15} />,
            disabled: !!(mutationReason || metadataBusyReason),
            disabledReason: mutationReason || metadataBusyReason,
            onSelect: onRename,
          },
        ]
      : []),
    {
      label: 'Export',
      controlId: 'menu-export-chat',
      separatorBefore: !!onStar || !!onRename,
      icon: <Download size={15} />,
      disabled: !onExport,
      disabledReason: !onExport ? 'Export is unavailable.' : undefined,
      submenu: [
        {
          label: 'JSON…',
          controlId: 'button-export-chat',
          icon: <FileJson size={15} />,
          onSelect: () => onExport?.('json'),
        },
        {
          label: 'JSON with reasoning…',
          controlId: 'button-export-with-reasoning',
          icon: <FileJson size={15} />,
          disabled: !hasReasoning,
          disabledReason: !hasReasoning ? 'This chat contains no reasoning.' : undefined,
          onSelect: () => onExport?.('json-with-reasoning'),
        },
        {
          label: 'Markdown transcript…',
          controlId: 'button-export-markdown',
          icon: <FileText size={15} />,
          onSelect: () => onExport?.('markdown'),
        },
      ],
    },
  ];
  if (onMove) {
    items.push({
      label: conversation.projectId ? 'Move to another project…' : 'Move to project…',
      controlId: 'button-move-to-project',
      icon: <FolderInput size={15} />,
      separatorBefore: true,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onMove,
    });
  }
  if (conversation.projectId && onRemove) {
    items.push({
      label: 'Remove from project',
      controlId: 'button-remove-from-project',
      icon: <FolderOutput size={15} />,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: onRemove,
    });
  }
  if (onCompact)
    items.push({
      label: summarizeMessagesLabel(conversation.summary),
      controlId: 'button-compact-chat',
      icon: <FileArchive size={15} />,
      separatorBefore: true,
      disabled: !!(mutationReason || compactReason),
      disabledReason: compactReason || mutationReason,
      onSelect: onCompact,
    });
  items.push({
    label: 'Delete',
    ariaLabel: `Delete ${conversation.title}`,
    controlId: `button-delete-${controlSlug(conversation.title)}`,
    icon: <Trash2 size={15} />,
    separatorBefore: true,
    destructive: true,
    disabled: !!mutationReason,
    disabledReason: mutationReason,
    onSelect: onDelete,
  });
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
