import { MonoAudio } from './audio/monoAudio';
import { drawSpecCard, exportSpecCard, type SpecCardData } from './card/specCard';
import { CHLADNI_PRESETS, ChladniField, FREQ_MAX, FREQ_MIN, modeForFrequency, type ChladniMode } from './physics/chladni';
import { PlatterPhysics, type RpmMode } from './physics/platter';
import { WooferPhysics } from './physics/woofer';
import { TONEARM_REST_YAW, tonearmYawForRadius } from './three/dimensions';
import { FINISHES, type FinishId } from './three/materials';
import type { CalloutId, ModelPose } from './three/mono01';
import { ShotTimeline, type ShotId, type ShotState } from './three/shotTimeline';
import { Stage, type ScreenPoint } from './three/stage';
import { FallbackStage } from './ui/fallback2d';
import { PhysicsHud } from './ui/hud';
import { SurfaceInteraction, type SurfaceHitTester } from './ui/interaction';
import { Knob } from './ui/knob';
import { ReservationDemo } from './ui/reserve';

/**
 * MONO-01 런칭 페이지 진입점.
 * 매 프레임 순서: (1) 레이아웃 읽기(스크롤·프레이밍 박스) → (2) 물리 3종 → (3) WebGL/2D 렌더 → (4) DOM 쓰기.
 * 읽기와 쓰기를 한 프레임 안에서 섞지 않아 강제 동기 레이아웃이 생기지 않는다.
 */

declare global {
  interface Window {
    __MONO01__?: unknown;
  }
}

// ───────────────────────── DOM ─────────────────────────
function $(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`MONO-01: ${selector} 요소가 없습니다.`);
  return el;
}
const $$ = (selector: string): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(selector));

const html = document.documentElement;
let canvas = $('#stage') as HTMLCanvasElement;
const live = $('#live');
const soundButtons = $$('[data-sound-toggle]');
const motionButton = $('#motion-toggle');
const physicsButton = $('#physics-toggle');
const hudEl = $('#hud');
const leadersEl = $('#leaders');
const s2Sticky = $('.explode__sticky');
const navLinks = $$('.topnav a');
const chipButtons = $$('[data-hz]');
const rpmButtons = $$('[data-rpm]');
const finishButtons = $$('[data-finish]');
const cardCanvas = $('#card-preview') as HTMLCanvasElement;
const cardStatus = $('#card-status');
const sections = {
  s1: $('#s1'),
  s2: $('#s2'),
  s3: $('#s3'),
  s4: $('#s4'),
  s5: $('#s5'),
};
const frameS2 = $('[data-frame="s2"]');
const galleryInline = $('[data-frame="gallery-inline"]');
const gallerySticky = $('[data-frame="gallery-sticky"]');
const frames: Record<ShotId, HTMLElement> = {
  hero: $('[data-frame="hero"]'),
  s2a: frameS2,
  s2b: frameS2,
  lab: $('[data-frame="lab"]'),
  gallery: gallerySticky,
  footer: $('[data-frame="footer"]'),
};
const meters = {
  hz: $$('[data-meter="hz"]'),
  rpm: $$('[data-meter="rpm"]'),
  amp: $$('[data-meter="amp"]'),
  mode: $$('[data-meter="mode"]'),
  res: $$('[data-meter="res"]'),
};

interface CalloutView {
  id: CalloutId;
  el: HTMLElement;
  group: SVGGElement;
  path: SVGPathElement;
  dot: SVGCircleElement;
  num: SVGTextElement;
  rect: DOMRect | null;
  pt: ScreenPoint;
}

const callouts: CalloutView[] = (['drive', 'plate', 'chassis'] as const).map((id) => {
  const group = leadersEl.querySelector<SVGGElement>(`[data-leader="${id}"]`);
  if (!group) throw new Error(`MONO-01: leader ${id} 없음`);
  return {
    id,
    el: $(`[data-callout="${id}"]`),
    group,
    path: group.querySelector('path') as SVGPathElement,
    dot: group.querySelector('circle') as SVGCircleElement,
    num: group.querySelector('text') as SVGTextElement,
    rect: null,
    pt: { x: 0, y: 0, visible: false },
  };
});

