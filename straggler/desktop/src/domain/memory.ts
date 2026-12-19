import type { Model, Settings } from './types';

export function memorySize(bytes?: number | null) {
  if (!bytes || !Number.isSafeInteger(bytes) || bytes < 0) return null;
  return bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(2) + ' GiB'
    : Math.ceil(bytes / 1024 ** 2) + ' MiB';
}

export function offloadedLayers(logs: string[]) {
  for (const line of [...logs].reverse()) {
    const match = /\boffloaded\s+(\d+)\s*\/\s*(\d+)\s+layers\s+to\s+GPU\b/i.exec(line);
    if (match && Number(match[1]) <= Number(match[2]) && Number(match[2]) > 0)
      return `${match[1]} / ${match[2]}`;
  }
  return '—';
}

// GGML block layouts include the scale and, where applicable, the minimum.
const cacheBlocks: Record<string, readonly [number, number]> = {
  f32: [1, 4],
  f16: [1, 2],
  bf16: [1, 2],
  q8_0: [32, 34],
  q5_1: [32, 24],
  q5_0: [32, 22],
  q4_1: [32, 20],
  q4_0: [32, 18],
  iq4_nl: [32, 18],
};

export function kvBytes(
  model: Model | undefined,
  settings: Pick<Settings, 'context' | 'cache_type_k' | 'cache_type_v'>,
  activeContext?: number | null,
) {
  const kv = model?.kv;
  if (!kv) return null;
  const tokens =
    settings.context === 'auto'
      ? activeContext
      : settings.context === '0'
        ? kv.contextLength
        : Number(settings.context);
  if (
    !tokens ||
    ![tokens, kv.blocks, kv.kvHeads, kv.keyLength, kv.valueLength].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    )
  )
    return null;
  function row(format: string, width: number) {
    if (!Object.hasOwn(cacheBlocks, format)) return null;
    const [values, bytes] = cacheBlocks[format];
    return Math.ceil(width / values) * bytes;
  }
  const keys = row(settings.cache_type_k, kv.keyLength * kv.kvHeads);
  const values = row(settings.cache_type_v, kv.valueLength * kv.kvHeads);
  if (!keys || !values) return null;
  const bytes = (keys + values) * kv.blocks * tokens;
  return Number.isSafeInteger(bytes) ? bytes : null;
}
