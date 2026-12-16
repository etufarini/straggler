import { registry } from '../../domain/settingsRegistry';
import type { ModelValues } from '../../domain/types';
import LaunchField from './LaunchField';
import type { SettingsController } from './useSettings';

type Props = { controller: SettingsController; field: keyof ModelValues };

export function Inheritance({ controller, field }: Props) {
  const { draft, config, change } = controller;
  if (!draft.model) return null;
  const inherited = config.modelDefaults[field];
  const changed = draft[field] !== inherited;
  return (
    <div className="inheritance">
      <small>{changed ? 'Changed for this model' : 'Inherited'}</small>
      {changed && (
        <button
          className="text-button"
          aria-label={'Reset to inherited · ' + registry[field].label}
          onClick={() => change(field, inherited)}
        >
          Reset to inherited
        </button>
      )}
    </div>
  );
}

export function effortLevels({ server, serverDetails, draft }: SettingsController) {
  return server.model === draft.model && server.runId === serverDetails?.runId
    ? (serverDetails?.effortLevels ?? [])
    : [];
}

export default function ModelField({
  field,
  controller,
}: Props & {
  field: Exclude<keyof ModelValues, 'mtp' | 'mtp_file' | 'engram_file' | 'engram_loading'>;
}) {
  if (field === 'chat_reasoning_effort' && !effortLevels(controller).length) return null;
  return (
    <div className="model-field">
      <LaunchField controller={controller} field={field} />
      <Inheritance controller={controller} field={field} />
    </div>
  );
}
