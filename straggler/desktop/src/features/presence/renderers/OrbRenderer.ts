import type { PresenceState } from '../../../domain/presence';
import './OrbRenderer.css';

const TAU = Math.PI * 2;
const OPACITY_LEVELS = 8;
const PARTICLES = 1100;
const PANELS = 9;
let template: HTMLTemplateElement | undefined;

function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function opacityPaths() {
  return Array.from({ length: OPACITY_LEVELS }, () => '');
}

// Batch circles of similar opacity into one path. The path data stays fixed
// while CSS rotates the two hemisphere layers.
function addDot(paths: string[], x: number, y: number, radius: number, opacity: number) {
  const level = Math.max(1, Math.round(opacity * OPACITY_LEVELS));
  const r = radius.toFixed(4);
  const diameter = (radius * 2).toFixed(4);
  paths[level - 1] +=
    `M${(x - radius).toFixed(4)} ${y.toFixed(4)}` +
    `a${r} ${r} 0 1 0 ${diameter} 0a${r} ${r} 0 1 0 -${diameter} 0z`;
}

function pathMarkup(paths: string[], className = '') {
  return paths
    .map((path, index) =>
      path
        ? `<path class="${className}" opacity="${(index + 1) / OPACITY_LEVELS}" d="${path}"/>`
        : '',
    )
    .join('');
}

function particleLayers() {
  const front = Array.from({ length: 3 }, opacityPaths);
  const back = Array.from({ length: 3 }, opacityPaths);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const pitchCos = Math.cos(0.3);
  const pitchSin = Math.sin(0.3);
  for (let index = 0; index < PARTICLES; index++) {
    const y = 1 - (index / (PARTICLES - 1)) * 2;
    const ringRadius = Math.sqrt(1 - y * y);
    const x = Math.cos(goldenAngle * index) * ringRadius;
    const z = Math.sin(goldenAngle * index) * ringRadius;
    const projectedY = y * pitchCos - z * pitchSin;
    const depth = y * pitchSin + z * pitchCos;
    const edgeLight = (1 - Math.abs(depth)) ** 1.8;
    const radius = 0.019 * (0.85 + edgeLight * 0.7) * (0.8 + ((index * 7919) % 100) / 160);
    const turn = (y * 2.4 + Math.atan2(z, x)) / TAU;
    const tint = Math.floor((turn - Math.floor(turn)) * 3);
    const opacity = (0.2 + 0.8 * edgeLight) * (0.75 + 0.25 * depth);
    const layers = depth >= 0 ? front : back;
    addDot(layers[tint], x, -projectedY, radius, opacity);
  }

  const dust = opacityPaths();
  const random = seededRandom(7);
  for (let index = 0; index < 220; index++) {
    const angle = random() * TAU;
    const distance = 0.55 + random() ** 0.7 * 1.35;
    addDot(
      dust,
      Math.cos(angle) * distance,
      Math.sin(angle) * distance * 0.78,
      0.012 + random() * 0.016,
      0.25 + random() * 0.6,
    );
  }

  const sphere = (layers: string[][]) => `<svg class="fo-dots" viewBox="-1.15 -1.15 2.3 2.3">
    ${layers.map((paths, tint) => pathMarkup(paths, `fo-tint${tint}`)).join('')}
  </svg>`;
  return {
    front: sphere(front),
    back: sphere(back),
    dust: `<svg class="fo-dots fo-dust-dots" viewBox="-2 -2 4 4">${pathMarkup(dust)}</svg>`,
  };
}

