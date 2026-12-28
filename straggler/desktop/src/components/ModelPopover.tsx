import { useEffect, useRef, type ReactNode } from 'react';
import { LoaderCircle, Settings } from 'lucide-react';

type Props = {
  id: string;
  className: string;
  heading: string;
  title: string;
  badge: ReactNode;
  phase: string;
  status: string;
  name: string;
  children: ReactNode;
  error?: string | null;
  settings: () => void;
  action: 'Start' | 'Stop' | 'Retry';
  disabled: boolean;
  onAction: () => void;
  closeOnAction?: boolean;
};

export default function ModelPopover(props: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function positionPanel() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || !panel.current) return;
    panel.current.style.top = rect.bottom + 8 + 'px';
    panel.current.style.setProperty('--trigger-left', rect.left + 'px');
  }
  useEffect(() => {
    function reposition() {
      if (panel.current?.matches(':popover-open')) positionPanel();
    }
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, []);
  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        ref={trigger}
        className={'local-badge ' + props.className}
        popoverTarget={props.id}
        title={props.title}
      >
        <span className={'status-dot ' + props.phase} />
        {props.badge}
      </button>
      <div
        popover="auto"
        id={props.id}
        className="model-control"
        ref={panel}
        onBeforeToggle={positionPanel}
      >
        <div className="model-control-row">
          <strong>{props.heading}</strong>
          <span role="status">
            {props.phase === 'loading' ? (
              <LoaderCircle aria-hidden size={14} className="model-spinner" />
            ) : (
              <span className={'status-dot ' + props.phase} />
            )}
            {props.status}
          </span>
        </div>
        <span className="model-control-name">{props.name}</span>
        {props.children}
        {props.error && <p role="alert">{props.error}</p>}
        <div className="model-control-row">
          <button
            className="text-button"
            onClick={() => {
              close();
              props.settings();
            }}
          >
            <Settings size={14} aria-hidden /> Settings
          </button>
          <button
            className="secondary-button"
            disabled={props.disabled}
            onClick={() => {
              if (props.closeOnAction) close();
              props.onAction();
            }}
          >
            {props.action} model
          </button>
        </div>
      </div>
    </>
  );
}
