// WebDriver installs this observer without adding hooks to the app. Refresh
// callbacks measure main-thread responsiveness during streaming.
export function installChatMeasurement() {
  const status = document.querySelector('.assistant-presence');
  if (!status) throw new Error('Assistant status is missing.');
  const samples = [];
  let refresh;

  function observeRefresh(time) {
    samples.push({ time, state: status.dataset.state });
    refresh = requestAnimationFrame(observeRefresh);
  }
  refresh = requestAnimationFrame(observeRefresh);

  function summarize(values) {
    const ordered = [...values].sort((a, b) => a - b);
    return {
      median: ordered[Math.floor(ordered.length * 0.5)] ?? null,
      p95: ordered[Math.floor(ordered.length * 0.95)] ?? null,
      max: ordered.at(-1) ?? null,
    };
  }

  window.__stragglerChatMeasurement = {
    samples,
    snapshot() {
      const phases = {};
      for (const state of ['loading', 'reasoning', 'generating', 'ready', 'stopped', 'error']) {
        const intervals = [];
        for (let index = 1; index < samples.length; index++)
          if (samples[index].state === state && samples[index - 1].state === state)
            intervals.push(samples[index].time - samples[index - 1].time);
        phases[state] = {
          callbacks: samples.filter((sample) => sample.state === state).length,
          callbackIntervalMs: summarize(intervals),
        };
      }
      return {
        userAgent: navigator.userAgent,
        devicePixelRatio,
        refreshIntervalMs: summarize(
          samples.slice(1).map(({ time }, index) => time - samples[index].time),
        ),
        phases,
      };
    },
    stop() {
      cancelAnimationFrame(refresh);
    },
  };
}
