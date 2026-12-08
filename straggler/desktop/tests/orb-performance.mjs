// WebDriver installs this observer without adding hooks to the app. Refresh
// callbacks measure main-thread responsiveness during motion.
export function installOrbMeasurement() {
  const orb = document.querySelector('.presence-stage .flat-orb');
  if (!orb) throw new Error('Presence orb is missing.');
  const samples = [];
  let refresh;

  function observeRefresh(time) {
    samples.push({ time, state: orb.dataset.state });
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

  window.__stragglerOrbMeasurement = {
    samples,
    motion() {
      const sphere = orb.querySelector('.fo-spin-front');
      return {
        state: orb.dataset.state,
        time: sphere.getAnimations()[0]?.currentTime ?? null,
        running: orb
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === 'running').length,
      };
    },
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
