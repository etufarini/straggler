import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';

// Measure the app and its child processes, with the same fixture stream running
// in both samples. This includes GUI/polling overhead; it is not inference CPU.
async function processTicks(rootPid) {
  const records = new Map();
  for (const name of await readdir('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const text = await readFile(`/proc/${name}/stat`, 'utf8');
      const fields = text
        .slice(text.lastIndexOf(')') + 2)
        .trim()
        .split(/\s+/);
      records.set(Number(name), {
        parent: Number(fields[1]),
        ticks: Number(fields[11]) + Number(fields[12]),
      });
    } catch {
      /* A process may exit during sampling. */
    }
  }
  const owned = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, record] of records)
      if (!owned.has(pid) && owned.has(record.parent)) {
        owned.add(pid);
        changed = true;
      }
  }
  return new Map(
    [...records].filter(([pid]) => owned.has(pid)).map(([pid, record]) => [pid, record.ticks]),
  );
}

export async function measureNativeOrb({ pid, evaluate, hide, until, output }) {
  const measureCpu = process.platform === 'linux';
  if (!measureCpu) console.log('SKIP: native GUI CPU measurement requires Linux /proc.');
  const hz = measureCpu
    ? Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim())
    : null;
  async function sample() {
    const documentHidden = await evaluate('document.hidden');
    const nativeMinimized = await evaluate(
      'window.__TAURI_INTERNALS__.invoke("plugin:window|is_minimized",{label:"main"})',
    );
    const nativeVisible = await evaluate(
      'window.__TAURI_INTERNALS__.invoke("plugin:window|is_visible",{label:"main"})',
    );
    const hidden = documentHidden || nativeMinimized || !nativeVisible;
    const motionStart = await evaluate('window.__stragglerOrbMeasurement.motion()');
    const offset = await evaluate('window.__stragglerOrbMeasurement.samples.length');
    const before = measureCpu ? await processTicks(pid) : new Map();
    const start = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const after = measureCpu ? await processTicks(pid) : new Map();
    const seconds = (performance.now() - start) / 1000;
    const ticks = [...after].reduce(
      (sum, [processId, value]) => sum + Math.max(0, value - (before.get(processId) ?? value)),
      0,
    );
    const motionEnd = await evaluate('window.__stragglerOrbMeasurement.motion()');
    const callbacks = await evaluate(
      `window.__stragglerOrbMeasurement.samples.slice(${offset}).map(sample => sample.time)`,
    );
    const intervals = callbacks
      .slice(1)
      .map((time, index) => time - callbacks[index])
      .sort((a, b) => a - b);
    return {
      hidden,
      documentHidden,
      nativeMinimized,
      nativeVisible,
      seconds,
      guiCpuPercent: measureCpu ? Math.round((ticks / hz / seconds) * 10000) / 100 : null,
      motionStart,
      motionEnd,
      refreshCallbacks: callbacks.length,
      callbackIntervalMsMedian: intervals[Math.floor(intervals.length * 0.5)] ?? null,
      callbackIntervalMsP95: intervals[Math.floor(intervals.length * 0.95)] ?? null,
    };
  }
  const visible = await sample();
  await hide();
  await until(
    () =>
      evaluate(
        'document.querySelector(".presence-stage .flat-orb")?.classList.contains("is-paused")',
      ),
    'orb paused after native hide',
  );
  const hidden = await sample();
  const animation = await evaluate('window.__stragglerOrbMeasurement.snapshot()');
  await evaluate('window.__stragglerOrbMeasurement.stop()');
  await writeFile(
    output,
    JSON.stringify(
      {
        method:
          'Native WebView refresh callbacks and CSS animation clocks, with local fixture responses. Linux CPU is a percentage of one core for the owned GUI process tree. The host chooses the rendering mode.',
        visible,
        hidden,
        animation,
      },
      null,
      2,
    ),
  );
  const cpuLabel = (sample) =>
    sample.guiCpuPercent === null ? 'CPU unavailable' : `${sample.guiCpuPercent}% CPU`;
  console.log(
    `Native orb: visible ${cpuLabel(visible)}, ${visible.refreshCallbacks} refresh callbacks; hidden ${cpuLabel(hidden)}, ${hidden.motionEnd.running} running animations. ${output}`,
  );
  assert.equal(visible.hidden, false, 'Visible window must be visible to WebKit');
  assert.ok(
    visible.motionStart.running > 0 &&
      visible.motionStart.time !== null &&
      visible.motionEnd.time > visible.motionStart.time,
    'Visible orb animation must advance',
  );
  const maxP95 = process.env.STRAGGLER_ORB_MAX_FRAME_P95_MS;
  if (maxP95 !== undefined) {
    const limit = Number(maxP95);
    assert.ok(
      Number.isFinite(limit) && limit > 0,
      'Refresh callback interval limit must be positive',
    );
    assert.ok(
      visible.callbackIntervalMsP95 !== null && visible.callbackIntervalMsP95 <= limit,
      `Visible refresh callback interval p95 ${visible.callbackIntervalMsP95} ms exceeds ${limit} ms`,
    );
  }
  assert.equal(hidden.hidden, true, 'Native window must actually be hidden for the hidden sample');
  assert.equal(hidden.motionStart.running, 0, 'Hidden orb must pause all animations');
  assert.equal(hidden.motionEnd.running, 0, 'Hidden orb must stay paused');
  assert.equal(
    hidden.motionEnd.time,
    hidden.motionStart.time,
    'Hidden animation clock must stay still',
  );
}