// ───────────────────────── 상태 ─────────────────────────
const coarse = window.matchMedia('(pointer: coarse)').matches;
const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const smallAtStart = window.innerWidth < 820 || coarse;

let freq = 144;
let amp = 0.8;
let finish: FinishId = 'silver';
let reducedManual: boolean | null = null;
let reduced = reduceQuery.matches;
let rpmUserSet = false;
let physicsView = false;
let mode: ChladniMode = modeForFrequency(freq);

const PARTICLE_MAX = 2400;
const PARTICLE_MIN_MOBILE = 1600;
const field = new ChladniField(PARTICLE_MAX, smallAtStart ? 2000 : PARTICLE_MAX);
const platter = new PlatterPhysics(tonearmYawForRadius, TONEARM_REST_YAW);
const woofer = new WooferPhysics();
const audio = new MonoAudio();
const hud = new PhysicsHud(hudEl);
const timeline = new ShotTimeline(frames, sections);

let stage: Stage | null = null;
let fallback: FallbackStage | null = null;

const pose: ModelPose = {
  explode: 0,
  lidAngle: 0,
  platterTheta: 0,
  strobe33: 0,
  strobe45: 0,
  armYaw: TONEARM_REST_YAW,
  armLift: 1,
  armWobble: 0,
  dialFreq: 0,
  dialAmp: 0,
  wooferZ: 0,
  floorShadow: 0.85,
  platePulse: 0,
};

const viewport = { w: 1, h: 1 };
const perf = { ema: 16.7, fps: 60, slow: 0, fast: 0, dprScale: 1, dprCap: 1.5, dprFloor: 1 };
const clock = { last: performance.now(), time: 0 };
let surfacesLive = false;
let userOnPlate = false;
let forceRender = 2;
let needsMeasure = true;
let lastTone: 'dark' | 'light' | '' = '';
let lastPageBg = '';
let lastNav = '';
let lastActiveCallout = '';
let leadersShown = false;
let meterClock = 0;
let audioClock = 0;
let cardClock = 0;
let cardDirty = true;
let s4Near = false;
const sectionTops: { id: string; top: number }[] = [];

const sweep = { active: false, t: 0, dur: 1.15, lastX: 0, lastY: 0 };

// ───────────────────────── 유틸 ─────────────────────────
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

let liveTimer = 0;
function announce(text: string): void {
  window.clearTimeout(liveTimer);
  live.textContent = '';
  liveTimer = window.setTimeout(() => {
    live.textContent = text;
  }, 60);
}

function fmtMode(v: number): string {
  return Math.abs(v - Math.round(v)) < 0.02 ? String(Math.round(v)) : v.toFixed(2);
}

function rpmLabel(): string {
  if (platter.mode === 'rpm33') return '33⅓ RPM';
  if (platter.mode === 'rpm45') return '45 RPM';
  return '정지';
}

// ───────────────────────── 컨트롤 ─────────────────────────
function applyMode(): void {
  mode = modeForFrequency(freq);
  field.setMode(mode.n, mode.m, amp * (0.35 + 0.65 * mode.resonance));
  chipButtons.forEach((b) => b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.hz) - freq) < 0.5)));
  cardDirty = true;
}

let lastKnobFreq = freq;
const knobFreq = new Knob($('#knob-freq'), {
  min: FREQ_MIN,
  max: FREQ_MAX,
  value: freq,
  step: 1,
  log: true,
  format: (v) => `${Math.round(v)} Hz`,
  onInput: (v) => {
    const jump = Math.abs(Math.log(v / lastKnobFreq));
    lastKnobFreq = v;
    freq = v;
    applyMode();
    if (jump > 0.01) field.agitate(Math.min(0.7, jump * 5) * amp);
  },
});

