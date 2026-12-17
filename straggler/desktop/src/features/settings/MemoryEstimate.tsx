import { kvBytes, memorySize } from '../../domain/memory';
import type { SettingsController } from './useSettings';

export default function MemoryEstimate({
  controller,
  activeContext,
}: {
  controller: SettingsController;
  activeContext?: number | null;
}) {
  const { config, draft } = controller;
  const model = config.models.find(({ path }) => path === draft.model);
  const file = memorySize(model?.sizeBytes);
  if (!file) return null;
  const cache = memorySize(kvBytes(model, draft, activeContext));
  return (
    <section className="memory-summary" aria-label="Memory estimate">
      <strong>Model file {file}</strong>
      {cache && <span>Estimated KV cache {cache}</span>}
    </section>
  );
}
