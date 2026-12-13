import { Download, Tag, Copy, Archive, ArchiveRestore, Pencil, Star, Trash2 } from 'lucide-react';
import ActionMenu, { controlSlug } from '../../components/ActionMenu';
import type { ActionMenuItem } from '../../components/ActionMenu';
import type { Project } from '../../domain/projects';

export default function ProjectMenu({
  project,
  onExport,
  onTags,
  onDuplicate,
  onEdit,
  onArchive,
  onDelete,
  onRestore,
  onStar,
  busyReason,
  controlId,
}: {
  project: Project;
  onExport: () => void;
  onTags: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onStar: () => void;
  busyReason?: string;
  controlId?: string;
}) {
  const { archived } = project;
  const items: ActionMenuItem[] = archived
    ? [
        {
          label: 'Restore',
          controlId: 'button-restore-project-menu',
          icon: <ArchiveRestore size={15} />,
          disabled: !!busyReason,
          disabledReason: busyReason,
          onSelect: onRestore,
        },
      ]
    : [
        {
          label: project.starred ? 'Remove star' : 'Star',
          controlId: 'button-star-project-menu',
          icon: <Star size={15} />,
          onSelect: onStar,
        },
        {
          label: 'Edit details…',
          controlId: 'button-edit-project-details',
          icon: <Pencil size={15} />,
          onSelect: onEdit,
        },
        {
          label: 'Tags…',
          icon: <Tag size={15} />,
          controlId: 'button-tags-project',
          disabled: !!busyReason,
          disabledReason: busyReason,
          onSelect: onTags,
        },
        {
          label: 'Duplicate…',
          controlId: 'button-duplicate-project',
          icon: <Copy size={15} />,
          disabled: !!busyReason,
          disabledReason: busyReason,
          onSelect: onDuplicate,
        },
        {
          label: 'Archive',
          controlId: 'button-archive-project-menu',
          icon: <Archive size={15} />,
          disabled: !!busyReason,
          disabledReason: busyReason,
          onSelect: onArchive,
        },
      ];
  items.push(
    {
      label: 'Export project…',
      controlId: 'button-export-project',
      icon: <Download size={15} />,
      disabled: !!busyReason,
      disabledReason: busyReason,
      onSelect: onExport,
    },
    {
      label: 'Delete',
      controlId: 'button-delete-project-menu',
      icon: <Trash2 size={15} />,
      destructive: true,
      separatorBefore: true,
      disabled: archived || !!busyReason,
      disabledReason: archived ? 'Restore the project to delete it.' : busyReason,
      onSelect: onDelete,
    },
  );
  return (
    <ActionMenu
      label={`Options for project ${project.name}`}
      title="Project options"
      controlId={controlId ?? `button-options-for-project-${controlSlug(project.name)}`}
      className="project-icon-button"
      items={items}
    />
  );
}