const knobAmp = new Knob($('#knob-amp'), {
  min: 0,
  max: 100,
  value: amp * 100,
  step: 1,
  format: (v) => `${Math.round(v)}%`,
  onInput: (v) => {
    amp = v / 100;
    applyMode();
  },
});

function setFrequencyPreset(hz: number): void {
  freq = hz;
  lastKnobFreq = hz;
  knobFreq.setValue(hz, false);
  applyMode();
  field.agitate((reduced ? 0.5 : 1.15) * Math.max(0.35, amp));
  woofer.kick(0.35 * amp);
  const p = CHLADNI_PRESETS.find((q) => q.hz === hz);
  if (p) announce(`${hz} Hz, 모드 n=${p.n}, m=${p.m} · ${p.label}`);
}

chipButtons.forEach((b) => b.addEventListener('click', () => setFrequencyPreset(Number(b.dataset.hz))));

function syncRpmUI(): void {
  rpmButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rpm === platter.mode)));
}

function setRpm(m: RpmMode, user: boolean): void {
  platter.setMode(m);
  if (user) rpmUserSet = true;
  syncRpmUI();
  cardDirty = true;
}

rpmButtons.forEach((b) =>
  b.addEventListener('click', () => {
    setRpm(b.dataset.rpm as RpmMode, true);
    announce(`플래터 ${rpmLabel()}`);
  }),
);

$('#spin-btn').addEventListener('click', () => {
  platter.impulse(reduced ? 2.5 : 7.5);
  announce('플래터를 손으로 밀었습니다');
});

function startSweep(): void {
  if (reduced) {
    field.agitate(1.1 * Math.max(0.4, amp));
    return;
  }
  sweep.active = true;
  sweep.t = 0;
  sweep.lastX = -0.86;
  sweep.lastY = -0.3;
}
$('#sweep-btn').addEventListener('click', startSweep);

function setFinish(id: FinishId): void {
  finish = id;
  stage?.setFinish(id, reduced);
  finishButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.finish === id)));
  reserve.refreshFinish();
  cardDirty = true;
  announce(`마감 ${FINISHES[id].name}`);
}
finishButtons.forEach((b) => b.addEventListener('click', () => setFinish(b.dataset.finish as FinishId)));

// 소리: 기본 꺼짐. 버튼을 누른 순간에만 AudioContext 생성
function syncSoundUI(): void {
  const on = audio.isEnabled();
  soundButtons.forEach((b) => {
    b.setAttribute('aria-pressed', String(on));
    const label = b.querySelector('[data-sound-label]');
    if (label) label.textContent = on ? b.dataset.onLabel ?? '소리 켬' : b.dataset.offLabel ?? '소리 끔';
  });
}
let soundBusy = false;
async function toggleSound(): Promise<void> {
  if (soundBusy) return;
  soundBusy = true;
  try {
    if (audio.isEnabled()) {
      audio.disable();
      announce('소리를 껐습니다');
    } else {
      const ok = await audio.enable();
      announce(ok ? '소리를 켰습니다' : '이 브라우저에서는 소리를 켤 수 없습니다');
    }
  } finally {
    soundBusy = false;
    syncSoundUI();
  }
}
soundButtons.forEach((b) => b.addEventListener('click', () => void toggleSound()));

// 모션 줄이기: 시스템 설정 자동 감지 + 수동 토글
function applyReduced(): void {
  const next = reducedManual ?? reduceQuery.matches;
  const changed = next !== reduced;
  reduced = next;
  html.classList.toggle('reduce-motion', reduced);
  motionButton.setAttribute('aria-pressed', String(reduced));
  knobFreq.setReduced(reduced);
  knobAmp.setReduced(reduced);
  if (changed && reduced && !rpmUserSet) setRpm('stop', false);
  if (changed && !reduced && !rpmUserSet && platter.mode === 'stop') setRpm('rpm33', false);
  if (reduced) sweep.active = false;
}
motionButton.addEventListener('click', () => {
  reducedManual = !reduced;
  applyReduced();
  announce(reduced ? '모션 줄이기를 켰습니다. 카메라는 단계 전환, 장식 애니메이션은 멈춥니다.' : '모션 줄이기를 껐습니다');
});
reduceQuery.addEventListener('change', () => {
  if (reducedManual === null) applyReduced();
});

