import { describe, expect, it } from 'vitest';
import { kvBytes, memorySize, offloadedLayers } from '../src/domain/memory';

const gib = 1024 ** 3;
describe('pre-load memory estimates', () => {
  it('shows only measured sizes without inferring placement from free memory', () => {
    expect(memorySize(5 * gib)).toBe('5.00 GiB');
    expect(memorySize(17867940032)).toBe('16.64 GiB');
    expect(memorySize(512 * 1024 ** 2)).toBe('512 MiB');
    for (const value of [undefined, null, 0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(memorySize(value)).toBeNull();
  });
  it('reads the latest valid offload record without failing on changed log formats', () => {
    expect(
      offloadedLayers(['loader: offloaded 12/33 layers to GPU', 'offloaded 22 / 33 layers to GPU']),
    ).toBe('22 / 33');
    expect(offloadedLayers(['new format', 'offloaded 40/33 layers to GPU'])).toBe('—');
  });
});

it('estimates asymmetric KV storage from GGML blocks and the chosen token count', () => {
  const model = {
    path: 'a',
    label: 'a',
    kv: { blocks: 32, kvHeads: 8, keyLength: 128, valueLength: 64, contextLength: 8192 },
  };
  const settings = { context: '4096', cache_type_k: 'q4_0', cache_type_v: 'f16' };
  const expected = 32 * 4096 * (32 * 18 + 512 * 2);
  expect(kvBytes(model, settings)).toBe(expected);
  expect(kvBytes(model, { ...settings, context: '0' })).toBe(expected * 2);
  expect(kvBytes(model, { ...settings, context: 'auto' }, 2048)).toBe(expected / 2);
  expect(kvBytes(model, { ...settings, context: 'auto' })).toBeNull();
  expect(kvBytes(model, { ...settings, cache_type_v: 'future' })).toBeNull();
  expect(kvBytes(model, { ...settings, context: '9007199254740991' })).toBeNull();
  expect(kvBytes(undefined, settings)).toBeNull();
});
