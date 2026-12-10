import Feedback from '../../components/Feedback';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function ServerFeedback({ controller }: { controller: WorkspaceController }) {
  const { server, setPanel, reviewSettings, requestStop, active } = controller;
  if (!server.issue && !server.error) return null;
  const memory = server.issue?.kind === 'memory';
  const stopped = !active;
  let title = 'The server stopped unexpectedly';
  let description = 'Your chat is kept. Check the server log and try again.';
  if (server.issue && stopped) {
    title = memory ? 'Server stopped after a memory error' : 'Server stopped after a backend error';
    description = memory
      ? 'Review context size and prompt processing before starting again.'
      : 'Review the server log before starting again.';
  } else if (server.issue) {
    title = memory ? 'Not enough memory' : 'The inference backend cannot continue';
    description = 'Stop the server and review its settings before restarting.';
  }
  if (server.issue?.memoryStop === 'limit') {
    title = 'Server reached its memory limit';
    description = 'Review context size and prompt processing before starting again.';
  } else if (server.issue?.memoryStop === 'pressure') {
    title = stopped ? 'Server stopped to free system memory' : 'System memory is low';
    description = stopped
      ? 'Free some memory or use a smaller model before starting again.'
      : 'Straggler asked the server to stop. If it is still running, use Stop server.';
  }
  return (
    <div className="workspace-feedback">
      <Feedback
        title={title}
        severity={stopped && server.issue ? 'warning' : 'error'}
        details={
          server.issue?.memoryStop
            ? server.issue.details
            : server.issue
              ? undefined
              : server.error || undefined
        }
        actions={
          <>
            {active ? (
              <button
                className="danger-button"
                disabled={server.phase === 'stopping'}
                onClick={requestStop}
              >
                {server.phase === 'stopping' ? 'Stopping…' : 'Stop server'}
              </button>
            ) : (
              <button
                className="primary-button"
                onClick={() => reviewSettings('model', memory ? 'model-memory' : 'model-model')}
              >
                Review settings
              </button>
            )}
            <button className="text-button" onClick={() => setPanel('logs')}>
              View log
            </button>
          </>
        }
      >
        {description}
      </Feedback>
    </div>
  );
}
