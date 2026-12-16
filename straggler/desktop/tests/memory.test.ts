import { describe, expect, it } from 'vitest';
import { kvBytes, memoryFit, offloadedLayers } from '../src/domain/memory';

const gib = 1024 ** 3;
describe('pre-load memory estimates', () => {
  const memory = {
    availableRamMiB: 16384,
    devices: [
      { name: 'a', availableMiB: 4096 },
      { name: 'b', availableMiB: 4096 },
    ],
  };
  it('sums discovered GPU memory and reserves context and overhead', () => {
    expect(memoryFit(5 * gib, memory)).toBe('Fits in GPU memory');
    expect(memoryFit(8 * gib, memory)).toBe('Partly on CPU · slower');
    expect(memoryFit(24 * gib, memory)).toBe('Likely too large');
    expect(memoryFit(5 * gib, memory, '65536')).toBe('Partly on CPU · slower');
  });
  it('does not count unified memory twice or invent missing telemetry', () => {
    expect(memoryFit(10 * gib, { ...memory, unified: true })).toBe('Fits in GPU memory');
    expect(memoryFit(20 * gib, { ...memory, unified: true })).toBe('Likely too large');
    expect(memoryFit(gib, { ...memory, devices: [] })).toBe('Memory unknown');
    expect(memoryFit(gib, { ...memory, devices: [{ name: 'a', availableMiB: NaN }] })).toBe(
      'Memory unknown',
    );
    expect(memoryFit(null, memory)).toBe('Memory unknown');
    expect(memoryFit(gib, { ...memory, unified: true, availableRamMiB: null })).toBe(
      'Memory unknown',
    );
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