// 물리 보기(HUD + 힘 벡터/토크 오버레이), 기본 OFF
function setPhysicsView(on: boolean): void {
  physicsView = on;
  hud.setVisible(on);
  stage?.setOverlayVisible(on);
  physicsButton.setAttribute('aria-pressed', String(on));
}
physicsButton.addEventListener('click', () => {
  setPhysicsView(!physicsView);
  announce(physicsView ? '물리 보기를 켰습니다' : '물리 보기를 껐습니다');
});
$('#hud-close').addEventListener('click', () => {
  setPhysicsView(false);
  physicsButton.focus();
});
hudEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  setPhysicsView(false);
  physicsButton.focus();
  announce('물리 보기를 껐습니다');
});

// 데모 청음 예약(100% 로컬)
const reserve = new ReservationDemo(
  $('#reserve-form') as HTMLFormElement,
  $('#reserve-confirm'),
  () => FINISHES[finish].name,
  (id) => {
    cardDirty = true;
    if (id) announce(`데모 예약 번호 ${id}가 만들어졌습니다. 서버로 전송된 정보는 없습니다.`);
  },
);

// 스펙 카드 PNG
function cardData(): SpecCardData {
  return {
    finishName: FINISHES[finish].name,
    finishFlat: FINISHES[finish].flat,
    freq,
    n: mode.n,
    m: mode.m,
    amplitude: amp,
    resonance: mode.resonance,
    rpmLabel: rpmLabel(),
    reservation: reserve.reservation,
    date: new Date(),
    px: field.px,
    py: field.py,
    seed: field.seed,
    count: field.count,
  };
}

function drawCardPreview(): void {
  const ctx = cardCanvas.getContext('2d');
  if (!ctx) return;
  const w = cardCanvas.clientWidth || 320;
  const h = cardCanvas.clientHeight || 400;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (cardCanvas.width !== bw || cardCanvas.height !== bh) {
    cardCanvas.width = bw;
    cardCanvas.height = bh;
  }
  drawSpecCard(ctx, bw, bh, cardData());
}

$('#card-save').addEventListener('click', () => {
  cardStatus.textContent = 'PNG를 그리는 중입니다…';
  void exportSpecCard(cardData()).then((ok) => {
    cardStatus.textContent = ok
      ? `MONO-01-spec-card-${Math.round(freq)}Hz.png 파일을 저장했습니다. 브라우저 안에서만 만들어졌습니다.`
      : '이 브라우저에서는 PNG를 만들 수 없습니다.';
  });
});

// ───────────────────────── 표면 직접 조작 ─────────────────────────
const tester: SurfaceHitTester = {
  hit(x, y, only) {
    if (!only && !surfacesLive) return null;
    if (stage?.ready) return stage.hit(x, y, only);
    if (fallback) return fallback.hit(x, y, only);
    return null;
  },
};

new SurfaceInteraction(tester, {
  platterDown: (angle, t) => platter.beginGrab(angle, t),
  platterMove: (angle, t) => platter.moveGrab(angle, t),
  platterUp: () => platter.endGrab(),
  plateDown: (u, v) => {
    userOnPlate = true;
    sweep.active = false;
    field.pointerActive = true;
    field.pointerX = u;
    field.pointerY = v;
    field.pointerVX = 0;
    field.pointerVY = 0;
  },
  plateMove: (u, v, vu, vv) => {
    field.pointerX = u;
    field.pointerY = v;
    field.pointerVX = vu;
    field.pointerVY = vv;
  },
  plateUp: () => {
    userOnPlate = false;
    field.pointerActive = false;
  },
});

// ───────────────────────── 레이아웃 ─────────────────────────
function dprTarget(): number {
  const device = window.devicePixelRatio || 1;
  return Math.max(Math.min(device, perf.dprFloor), Math.min(device, perf.dprCap) * perf.dprScale);
}

