import { useEffect, useState } from 'react';
import Feedback from '../../components/Feedback';
import StatusChip from '../../components/StatusChip';
import type { RecoveryItem, RecoveryList } from '../../domain/fileTools';
import { fileRecoveryService } from '../../services/desktop';

function recoveryError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function FileRecoverySettings() {
  const [list, setList] = useState<RecoveryList>();
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fileRecoveryService.list().then(
      (result) => {
        if (active) setList(result);
      },
      (failure: unknown) => {
        if (active) setError(recoveryError(failure));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function act(item: RecoveryItem, action: 'restore' | 'delete') {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      if (await fileRecoveryService[action](item.id)) {
        setList(await fileRecoveryService.list());
        setMessage(action === 'restore' ? 'Item restored.' : 'Item permanently deleted.');
      }
    } catch (failure) {
      setError(recoveryError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Recoverable items">
      {error && <Feedback title="File recovery could not complete">{error}</Feedback>}
      {list?.unavailable && (
        <Feedback title="Some items need attention" severity="warning">
          Straggler kept items it could not verify.
        </Feedback>
      )}
      {message && (
        <StatusChip live tone="positive">
          {message}
        </StatusChip>
      )}
      {!list && !error && <p role="status">Loading recoverable items…</p>}
      {list && list.items.length === 0 && !list.unavailable && <p>No recoverable items.</p>}
      {list && list.items.length > 0 && (
        <ul className="file-recovery-items">
          {list.items.map((item) => {
            const name = `${item.folderName}/${item.path}`;
            return (
              <li key={item.id}>
                <span>{name}</span>
                <div className="row-actions">
                  <button
                    className="secondary-button"
                    aria-label={`Restore ${name}`}
                    disabled={busy}
                    onClick={() => void act(item, 'restore')}
                  >
                    Restore…
                  </button>
                  {item.canDelete && (
                    <button
                      className="secondary-button"
                      aria-label={`Delete ${name} permanently`}
                      disabled={busy}
                      onClick={() => void act(item, 'delete')}
                    >
                      Delete permanently…
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
