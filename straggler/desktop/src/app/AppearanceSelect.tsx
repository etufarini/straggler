import { useLayoutEffect } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import Select from '../components/Select';
import type { WorkspaceController } from './useWorkspace';

const modes = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const;

export default function AppearanceSelect({ controller }: { controller: WorkspaceController }) {
  const appearance = controller.preferences.appearance ?? 'dark';
  const { icon: Icon, label } = modes.find((mode) => mode.value === appearance) ?? modes[1];

  useLayoutEffect(() => {
    const root = document.documentElement;
    const light = window.matchMedia('(prefers-color-scheme: light)');
    function apply() {
      root.dataset.theme =
        appearance === 'system' ? (light.matches ? 'light' : 'dark') : appearance;
    }
    apply();
    if (appearance === 'system') light.addEventListener('change', apply);
    return () => {
      light.removeEventListener('change', apply);
      delete root.dataset.theme;
    };
  }, [appearance]);

  return (
    <Select
      iconOnly
      className="appearance-select"
      aria-label="Appearance"
      title={'Appearance · ' + label}
      value={appearance}
      displayValue={
        <>
          <Icon aria-hidden size={16} />
          <span className="visually-hidden">{label}</span>
        </>
      }
      options={modes}
      disabled={!controller.preferencesReady}
      onChange={(value) => {
        const mode = modes.find((option) => option.value === value);
        if (mode) void controller.changePreferences({ appearance: mode.value });
      }}
    />
  );
}
