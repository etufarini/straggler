import LaunchField from './LaunchField';
import EngramSettings from './EngramSettings';
import SpeculativeDecodingSettings from './SpeculativeDecodingSettings';
import type { SettingsController } from './useSettings';
export default function PerformanceSettings({ controller }: { controller: SettingsController }) {
  const { config, fieldError } = controller;
  return (
    <>
      <LaunchField controller={controller} field="device" />
      <LaunchField controller={controller} field="threads" />
      <LaunchField controller={controller} field="prompt_processing" />
      <EngramSettings controller={controller} />
      <SpeculativeDecodingSettings controller={controller} />
      {(config.capabilities.multipleDevices ||
        fieldError('tensor_split') ||
        fieldError('fit_target') ||
        fieldError('split_mode')) && (
        <details
          open={
            fieldError('device') ||
            fieldError('tensor_split') ||
            fieldError('fit_target') ||
            fieldError('split_mode')
              ? true
              : undefined
          }
        >
          <summary>Advanced: several devices · 4 settings</summary>
          <p className="field-help">
            Values follow the device order. Margins are targets, not guarantees.
          </p>
          <LaunchField controller={controller} field="device" custom />
          <LaunchField controller={controller} field="split_mode" />
          <LaunchField controller={controller} field="tensor_split" />
          <LaunchField controller={controller} field="fit_target" />
        </details>
      )}
    </>
  );
}
