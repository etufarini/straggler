import {
  BookMarked,
  FileSearch,
  LayoutDashboard,
  MessageSquare,
  FileText,
  Cpu,
  SlidersHorizontal,
  Server,
  Folder,
  Cloud,
  Globe,
  Layers,
  HardDrive,
  RotateCcw,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Section } from './sections';

type Entry = { id: Section; label: string; icon: LucideIcon };

export function focusSettingsTarget(id: string) {
  const element = document.getElementById(id);
  if (!element) return;
  let ancestor = element.parentElement;
  while (ancestor) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
    ancestor = ancestor.parentElement;
  }
  const control = element.matches('input, button, textarea, select')
    ? element
    : element.querySelector<HTMLElement>('input, button, textarea, select');
  (control ?? element).focus({ preventScroll: true });
  element.scrollIntoView({ block: 'start' });
}

export const overviewEntry: Entry = { id: 'overview', label: 'Overview', icon: LayoutDashboard };
const sectionGroups: { label: string; icon: LucideIcon; sections: Entry[] }[] = [
  {
    label: 'Conversations',
    icon: MessageSquare,
    sections: [
      { id: 'chat-defaults', label: 'Chat', icon: MessageSquare },
      { id: 'prompts', label: 'System prompts', icon: FileText },
    ],
  },
  {
    label: 'Models',
    icon: Cpu,
    sections: [
      { id: 'models', label: 'Model library', icon: Cpu },
      { id: 'model', label: 'Model settings', icon: SlidersHorizontal },
      { id: 'profiles', label: 'Configurations', icon: BookMarked },
      { id: 'model-files', label: 'Folders & downloads', icon: Folder },
    ],
  },
  {
    label: 'Search',
    icon: FileSearch,
    sections: [
      { id: 'file-search', label: 'File search', icon: FileSearch },
      { id: 'websearch', label: 'Web search', icon: Globe },
    ],
  },
  {
    label: 'Connections',
    icon: Cloud,
    sections: [{ id: 'cloud', label: 'Cloud providers', icon: Cloud }],
  },
  {
    label: 'System',
    icon: HardDrive,
    sections: [
      { id: 'llama', label: 'llama.cpp and hardware', icon: Layers },
      { id: 'server', label: 'Server', icon: Server },
      { id: 'file-recovery', label: 'File recovery', icon: RotateCcw },
    ],
  },
];

export function availableSectionGroups(fileRecoveryAvailable?: boolean) {
  if (fileRecoveryAvailable) return sectionGroups;
  return sectionGroups.map((group) => ({
    ...group,
    sections: group.sections.filter(({ id }) => id !== 'file-recovery'),
  }));
}