function orbLayers() {
  if (template) return template.content.cloneNode(true);

  const particles = particleLayers();
  const baseRings = Array.from({ length: 6 }, (_, index) => {
    const radius = (index + 1) / 6;
    return `<ellipse class="fo-base-ring" style="--i:${index + 1}" rx="${radius}" ry="${radius}"/>`;
  }).join('');
  const rings = `
    <div class="fo-ring" style="--r:1.52;--tilt:6deg"><div class="fo-track"></div><div class="fo-arc"></div></div>
    <div class="fo-ring fo-ring-b" style="--r:1.74;--tilt:-4deg"><div class="fo-track"></div><div class="fo-arc"></div></div>`;
  // The two depth copies cross-fade at the sides without restacking.
  const panels = Array.from({ length: PANELS }, (_, index) => {
    const turn = index / PANELS;
    const angle = turn * TAU;
    const depth = Math.cos(angle);
    const style = [
      `--delay:${-turn * 36}s`,
      `--y:${((index * 37) % 11) - 5}`,
      `--still-x:${(Math.sin(angle) * 0.4).toFixed(3)}`,
      `--still-y:${(depth * 0.12).toFixed(3)}`,
      `--still-width:${Math.abs(depth).toFixed(3)}`,
      `--still-back:${depth < 0 ? 0.45 : 0}`,
      `--still-front:${depth >= 0 ? 0.9 : 0}`,
    ].join(';');
    return index % 3 === 2
      ? `<div class="fo-panel fo-strip" style="${style}"></div>`
      : `<div class="fo-panel" style="${style}"><i></i><i></i><i></i></div>`;
  }).join('');

  template = document.createElement('template');
  template.innerHTML = `
    <div class="fo-halo"></div>
    <div class="fo-beam"></div>
    <svg class="fo-base" viewBox="-1 -1 2 2" preserveAspectRatio="none">${baseRings}</svg>
    <div class="fo-layer fo-far">
      <div class="fo-rings fo-rings-back">${rings}</div>
      <div class="fo-dust">${particles.dust}</div>
    </div>
    <div class="fo-panels">${panels}</div>
    <div class="fo-panels fo-panels-front">${panels}</div>
    <div class="fo-layer fo-mid">
      <div class="fo-ball">
        <div class="fo-spin fo-spin-back">${particles.back}</div>
        <div class="fo-spin fo-spin-front">${particles.front}</div>
        <div class="fo-scan"></div>
        <div class="fo-waves"><b></b><b></b><b></b></div>
        <div class="fo-core"></div>
      </div>
    </div>
    <div class="fo-layer fo-near"><div class="fo-rings fo-rings-front">${rings}</div></div>`;
  return template.content.cloneNode(true);
}

export class OrbRenderer {
  private root: HTMLDivElement | null = null;
  private state: PresenceState = 'offline';
  private paused = false;
  private size = 0;

  private rest = (event: AnimationEvent) => {
    if (event.animationName === 'fo-ready-turn' && this.root?.dataset.state === 'ready') {
      this.root.classList.add('is-resting');
    }
  };

  mount(container: HTMLElement) {
    const root = document.createElement('div');
    root.className = 'flat-orb';
    root.setAttribute('aria-hidden', 'true');
    root.append(orbLayers());
    root.addEventListener('animationend', this.rest);
    this.root = root;
    this.size ||= container.clientWidth;
    this.applyState();
    this.applySize();
    root.classList.toggle('is-paused', this.paused);
    container.append(root);
  }

  private applyState() {
    if (!this.root || this.root.dataset.state === this.state) return;
    this.root.dataset.state = this.state;
    this.root.classList.remove('is-resting');
  }

  setState(state: PresenceState) {
    this.state = state;
    if (!this.paused) this.applyState();
  }

  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    if (!paused) {
      this.applyState();
      this.applySize();
    }
    this.root?.classList.toggle('is-paused', paused);
  }

  private applySize() {
    if (this.size > 0) this.root?.style.setProperty('--size', `${this.size}px`);
  }

  resize(size: number) {
    if (size <= 0 || size === this.size) return;
    this.size = size;
    if (!this.paused) this.applySize();
  }

  destroy() {
    this.root?.removeEventListener('animationend', this.rest);
    this.root?.remove();
    this.root = null;
  }
}