function onResize(): void {
  viewport.w = canvas.clientWidth || window.innerWidth;
  viewport.h = canvas.clientHeight || window.innerHeight;
  const small = window.innerWidth < 820 || coarse;
  perf.dprCap = small ? 1.25 : 1.5;
  if (stage) stage.resize(viewport.w, viewport.h, dprTarget());
  if (fallback) fallback.resize(viewport.w, viewport.h, dprTarget());
  needsMeasure = true;
  cardDirty = true;
  forceRender = 2;
}

function measure(): void {
  // 데스크톱은 스티키 프레임, 모바일(한 열)은 본문 안 프레임에 3D를 맞춘다
  frames.gallery = getComputedStyle(gallerySticky).display !== 'none' ? gallerySticky : galleryInline;
  timeline.measure(viewport.w, viewport.h);
  sectionTops.length = 0;
  for (const [id, el] of Object.entries(sections)) sectionTops.push({ id, top: el.getBoundingClientRect().top + window.scrollY });
  needsMeasure = false;
}

window.addEventListener('resize', onResize);
new ResizeObserver(() => {
  needsMeasure = true;
}).observe(document.body);
document.fonts?.addEventListener('loadingdone', () => {
  needsMeasure = true;
  cardDirty = true;
  stage?.refreshCanvasTextures();
});

// ───────────────────────── 렌더 백엔드 ─────────────────────────
function startFallback(): void {
  if (stage) {
    // WebGL 컨텍스트가 묶인 캔버스에는 2D 컨텍스트를 만들 수 없으므로 교체
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    canvas = fresh;
    stage = null;
  }
  html.classList.add('no-webgl');
  fallback = new FallbackStage(canvas);
  const note = document.createElement('p');
  note.className = 'fallback-note';
  note.textContent = 'WebGL을 쓸 수 없는 환경이라 같은 물리 엔진을 2D 정밀 도면으로 보여 줍니다. 모든 조작은 그대로 동작합니다.';
  document.querySelector('.hero__more')?.append(note);
  onResize();
  revealCanvas();
}

function revealCanvas(): void {
  canvas.style.transition = reduced ? 'none' : 'opacity 700ms cubic-bezier(0.22, 1, 0.36, 1)';
  canvas.style.opacity = '1';
}

async function startStage(): Promise<void> {
  const gl = Stage.createContext(canvas);
  if (!gl) {
    startFallback();
    return;
  }
  try {
    canvas.style.opacity = '0';
    stage = new Stage(canvas, gl, smallAtStart);
    onResize();
    stage.onRestored = () => {
      forceRender = 3;
    };
    await stage.init(finish, field);
    stage.setOverlayVisible(physicsView);
    if (document.fonts?.status === 'loaded') stage.refreshCanvasTextures();
    html.classList.add('webgl-ready');
    forceRender = 3;
    revealCanvas();
  } catch (err) {
    console.info('MONO-01: WebGL 초기화 실패, 2D 폴백으로 전환합니다.', err);
    startFallback();
  }
}

// ───────────────────────── 프레임 루프 ─────────────────────────
function adaptQuality(dt: number, rendering: boolean): void {
  if (dt > 0.25) return; // 탭 전환·일시 정지 직후 프레임은 무시
  const ms = dt * 1000;
  perf.ema += (ms - perf.ema) * 0.08;
  perf.fps = 1000 / perf.ema;
  if (!rendering) return;
  if (perf.ema > 19.5) {
    perf.slow += dt;
    perf.fast = 0;
  } else if (perf.ema < 12.5) {
    perf.fast += dt;
    perf.slow = 0;
  } else {
    perf.slow = Math.max(0, perf.slow - dt);
    perf.fast = 0;
  }
  const small = window.innerWidth < 820 || coarse;
  if (perf.slow > 1.5) {
    perf.slow = 0;
    perf.ema = 16.7;
    const device = window.devicePixelRatio || 1;
    const current = dprTarget();
    if (current > Math.min(device, perf.dprFloor) + 0.01) {
      perf.dprScale = Math.max(0.5, perf.dprScale - 0.12);
      onResize();
    } else if (small && field.count > PARTICLE_MIN_MOBILE) {
      field.setCount(field.count - 200);
    }
  } else if (perf.fast > 6) {
    perf.fast = 0;
    if (perf.dprScale < 1) {
      perf.dprScale = Math.min(1, perf.dprScale + 0.1);
      onResize();
    } else if (field.count < (small ? 2000 : PARTICLE_MAX)) {
      field.setCount(field.count + 200);
    }
  }
}

