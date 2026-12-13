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
import type { WorkspaceController } from './useWorkspace';
import type { Conversation } from '../domain/types';

export default function ConversationMenu({
  controller,
  conversation,
  disabled = false,
  readOnly = false,
  actionBusyReason,
  controlId,
  onSelect,
  onRename,
  onRemove,
}: {
  controller: WorkspaceController;
  conversation: Conversation;
  disabled?: boolean;
  readOnly?: boolean;
  actionBusyReason?: string;
  controlId?: string;
  onSelect: () => void;
  onRename: () => void;
  onRemove: () => void;
}) {
  const hasReasoning = conversation.messages.some(
    (message) => message.role === 'assistant' && !!message.reasoning,
  );
  const mutationReason = readOnly ? 'Restore the project to change this chat.' : actionBusyReason;
  const metadataReason =
    mutationReason ||
    (controller.generating || controller.editingBusy
      ? 'Available when the response ends.'
      : undefined);
  const compactReason = controller.compactReason(conversation);
  const items: ActionMenuItem[] = [
    {
      label: conversation.starred ? 'Unstar' : 'Star',
      controlId: 'button-star-chat',
      icon: <Star size={15} />,
      disabled: !!metadataReason,
      disabledReason: metadataReason,
      onSelect: () =>
        void controller
          .updateChatMetadata(conversation, { starred: !conversation.starred })
          .catch(() => {}),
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
          onSelect: () => void controller.exportChat(conversation, 'json'),
        },
        {
          label: 'JSON with reasoning…',
          controlId: 'button-export-with-reasoning',
          icon: <FileJson size={15} />,
          disabled: !hasReasoning,
          disabledReason: !hasReasoning ? 'This chat contains no reasoning.' : undefined,
          onSelect: () => void controller.exportChat(conversation, 'json-with-reasoning'),
        },
        {
          label: 'Markdown transcript…',
          controlId: 'button-export-markdown',
          icon: <FileText size={15} />,
          onSelect: () => void controller.exportChat(conversation, 'markdown'),
        },
      ],
    },
    {
      label: 'Tags…',
      icon: <Tag size={15} />,
      controlId: 'button-tags-chat',
      disabled: !!metadataReason,
      disabledReason: metadataReason,
      onSelect: () =>
        controller.setProjectDialog({ kind: 'tags', conversationId: conversation.id }),
    },
    {
      label: 'Duplicate',
      icon: <Copy size={15} />,
      controlId: 'button-duplicate-chat',
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: () => void controller.duplicateChat(conversation),
    },
    {
      label: conversation.projectId ? 'Move to another project…' : 'Move to project…',
      controlId: 'button-move-to-project',
      icon: <FolderInput size={15} />,
      separatorBefore: true,
      disabled: !!mutationReason,
      disabledReason: mutationReason,
      onSelect: () =>
        controller.setProjectDialog({ kind: 'move', conversationId: conversation.id }),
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
      onSelect: () => void controller.compact(conversation),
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
      onSelect: () => controller.requestDeleteChat(conversation),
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
