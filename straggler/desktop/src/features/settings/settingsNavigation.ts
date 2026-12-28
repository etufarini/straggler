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
    label: 'General',
    icon: Layers,
    sections: [
      { id: 'chat-defaults', label: 'Chat', icon: MessageSquare },
      { id: 'file-search', label: 'File search', icon: FileSearch },
      { id: 'prompts', label: 'System prompts', icon: FileText },
      { id: 'profiles', label: 'Configurations', icon: BookMarked },
    ],
  },
  {
    label: 'Models',
    icon: Cpu,
    sections: [
      { id: 'model', label: 'Model settings', icon: SlidersHorizontal },
      { id: 'models', label: 'Local models', icon: Cpu },
      { id: 'model-files', label: 'Model files', icon: Folder },
    ],
  },
  {
    label: 'This computer',
    icon: HardDrive,
    sections: [
      { id: 'llama', label: 'llama.cpp and hardware', icon: Server },
      { id: 'file-recovery', label: 'File recovery', icon: RotateCcw },
    ],
  },
  {
    label: 'Cloud and web',
    icon: Cloud,
    sections: [
      { id: 'cloud', label: 'Cloud models', icon: Cloud },
      { id: 'websearch', label: 'Web search', icon: Globe },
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
