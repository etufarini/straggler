import { Cloud, Play, Settings, Square, Terminal } from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import useModelPopover from '../../components/useModelPopover';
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
  const { trigger, panel, positionPanel, close } = useModelPopover();
  const destination = cloud.selected;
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
  function toggle() {
    if (running) {
      close();
      if (destination) controller.requestCloudStop();
      else requestStop();
    } else if (destination) {
      // The cloud controller exposes activation errors inside this popover.
      void controller.useCloudModel(destination.selection).catch(() => {});
    } else {
      close();
      void start();
    }
  }
  return (
    <>
      <button
        ref={trigger}
        className={'local-badge chat-model-badge' + (destination ? ' cloud-badge' : '')}
        popoverTarget="chat-model-control"
        title={'Chat model · ' + name + ' · ' + status}
      >
        <span className={'status-dot ' + phase} />
        {destination ? (
          <>
            <Cloud size={14} />
            <span>Cloud · {destination.providerName}</span>
          </>
        ) : controller.fileSearch.status?.settings.model ? (
          <>Chat · {phase === 'loading' ? 'Starting' : statusLabel[phase]}</>
        ) : (
          statusLabel[phase]
        )}
      </button>
      <div
        popover="auto"
        id="chat-model-control"
        className="embedding-control"
        ref={panel}
        onBeforeToggle={positionPanel}
      >
        <div className="embedding-row">
          <strong>Chat model</strong>
          <span role="status">
            <span className={'status-dot ' + phase} />
            {status}
          </span>
        </div>
        <span className="embedding-name">{name}</span>
        <span>{destination ? destination.providerName + ' · Cloud' : 'Local'}</span>
        {destination && cloud.error && <p role="alert">{cloud.error}</p>}
        <div className="embedding-row">
          <button
            className="text-button"
            onClick={() => {
              close();
              controller.reviewSettings(destination ? 'cloud' : 'model');
            }}
          >
            <Settings size={14} aria-hidden /> Settings
          </button>
          <button className="secondary-button" disabled={disabled} onClick={toggle}>
            {running ? 'Stop model' : 'Start model'}
          </button>
        </div>
      </div>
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
          {active ? (
            <button
              className="server-shortcut"
              aria-label="Stop server"
              title="Stop server"
              disabled={disabled}
              onClick={requestStop}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              className="primary-button server-shortcut"
              aria-label="Launch server"
              title="Launch server"
              disabled={disabled}
              onClick={(e) => {
                e.currentTarget.focus({ preventScroll: true });
                void start();
              }}
            >
              <Play size={14} />
            </button>
          )}
        </>
      )}
    </>
  );
}
