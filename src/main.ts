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
const sectionIds = ['s1', 's2', 's3', 's4', 's5'] as const;
const topbarEl = $('.topbar');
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
  title: HTMLElement;
  group: SVGGElement;
  path: SVGPathElement;
  dot: SVGCircleElement;
  num: SVGTextElement;
  rect: DOMRect | null;
  titleRect: DOMRect | null;
  pt: ScreenPoint;
}

const callouts: CalloutView[] = (['drive', 'chassis', 'plate'] as const).map((id) => {
  const group = leadersEl.querySelector<SVGGElement>(`[data-leader="${id}"]`);
  if (!group) throw new Error(`MONO-01: leader ${id} 없음`);
  const el = $(`[data-callout="${id}"]`);
  return {
    id,
    el,
    title: el.querySelector<HTMLElement>('.callout__title') ?? el,
    group,
    path: group.querySelector('path') as SVGPathElement,
    dot: group.querySelector('circle') as SVGCircleElement,
    num: group.querySelector('text') as SVGTextElement,
    rect: null,
    titleRect: null,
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
  dialFreq: 0,
  dialAmp: 0,
  wooferZ: 0,
  floorShadow: 0.85,
};

const viewport = { w: 1, h: 1 };
const perf = { ema: 16.7, fps: 60, slow: 0, fast: 0, dprScale: 1, dprCap: 1.5, dprFloor: 1 };
const clock = { last: performance.now(), time: 0 };
let surfacesLive = false;
let userOnPlate = false;
let forceRender = 2;
let needsMeasure = true;
let lastTone: 'dark' | 'light' | '' = '';
let lastNav = '';
let lastActiveCallout = '';
let leadersShown = false;
let meterClock = 0;
let audioClock = 0;
let cardClock = 0;
let cardDirty = true;
let s4Near = false;
/** 섹션 문서 좌표(top)와 높이. measure()에서만 갱신한다. */
const sectionGeo: { id: string; top: number; h: number }[] = [];
let topbarH = 64;
/** 리사이즈 전후로 '보고 있던 섹션 + 섹션 안 상대 위치'를 유지하기 위한 앵커 */
const scrollAnchor = { idx: 0, progress: 0, width: window.innerWidth, narrow: window.innerWidth < 820 };
let anchorTimer = 0;

const sweep = { active: false, t: 0, dur: 1.15, lastX: 0, lastY: 0 };

/** 물리 보기 카드가 가리면 안 되는 DOM 조작부(HUD·상단 바·스킵 링크 제외) */
const hudTargets = $$('a[href], button, input, select, textarea, [role="slider"], label.session, [data-finish]').filter(
  (el) => !hudEl.contains(el) && !el.closest('.topbar') && !el.classList.contains('skip'),
);
const HUD_PROBES: readonly [number, number][] = [[0, 0], [0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]];
const hudProbe: ScreenPoint = { x: 0, y: 0, visible: false };
const hudPlace = { side: 'left' as 'left' | 'right', y: 0, w: 0, h: 0, clock: 0 };
/** 1024px 미만 띠: 자리(위·아래)와 [닫기] 모서리(t·b + r·l) */
type StripSide = 'top' | 'bottom';
type CloseCorner = 'tr' | 'tl' | 'br' | 'bl';
const STRIP_SIDES: readonly StripSide[] = ['top', 'bottom'];
const CLOSE_CORNERS: readonly CloseCorner[] = ['tr', 'tl', 'br', 'bl'];
const hudCloseEl = $('#hud-close');
const hudStrip = { side: 'top' as StripSide, close: 'tr' as CloseCorner };
/** 평가용 재사용 버퍼: 보이는 조작부 중심, 살아 있는 3D 표면 표본점 */
const stripCX: number[] = [];
const stripCY: number[] = [];
const stripPX: number[] = [];
const stripPY: number[] = [];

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
  if (reduced) releaseMotion();
}

/**
 * 모션 줄이기 진입(상단 버튼·시스템 설정 변경 모두): 진행 중인 스크립트 쓸기와 그 반발 힘,
 * 플래터·공명판·노브의 직접 드래그, is-grabbing 커서 상태를 한 번에 해제한다.
 */
function releaseMotion(): void {
  sweep.active = false;
  surface.cancel();
  knobFreq.cancelDrag();
  knobAmp.cancelDrag();
  platter.endGrab();
  userOnPlate = false;
  field.pointerActive = false;
  field.pointerVX = 0;
  field.pointerVY = 0;
  html.classList.remove('is-grabbing');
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
  html.classList.toggle('physics-on', on);
  hudPlace.clock = 0; // 열리는 다음 프레임에 바로 자리를 잰다
}
physicsButton.addEventListener('click', () => {
  setPhysicsView(!physicsView);
  announce(physicsView ? '물리 보기를 켰습니다' : '물리 보기를 껐습니다');
});
/** HUD를 닫고 [물리 보기] 토글로 포커스를 돌려준다. 토글이 화면 밖이어도 보던 위치는 그대로 둔다. */
function closePhysicsView(): void {
  setPhysicsView(false);
  physicsButton.focus({ preventScroll: true });
  announce('물리 보기를 껐습니다');
}
$('#hud-close').addEventListener('click', closePhysicsView);
// 전역 Escape: 포커스가 어디에 있든(토글 포함) HUD가 열려 있으면 닫는다. 한글 조합 중 Escape는 제외.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !physicsView || e.isComposing) return;
  e.preventDefault();
  closePhysicsView();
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

const surface = new SurfaceInteraction(tester, {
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
  sectionGeo.length = 0;
  for (const id of sectionIds) {
    const el = sections[id];
    sectionGeo.push({ id, top: el.getBoundingClientRect().top + window.scrollY, h: el.offsetHeight });
  }
  topbarH = topbarEl.offsetHeight || 64;
  needsMeasure = false;
}

/** 현재 스크롤 위치를 '화면 맨 위가 걸친 섹션 + 그 섹션 안 상대 진행도(0..1)'로 기록한다. */
function captureScrollAnchor(scrollY: number): void {
  // 폭이 바뀌는 중(작은 변화의 안정화 대기 포함)에는 앵커를 고정해 둔다
  if (window.innerWidth !== scrollAnchor.width || sectionGeo.length === 0) return;
  let idx = 0;
  for (let i = 0; i < sectionGeo.length; i++) if (sectionGeo[i].top <= scrollY + 1) idx = i;
  const g = sectionGeo[idx];
  scrollAnchor.idx = idx;
  scrollAnchor.progress = clamp01((scrollY - g.top) / Math.max(1, g.h));
}

/** 새 레이아웃을 즉시 다시 재고, 같은 섹션의 같은 상대 위치로 스크롤을 옮긴 뒤 카메라도 그 자리로 맞춘다. */
function restoreScrollAnchor(): void {
  const el = sections[sectionIds[scrollAnchor.idx]];
  const top = el.getBoundingClientRect().top + window.scrollY;
  const h = el.offsetHeight;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const y = Math.round(Math.min(maxScroll, Math.max(0, top + scrollAnchor.progress * h)));
  if (Math.abs(window.scrollY - y) >= 1) window.scrollTo({ top: y, behavior: 'instant' });
  timeline.snap();
  needsMeasure = true;
  forceRender = 3;
}

window.addEventListener('resize', () => {
  onResize();
  const w = window.innerWidth;
  const narrow = w < 820;
  window.clearTimeout(anchorTimer);
  if (Math.abs(w - scrollAnchor.width) >= 40 || narrow !== scrollAnchor.narrow) {
    restoreScrollAnchor();
    scrollAnchor.width = w;
    scrollAnchor.narrow = narrow;
  } else if (w !== scrollAnchor.width) {
    // 작은 폭 변화는 잠시 안정된 뒤 새 기준 폭으로 받아들인다(그동안 앵커는 그대로)
    anchorTimer = window.setTimeout(() => {
      scrollAnchor.width = window.innerWidth;
      scrollAnchor.narrow = window.innerWidth < 820;
    }, 300);
  }
});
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
  for (const s of sectionGeo) if (s.top <= probe) current = s.id;
  if (current === lastNav) return;
  lastNav = current;
  navLinks.forEach((a) => {
    if (a.getAttribute('href') === `#${current}`) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
}

/**
 * 물리 보기 HUD 자리 잡기. 스크롤이 4px(1024px 미만은 1px) 이상 움직였거나 창 크기가 바뀌면 곧바로 다시 재고,
 * 그렇지 않아도 0.12초마다 잰다(스크롤이 멈춘 뒤의 카메라 감속, 폼 제출 같은 레이아웃 변화).
 */
function placeHud(scrollY: number, dt: number): void {
  if (!physicsView) return;
  const narrow = viewport.w < 1024;
  hudPlace.clock -= dt;
  const moved = Math.abs(scrollY - hudPlace.y) >= (narrow ? 1 : 4) || viewport.w !== hudPlace.w || viewport.h !== hudPlace.h;
  if (!moved && hudPlace.clock > 0) return;
  hudPlace.clock = 0.12;
  hudPlace.y = scrollY;
  hudPlace.w = viewport.w;
  hudPlace.h = viewport.h;
  if (narrow) placeHudStrip();
  else placeHudCard();
}

/**
 * 데스크톱(1024px 이상) 물리 보기 카드의 좌우 위치를 실제 화면으로 고른다.
 * 후보(왼쪽 위·오른쪽 위) 사각형마다 겹치는 DOM 조작부(가중 1000)와 살아 있는 3D 조작 표면의 표본점(가중 1)을 세어
 * 더 적은 쪽에 둔다. 3D 표본점만 1점 다를 때는 옮기지 않아 깜빡임을 막는다(DOM 조작부는 언제나 우선).
 * 섹션 경계(예: S3 아래 버튼이 아직 보이는데 내비가 S4로 넘어간 구간)나 스티키 갤러리가 풀리는 구간도
 * 측정값으로 처리된다.
 */
function placeHudCard(): void {
  const top = topbarH + 12;
  const bottom = top + hudEl.offsetHeight;
  const width = hudEl.offsetWidth;
  const lx0 = 20;
  const lx1 = 20 + width;
  const rx0 = viewport.w - 20 - width;
  const rx1 = viewport.w - 20;
  let left = 0;
  let right = 0;
  for (const el of hudTargets) {
    const r = el.getBoundingClientRect();
    if ((r.width === 0 && r.height === 0) || r.bottom <= top || r.top >= bottom) continue;
    if (r.right > lx0 && r.left < lx1) left += 1000;
    if (r.right > rx0 && r.left < rx1) right += 1000;
  }
  if (surfacesLive && stage?.ready) {
    for (const kind of ['platter', 'plate'] as const) {
      for (const [u, v] of HUD_PROBES) {
        stage.projectSurface(kind, u, v, hudProbe);
        if (!hudProbe.visible || hudProbe.y <= top || hudProbe.y >= bottom) continue;
        if (hudProbe.x > lx0 && hudProbe.x < lx1) left += 1;
        if (hudProbe.x > rx0 && hudProbe.x < rx1) right += 1;
      }
    }
  }
  const here = hudPlace.side === 'left' ? left : right;
  const there = hudPlace.side === 'left' ? right : left;
  if (here - there >= 2) {
    hudPlace.side = hudPlace.side === 'left' ? 'right' : 'left';
    hudEl.dataset.side = hudPlace.side;
  }
}

/** 사각형 (l, t)–(r, b) 안에 든 점 수(경계 제외) */
function countIn(xs: number[], ys: number[], l: number, t: number, r: number, b: number): number {
  let n = 0;
  for (let i = 0; i < xs.length; i++) if (xs[i] > l && xs[i] < r && ys[i] > t && ys[i] < b) n++;
  return n;
}

/**
 * 1024px 미만 물리 보기 띠. 위(상단 바 아래 6px)·아래(화면 아래 10px) 두 자리와 [닫기]의 네 모서리,
 * 모두 여덟 배치를 지금 화면에 보이는 조작부 중심으로 평가한다.
 * - 띠의 계측 글자·배경은 pointer-events: none이라 터치·클릭을 가로채지 않는다. 실제로 입력을 받는 [닫기]는
 *   어떤 조작부 중심도 덮지 않는 모서리에 둔다(필수, 가중 1,000,000).
 * - 그다음 포커스된 조작부(100,000), 띠가 덮는 조작부 중심(1,000), 살아 있는 3D 조작 표면 표본점(1) 순으로
 *   덜 가리는 배치를 고른다. 2점 이상 나아질 때만 옮겨 깜빡임을 막는다.
 */
function placeHudStrip(): void {
  const hr = hudEl.getBoundingClientRect();
  const cr = hudCloseEl.getBoundingClientRect();
  if (hr.height === 0 || cr.width === 0) return;
  const h = hr.height;
  // [닫기]가 띠 모서리에서 떨어진 거리: 지금 배치에서 잰 값을 네 모서리에 똑같이 쓰고, 3px 여유를 둔다
  const insetX = hudStrip.close[1] === 'r' ? hr.right - cr.right : cr.left - hr.left;
  const insetY = hudStrip.close[0] === 't' ? cr.top - hr.top : hr.bottom - cr.bottom;
  const pad = 3;
  stripCX.length = 0;
  stripCY.length = 0;
  for (const el of hudTargets) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x <= 0 || x >= viewport.w || y <= topbarH || y >= viewport.h) continue;
    stripCX.push(x);
    stripCY.push(y);
  }
  const active = document.activeElement;
  const fr =
    active instanceof HTMLElement && active !== document.body && !hudEl.contains(active) && !active.closest('.topbar')
      ? active.getBoundingClientRect()
      : null;
  stripPX.length = 0;
  stripPY.length = 0;
  if (surfacesLive && stage?.ready) {
    for (const kind of ['platter', 'plate'] as const) {
      for (const [u, v] of HUD_PROBES) {
        stage.projectSurface(kind, u, v, hudProbe);
        if (!hudProbe.visible) continue;
        stripPX.push(hudProbe.x);
        stripPY.push(hudProbe.y);
      }
    }
  }
  let best = Infinity;
  let current = Infinity;
  let bestSide = hudStrip.side;
  let bestCorner = hudStrip.close;
  for (const side of STRIP_SIDES) {
    const t = side === 'top' ? topbarH + 6 : viewport.h - 10 - h;
    const b = t + h;
    let base = countIn(stripCX, stripCY, hr.left, t, hr.right, b) * 1000 + countIn(stripPX, stripPY, hr.left, t, hr.right, b);
    if (fr && fr.bottom > t && fr.top < b && fr.right > hr.left && fr.left < hr.right) base += 100000;
    for (const corner of CLOSE_CORNERS) {
      const l = corner[1] === 'r' ? hr.right - insetX - cr.width : hr.left + insetX;
      const ct = corner[0] === 't' ? t + insetY : b - insetY - cr.height;
      const score =
        base +
        countIn(stripCX, stripCY, l - pad, ct - pad, l + cr.width + pad, ct + cr.height + pad) * 1000000 +
        countIn(stripPX, stripPY, l - pad, ct - pad, l + cr.width + pad, ct + cr.height + pad);
      if (side === hudStrip.side && corner === hudStrip.close) current = score;
      if (score < best) {
        best = score;
        bestSide = side;
        bestCorner = corner;
      }
    }
  }
  if (current - best < 2) return;
  if (bestSide !== hudStrip.side) {
    hudStrip.side = bestSide;
    hudEl.dataset.strip = bestSide;
  }
  if (bestCorner !== hudStrip.close) {
    hudStrip.close = bestCorner;
    hudEl.dataset.close = bestCorner;
  }
}

/**
 * 상단 바 명암. 섹션 배경은 스크롤과 함께 움직이는 단단한 경계(S4만 라이트)이므로,
 * 상단 바 바로 뒤를 라이트 섹션이 덮은 비율(lightFactor)이 0.5를 넘는 순간 같은 프레임에서 바를 뒤집는다.
 */
function updateTone(scrollY: number): void {
  const s4 = sectionGeo[3];
  let lightFactor = 0;
  if (s4) {
    const covered = Math.min(scrollY + topbarH, s4.top + s4.h) - Math.max(scrollY, s4.top);
    lightFactor = clamp01(covered / Math.max(1, topbarH));
  }
  const tone = lightFactor >= 0.5 ? 'light' : 'dark';
  if (tone === lastTone) return;
  lastTone = tone;
  html.classList.toggle('tone-light', tone === 'light');
  html.classList.toggle('tone-dark', tone === 'dark');
  html.style.setProperty('--page-bg', tone === 'light' ? '#f2efe9' : '#0b0c0f');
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
    if (lines && c.rect && c.titleRect && c.rect.bottom <= stickyRectBottom + 1) {
      // 지시선은 콜아웃 오른쪽 16px, 제목 윗선 2px 아래에서 출발한다(높이 단계마다 여백이 달라도 제목 기준으로 정렬)
      const sx = c.rect.right + 16;
      const sy = c.titleRect.top + 2;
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
  captureScrollAnchor(scrollY);
  const shot = timeline.evaluate(scrollY, dt, reduced);
  const visible = regionVisible(shot);
  const inS2 = shot.dominant === 's2a' || shot.dominant === 's2b';
  let stickyBottom = 0;
  if (inS2 || leadersShown) {
    stickyBottom = s2Sticky.getBoundingClientRect().bottom;
    for (const c of callouts) {
      c.rect = c.el.getBoundingClientRect();
      c.titleRect = c.title.getBoundingClientRect();
    }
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
    fallback.clear();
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
  // 렌더 직후(이번 프레임 DOM 쓰기 전, 레이아웃이 깨끗할 때) 물리 보기 카드 위치를 잰다
  placeHud(scrollY, dt);

  // (4) DOM 쓰기
  knobFreq.tick(dt);
  knobAmp.tick(dt);
  updateTone(scrollY);
  updateNav(scrollY);
  const leaderAlpha = inS2 || leadersShown ? smooth(0.35, 0.8, shot.spec.explode) * clamp01((stickyBottom - viewport.h * 0.45) / (viewport.h * 0.4)) : 0;
  updateLeaders(shot, leaderAlpha, stickyBottom);
  let active = '';
  if (inS2) {
    const e = shot.explodeSection;
    // 강조는 번호 순서(01 드라이브 → 02 섀시 → 03 공명판)를 따른다
    active = e < 0.62 ? '' : e < 0.75 ? 'drive' : e < 0.88 ? 'chassis' : 'plate';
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
  rig: () => (stage?.ready ? stage.rig() : null),
  surfacePoint: (kind: 'platter' | 'plate', u = 0, v = 0) => {
    const out: ScreenPoint = { x: 0, y: 0, visible: false };
    if (stage?.ready) stage.projectSurface(kind, u, v, out);
    return { ...out, live: surfacesLive };
  },
  state: () => ({ freq, amp, finish, reduced, physicsView, reservation: reserve.reservation, pointerActive: field.pointerActive }),
  chladni: () => ({ n: field.n, m: field.m, intensity: field.intensity, contacts: field.contacts, count: field.count }),
};