function updateSweep(dt: number): void {
  if (!sweep.active || userOnPlate) return;
  sweep.t += dt;
  const k = clamp01(sweep.t / sweep.dur);
  const e = k * k * (3 - 2 * k);
  const x = -0.86 + 1.72 * e;
  const y = -0.3 + 0.6 * e + Math.sin(e * Math.PI * 2) * 0.22;
  field.pointerActive = true;
  field.pointerX = x;
  field.pointerY = y;
  field.pointerVX = (x - sweep.lastX) / Math.max(1e-3, dt);
  field.pointerVY = (y - sweep.lastY) / Math.max(1e-3, dt);
  sweep.lastX = x;
  sweep.lastY = y;
  if (k >= 1) {
    sweep.active = false;
    field.pointerActive = false;
  }
}

function regionVisible(shot: ShotState): boolean {
  const r = shot.region;
  const m = 40;
  return r.y + r.h > -m && r.y < viewport.h + m && r.x + r.w > -m && r.x < viewport.w + m && r.w > 2 && r.h > 2;
}

function updateNav(scrollY: number): void {
  const probe = scrollY + viewport.h * 0.42;
  let current = 's1';
  for (const s of sectionTops) if (s.top <= probe) current = s.id;
  if (current === lastNav) return;
  lastNav = current;
  navLinks.forEach((a) => {
    if (a.getAttribute('href') === `#${current}`) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
}

function updateTone(bg: number, pageBg: string): void {
  const tone = bg >= 0.5 ? 'light' : 'dark';
  if (tone !== lastTone) {
    lastTone = tone;
    html.classList.toggle('tone-light', tone === 'light');
    html.classList.toggle('tone-dark', tone === 'dark');
  }
  if (pageBg !== lastPageBg) {
    lastPageBg = pageBg;
    html.style.setProperty('--page-bg', pageBg);
  }
}

function pageBgCss(bg: number): string {
  if (stage) return stage.bgColor.getStyle();
  const a = [11, 12, 15];
  const b = [242, 239, 233];
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * bg));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function updateLeaders(shot: ShotState, alpha: number, stickyRectBottom: number): void {
  const show = alpha > 0.01 && stage?.ready === true && shot.region.w > 2;
  if (!show) {
    if (leadersShown) {
      leadersEl.style.opacity = '0';
      leadersShown = false;
    }
    return;
  }
  leadersShown = true;
  leadersEl.style.opacity = alpha.toFixed(3);
  const lines = !timeline.mobile;
  for (const c of callouts) {
    const p = c.pt;
    if (!p.visible) {
      c.group.style.display = 'none';
      continue;
    }
    c.group.style.display = '';
    c.dot.setAttribute('cx', p.x.toFixed(1));
    c.dot.setAttribute('cy', p.y.toFixed(1));
    c.num.setAttribute('x', (p.x + 10).toFixed(1));
    c.num.setAttribute('y', (p.y - 10).toFixed(1));
    if (lines && c.rect && c.rect.bottom <= stickyRectBottom + 1) {
      const sx = c.rect.right + 16;
      const sy = c.rect.top + 18;
      const mx = Math.min(p.x - 12, sx + 36);
      c.path.setAttribute('d', `M${sx.toFixed(1)} ${sy.toFixed(1)}H${mx.toFixed(1)}L${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    } else {
      c.path.removeAttribute('d');
    }
  }
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  let dt = (now - clock.last) / 1000;
  clock.last = now;
  if (!(dt > 0)) dt = 1 / 60;
  const rawDt = dt;
  dt = Math.min(dt, 0.1);
  clock.time += dt;

  // (1) 읽기
  if (needsMeasure) measure();
  const scrollY = window.scrollY;
  const shot = timeline.evaluate(scrollY, dt, reduced);
  const visible = regionVisible(shot);
  const inS2 = shot.dominant === 's2a' || shot.dominant === 's2b';
  let stickyBottom = 0;
  if (inS2 || leadersShown) {
    stickyBottom = s2Sticky.getBoundingClientRect().bottom;
    for (const c of callouts) c.rect = c.el.getBoundingClientRect();
  }
  const cardDue = cardClock - dt <= 0;
  if (cardDue) {
    const r = cardCanvas.getBoundingClientRect();
    s4Near = r.bottom > -200 && r.top < viewport.h + 200;
  }

  // (2) 물리
  updateSweep(dt);
  if (!userOnPlate && !sweep.active) {
    const decay = Math.exp(-dt * 12);
    field.pointerVX *= decay;
    field.pointerVY *= decay;
  }
  platter.step(dt, reduced);
  woofer.step(dt, freq, reduced ? amp * 0.35 : amp);
  const rendering = visible || forceRender > 0;
  if (rendering || s4Near) field.step(dt, reduced);

  pose.explode = shot.spec.explode;
  pose.lidAngle = (shot.spec.lid * Math.PI) / 180;
  pose.platterTheta = platter.theta;
  pose.strobe33 = platter.strobe33;
  pose.strobe45 = platter.strobe45;
  pose.armYaw = platter.armYaw;
  pose.armLift = platter.armLift;
  pose.armWobble = reduced ? 0 : platter.warpWobble();
  pose.dialFreq = knobFreq.angle();
  pose.dialAmp = knobAmp.angle();
  pose.wooferZ = woofer.z;
  pose.floorShadow = shot.spec.shadow;
  surfacesLive = visible && shot.spec.explode < 0.05 && shot.spec.lid > 20;

  // (3) 렌더
  const hop = reduced ? 0 : 0.012 * field.intensity;
  if (stage) {
    stage.frame(shot, pose, field, clock.time, dt, hop, true, rendering);
    stage.updateOverlay(field, platter.tauMotor + platter.tauHand + platter.tauFriction);
    if (inS2 || leadersShown) for (const c of callouts) stage.projectCallout(c.id, c.pt);
  } else if (fallback && !rendering) {
    fallback.clear(shot.spec.bg);
  } else if (fallback) {
    fallback.frame({
      region: shot.region,
      bg: shot.spec.bg,
      deck: shot.spec.deck,
      theta: platter.theta,
      strobe33: platter.strobe33,
      strobe45: platter.strobe45,
      armYaw: platter.armYaw,
      armLift: platter.armLift,
      dialFreq: knobFreq.angle(),
      dialAmp: knobAmp.angle(),
      finish: FINISHES[finish],
      field,
      particlesOn: true,
    });
  }
  if (forceRender > 0) forceRender--;
  adaptQuality(rawDt, rendering);

  // (4) DOM 쓰기
  knobFreq.tick(dt);
  knobAmp.tick(dt);
  updateTone(shot.spec.bg, pageBgCss(shot.spec.bg));
  updateNav(scrollY);
  const leaderAlpha = inS2 || leadersShown ? smooth(0.35, 0.8, shot.spec.explode) * clamp01((stickyBottom - viewport.h * 0.45) / (viewport.h * 0.4)) : 0;
  updateLeaders(shot, leaderAlpha, stickyBottom);
  let active = '';
  if (inS2) {
    const e = shot.explodeSection;
    active = e < 0.62 ? '' : e < 0.75 ? 'drive' : e < 0.88 ? 'plate' : 'chassis';
  }
  if (active !== lastActiveCallout) {
    lastActiveCallout = active;
    for (const c of callouts) {
      c.el.classList.toggle('is-active', c.id === active);
      c.group.classList.toggle('is-active', c.id === active);
    }
  }

  meterClock -= dt;
  if (meterClock <= 0) {
    meterClock = 1 / 15;
    const rpmText = Math.abs(platter.rpm()).toFixed(1);
    const set = (els: HTMLElement[], v: string) => {
      for (const el of els) if (el.textContent !== v) el.textContent = v;
    };
    set(meters.hz, String(Math.round(freq)));
    set(meters.rpm, rpmText);
    set(meters.amp, String(Math.round(amp * 100)));
    set(meters.mode, `${fmtMode(mode.n)}, ${fmtMode(mode.m)}`);
    set(meters.res, String(Math.round(mode.resonance * 100)));
  }

  audioClock -= dt;
  if (audioClock <= 0 && audio.isEnabled()) {
    audioClock = 1 / 30;
    audio.update(freq, amp, mode.resonance, platter.omega, platter.theta);
  }

  cardClock -= dt;
  if (cardDue) {
    cardClock = 0.45;
    if (s4Near || cardDirty) {
      drawCardPreview();
      cardDirty = false;
    }
  }

  if (physicsView) {
    const st = stage?.stats();
    hud.update(dt, {
      fps: perf.fps,
      frameMs: perf.ema,
      calls: st?.calls ?? 0,
      triangles: st?.triangles ?? 0,
      dpr: stage ? stage.getPixelRatio() : dprTarget(),
      renderer: stage ? 'WebGL2 · MSAA' : '2D 폴백',
      particles: field.count,
      contacts: field.contacts,
      boundary: field.boundaryHits,
      meanForce: field.meanForce,
      omega: platter.omega,
      rpm: platter.rpm(),
      tauMotor: platter.tauMotor,
      tauHand: platter.tauHand,
      tauFriction: platter.tauFriction,
      wooferZ: woofer.z,
      wooferHz: woofer.displayHz,
      mode: `${fmtMode(mode.n)}, ${fmtMode(mode.m)}`,
      resonance: mode.resonance,
    });
  }
}

// ───────────────────────── 시작 ─────────────────────────
applyMode();
syncRpmUI();
syncSoundUI();
html.classList.toggle('reduce-motion', reduced);
motionButton.setAttribute('aria-pressed', String(reduced));
knobFreq.setReduced(reduced);
knobAmp.setReduced(reduced);
if (reduced) setRpm('stop', false);
finishButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.finish === finish)));
onResize();
measure();
requestAnimationFrame((t) => {
  clock.last = t;
  requestAnimationFrame(frame);
});
void startStage();

// 검증용 훅(Verifier): 통계·컨텍스트 손실 재현·AudioContext 수
window.__MONO01__ = {
  stats: () => ({
    renderer: stage ? 'webgl2' : fallback ? '2d-fallback' : 'none',
    ready: stage?.ready ?? Boolean(fallback),
    fps: Math.round(perf.fps * 10) / 10,
    frameMs: Math.round(perf.ema * 100) / 100,
    particles: field.count,
    reduced,
    sound: audio.isEnabled(),
    audioContexts: MonoAudio.contextsCreated,
    contextLost: stage?.contextLost ?? false,
    ...(stage ? stage.stats() : {}),
  }),
  loseContext: (ms?: number) => stage?.simulateContextLoss(ms) ?? false,
  audioContexts: () => MonoAudio.contextsCreated,
  platter: () => ({ ...platter.telemetry(), mode: platter.mode, theta: platter.theta }),
  surfacePoint: (kind: 'platter' | 'plate', u = 0, v = 0) => {
    const out: ScreenPoint = { x: 0, y: 0, visible: false };
    if (stage?.ready) stage.projectSurface(kind, u, v, out);
    return { ...out, live: surfacesLive };
  },
  state: () => ({ freq, amp, finish, reduced, physicsView, reservation: reserve.reservation, pointerActive: field.pointerActive }),
  chladni: () => ({ n: field.n, m: field.m, intensity: field.intensity, contacts: field.contacts, count: field.count }),
};
