import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Cloud,
  HardDrive,
  Lightbulb,
  PenLine,
  VenetianMask,
  Play,
} from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import Select from '../../components/Select';
import { statusLabel } from '../../components/statusLabels';
import { fileName } from '../../domain/types';
import type { ConfigurationController } from '../settings/useConfigurations';

const suggestions = [
  {
    icon: Lightbulb,
    label: 'Explore an idea',
    prompt: 'Help me explore an idea by asking me a few thoughtful questions.',
  },
  {
    icon: BookOpen,
    label: 'Understand a topic',
    prompt: 'Help me understand a topic. Ask me what I would like to learn.',
  },
  {
    icon: PenLine,
    label: 'Write something',
    prompt: 'Help me get started on a piece of writing. Ask me about its purpose and audience.',
  },
];

function localName(filename: string) {
  const label = filename
    .replace(/\.gguf$/i, '')
    .replace(/_+/g, ' ')
    .trim();
  // GGUF variants often append tuning and quantization after the parameter count.
  // Only shorten labels with an explicit size. The full filename stays in the tooltip.
  const size = /(?:^|[ -])[a-z]?\d+(?:\.\d+)?[bm](?=[ -]|$)/i.exec(label);
  const title = size ? label.slice(0, size.index) + size[0].toUpperCase() : label;
  return title.replace(/^./, (c) => c.toUpperCase()) || filename;
}

export default function ChatWelcome({
  controller,
  library,
}: {
  controller: WorkspaceController;
  library: ConfigurationController;
}) {
  const { cloud, server, temporary, active, composerInput } = controller;
  const destination = cloud.selected;
  const last = destination ? null : library.lastLaunch;
  const phase = destination ? (cloud.active ? 'ready' : 'stopped') : server.phase;
  const ready = phase === 'ready';
  const filename = fileName(last?.model || controller.displayModel || '');
  const name = destination?.model.name || localName(filename) || 'Local model';
  const Source = destination ? Cloud : HardDrive;
  const transitioning = phase === 'loading' || phase === 'stopping';
  const canLaunch = !!destination || !!last;
  const showCard = canLaunch || active;
  const privacy =
    temporary &&
    (destination
      ? `Not saved on this computer. Messages are still sent to ${destination.providerName}.`
      : 'Not saved. Leaving erases this chat unless you save it.');

  return (
    <div className="welcome">
      {temporary && <VenetianMask className="temporary-emblem" size={44} aria-hidden="true" />}
      <h1>{temporary ? 'Temporary chat' : 'What’s on your mind?'}</h1>
      {privacy && <p>{privacy}</p>}
      {ready ? (
        <>
          <p className="welcome-source">
            <Source size={16} aria-hidden="true" />
            <span title={destination ? undefined : filename}>{name}</span>
            {!temporary &&
              (destination
                ? ` · Messages are sent to ${destination.providerName}.`
                : ' · On this computer')}
          </p>
          <div className="suggestions">
            {suggestions.map(({ label, icon: Icon, prompt }) => (
              <button
                key={label}
                onClick={() => {
                  controller.setInput(prompt);
                  composerInput.current?.focus();
                }}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          {!temporary && !active && (
            <p>
              {canLaunch ? 'Start a model to begin chatting.' : 'Choose a model to begin chatting.'}
            </p>
          )}
          {showCard && (
            <div className="launch-card">
              <div className="launch-heading">
                <Source size={20} aria-hidden="true" />
                <div>
                  <strong title={destination ? undefined : filename}>{name}</strong>
                  {destination ? (
                    <span>{destination.providerName} · Cloud</span>
                  ) : (
                    last && (
                      <span>
                        {last.profile && last.profile + ' · '}
                        {last.context === 'auto'
                          ? 'Auto context'
                          : last.context === '0'
                            ? 'Full context'
                            : Number(last.context).toLocaleString('en-US') + ' tokens'}{' '}
                        · Device {last.device === 'auto' ? 'Auto' : last.device}
                      </span>
                    )
                  )}
                </div>
                <span role="status">
                  <i className={'status-dot ' + phase} />
                  {phase === 'loading'
                    ? temporary
                      ? 'Preparing'
                      : 'Starting'
                    : statusLabel[phase]}
                </span>
              </div>
              {temporary && phase === 'loading' && !destination && (
                <p role="status">
                  Preparing private session… The local model restarts with backend logging and the
                  RAM prompt cache disabled.
                </p>
              )}
              {transitioning && <progress aria-label={statusLabel[phase]} />}
              {canLaunch && (
                <div className="launch-actions">
                  <button
                    className="primary-button"
                    disabled={
                      destination ? controller.cloudControlDisabled : library.launchDisabled
                    }
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      if (last) void controller.start(last.revision);
                      else controller.startSelectedCloudModel();
                    }}
                  >
                    <Play size={14} aria-hidden="true" /> Start model
                  </button>
                  {last && library.options.length > 0 && (
                    <Select
                      aria-label="Other saved configurations"
                      displayValue="Configurations"
                      searchPlaceholder="Search configurations"
                      disabled={controller.busy || library.busy}
                      value=""
                      options={library.options}
                      onChange={library.load}
                    />
                  )}
                </div>
              )}
            </div>
          )}
          {!active && (
            <button
              className={showCard ? 'welcome-load' : 'primary-button welcome-load'}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                controller.setPanel('models');
              }}
            >
              {showCard ? 'Choose another model' : 'Choose a model'}{' '}
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </div>
  );
}
