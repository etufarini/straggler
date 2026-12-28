import { Cloud, Play, Square, Terminal } from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import ModelPopover from '../../components/ModelPopover';
import { statusLabel } from '../../components/statusLabels';
import { sameServerConfiguration } from '../../domain/types';

export default function ChatModelBadge({
  controller,
  name,
}: {
  controller: WorkspaceController;
  name: string;
}) {
  const { server, config, active, busy, cloud, selected, native, requestStop, start } = controller;
  const destination = cloud.selected;
  const shortcut = active ? 'Stop server' : 'Launch server';
  const running = destination ? !!cloud.active : active;
  const phase = destination ? (running ? 'ready' : 'stopped') : server.phase;
  const status =
    phase === 'ready' ? 'Running' : phase === 'loading' ? 'Starting' : statusLabel[phase];
  const portBlocked = config && !active && config.portStatus.includes('IN USE');
  const restartRequired =
    active &&
    config &&
    server.runningSettings &&
    !sameServerConfiguration(config.settings, server.runningSettings);
  const disabled =
    busy ||
    cloud.busy ||
    (destination
      ? controller.generating || controller.editingBusy || !!cloud.notice
      : phase === 'stopping' || (!active && (!native || !selected || !config?.serverAvailable)));
  function toggleLocal() {
    if (active) requestStop();
    else void start();
  }
  function toggleCloud() {
    if (cloud.active) controller.requestCloudStop();
    else if (destination) {
      // Activation errors are displayed in the open popover.
      void controller.useCloudModel(destination.selection).catch(() => {});
    }
  }
  return (
    <>
      <ModelPopover
        id="chat-model-control"
        className={'chat-model-badge' + (destination ? ' cloud-badge' : '')}
        heading="Chat model"
        title={'Chat model · ' + name + ' · ' + status}
        phase={phase}
        status={status}
        name={name}
        badge={
          destination ? (
            <>
              <Cloud size={14} />
              <span>Cloud · {destination.providerName}</span>
            </>
          ) : controller.fileSearch.status?.settings.model ? (
            <>Chat · {phase === 'loading' ? 'Starting' : statusLabel[phase]}</>
          ) : (
            statusLabel[phase]
          )
        }
        settings={() => controller.reviewSettings(destination ? 'cloud' : 'model')}
        error={destination && cloud.error}
        action={running ? 'Stop' : 'Start'}
        disabled={disabled}
        closeOnAction={!destination || running}
        onAction={destination ? toggleCloud : toggleLocal}
      >
        <dl>
          <dt>Source</dt>
          <dd>{destination ? destination.providerName + ' · Cloud' : 'Local'}</dd>
        </dl>
      </ModelPopover>
      {!destination && (
        <>
          <button
            className="server-log"
            title={portBlocked ? 'Review server settings' : 'Server log'}
            aria-label={
              portBlocked
                ? `Port ${config.port} is in use · Review server settings`
                : `Server log · ${statusLabel[phase]}`
            }
            aria-expanded={controller.panel === 'logs'}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true });
              if (portBlocked) controller.reviewSettings('server');
              else controller.setPanel('logs');
            }}
          >
            <Terminal size={14} />
          </button>
          {restartRequired && (
            <button
              className="restart-label"
              disabled={!selected || busy || phase === 'stopping'}
              onClick={() => void start()}
            >
              Settings changed · Restart
            </button>
          )}
          <button
            className={active ? 'server-shortcut' : 'primary-button server-shortcut'}
            aria-label={shortcut}
            title={shortcut}
            disabled={disabled}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true });
              toggleLocal();
            }}
          >
            {active ? <Square size={14} /> : <Play size={14} />}
          </button>
        </>
      )}
    </>
  );
}
