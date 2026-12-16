import { kvBytes } from '../../domain/memory';
import type { SettingsController } from './useSettings';

const mib = 1024 ** 2;
function size(bytes: number) {
  return bytes >= 1024 * mib
    ? (bytes / (1024 * mib)).toFixed(2) + ' GiB'
    : Math.ceil(bytes / mib) + ' MiB';
}

export default function MemoryEstimate({
  controller,
  activeContext,
}: {
  controller: SettingsController;
  activeContext?: number | null;
}) {
  const { config, draft } = controller;
  const model = config.models.find(({ path }) => path === draft.model);
  const file = model?.sizeBytes;
  const cache = kvBytes(model, draft, activeContext);
  const memory = config.memory;
  const pools = [
    {
      name: memory.unified ? 'Available unified memory' : 'Available RAM',
      availableMiB: memory.availableRamMiB,
    },
    ...memory.devices.map((device) => ({ ...device, name: device.name + ' reported free VRAM' })),
  ];
  const total = file && file > 0 ? file + (cache ?? 0) : null;
  return (
    <section className="memory-summary" aria-label="Memory estimate">
      <h3>Memory estimate</h3>
      {total && file ? (
        <p>
          {size(total)} · Model {size(file)}
          {cache !== null
            ? ' + KV cache ' + size(cache)
            : ' · Partial estimate, KV cache unavailable'}
        </p>
      ) : (
        <p>Partial estimate · Model size unavailable</p>
      )}
      {pools.map(({ name, availableMiB }) => {
        const free =
          availableMiB !== null && Number.isFinite(availableMiB) && availableMiB >= 0
            ? availableMiB * mib
            : null;
        const excess = free !== null && total !== null ? Math.max(0, total - free) : 0;
        const scale = Math.max(total ?? 0, free ?? 0, 1);
        return (
          <div key={name} className="memory-pool">
            <span>
              {name}: {free === null ? 'Unavailable' : size(free)}
              {excess > 0 ? ' · ' + size(excess) + ' over' : ''}
            </span>
            {free !== null && total && file && (
              <div className="memory-track" aria-hidden="true">
                <span style={{ width: (file / scale) * 100 + '%' }} />
                {cache !== null && (
                  <span className="memory-cache" style={{ width: (cache / scale) * 100 + '%' }} />
                )}
                {excess > 0 && free !== null && <i style={{ left: (free / scale) * 100 + '%' }} />}
              </div>
            )}
          </div>
        );
      })}
      <small>
        Each bar compares the estimate with one memory pool. llama.cpp decides placement and fit at
        launch.
      </small>
    </section>
  );
}
