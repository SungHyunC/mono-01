/**
 * 2D 클라드니 정상파 입자 물리.
 *
 * 원형 공명판(정규화 반경 1) 위 입자는 다음 힘을 받는다.
 *   W(x, y) = a·cos(nπx)·cos(mπy) + b·cos(mπx)·cos(nπy)
 *   1) 기울기 복원력  F = −k · ∇(W²)/2 = −k · W · ∇W   → 마디선(W = 0)으로 미끄러짐
 *   2) 음향 진동 킥   |W| 에 비례하는 확률적 가속       → 배(antinode)에서 튀어 오름
 *   3) 점성 감쇠, 4) Spatial-Hash 입자 반발, 5) 원형 경계 반발, 6) 포인터 쓸기
 * 120 Hz 고정 타임스텝, 반암시적 오일러 적분.
 */

export interface ChladniPreset {
  hz: number;
  n: number;
  m: number;
  label: string;
}

export const CHLADNI_PRESETS: readonly ChladniPreset[] = [
  { hz: 64, n: 1, m: 2, label: 'Sub Bass' },
  { hz: 144, n: 2, m: 3, label: 'Warm Mid' },
  { hz: 256, n: 3, m: 5, label: 'Harmonic' },
  { hz: 432, n: 4, m: 7, label: 'Crystal' },
];

export const FREQ_MIN = 40;
export const FREQ_MAX = 520;

export interface ChladniMode {
  n: number;
  m: number;
  /** 0..1, 고유 주파수(프리셋)에 가까울수록 1 */
  resonance: number;
}

/** 연속 주파수 → (n, m) 연속 모드와 공진 계수. 로그 주파수에서 프리셋 사이를 보간한다. */
export function modeForFrequency(hz: number): ChladniMode {
  const p = CHLADNI_PRESETS;
  const f = Math.max(FREQ_MIN, Math.min(FREQ_MAX, hz));
  let n: number;
  let m: number;
  if (f <= p[0].hz) {
    n = p[0].n;
    m = p[0].m;
  } else if (f >= p[p.length - 1].hz) {
    n = p[p.length - 1].n;
    m = p[p.length - 1].m;
  } else {
    let i = 0;
    while (i < p.length - 2 && f > p[i + 1].hz) i++;
    const t = (Math.log(f) - Math.log(p[i].hz)) / (Math.log(p[i + 1].hz) - Math.log(p[i].hz));
    // 고유 모드 근처에서 머무르도록 완만한 S자 보간
    const s = t * t * (3 - 2 * t);
    n = p[i].n + (p[i + 1].n - p[i].n) * s;
    m = p[i].m + (p[i + 1].m - p[i].m) * s;
  }
  // 로렌츠 공진 피크의 합(바닥값 포함)
  let res = 0;
  for (const q of p) {
    const gamma = q.hz * 0.075;
    const x = (f - q.hz) / gamma;
    res = Math.max(res, 1 / (1 + x * x));
  }
  return { n, m, resonance: 0.22 + 0.78 * res };
}

const STEP = 1 / 120;
const MAX_STEPS = 3;

export class ChladniField {
  readonly capacity: number;
  count: number;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  /** 마지막 스텝의 결정론적 합력(HUD 벡터용) */
  readonly fx: Float32Array;
  readonly fy: Float32Array;
  /** |W| (0..1), 시각적 튀어 오름 높이에 쓰인다 */
  readonly wAbs: Float32Array;
  readonly seed: Float32Array;

  /** 입자 반경(정규화) */
  readonly radius = 0.0102;

  // 모드
  n = 2;
  m = 3;
  a = 1;
  b = -1;
  intensity = 0.8;

  // 포인터 쓸기
  pointerActive = false;
  pointerX = 0;
  pointerY = 0;
  pointerVX = 0;
  pointerVY = 0;
  readonly pointerRadius = 0.16;

  // 텔레메트리
  contacts = 0;
  meanForce = 0;
  boundaryHits = 0;

  private acc = 0;
  private rng: () => number;
  private readonly grid: number;
  private readonly cellSize: number;
  private readonly cellStart: Int32Array;
  private readonly cellCount: Int32Array;
  private readonly cellOf: Int32Array;
  private readonly sorted: Int32Array;

  constructor(capacity: number, count = capacity, seed = 20261204) {
    this.capacity = capacity;
    this.count = Math.min(count, capacity);
    this.px = new Float32Array(capacity);
    this.py = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.fx = new Float32Array(capacity);
    this.fy = new Float32Array(capacity);
    this.wAbs = new Float32Array(capacity);
    this.seed = new Float32Array(capacity);
    let s = seed >>> 0;
    this.rng = () => {
      // mulberry32
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    this.cellSize = this.radius * 2.0;
    this.grid = Math.ceil(2 / this.cellSize);
    this.cellStart = new Int32Array(this.grid * this.grid + 1);
    this.cellCount = new Int32Array(this.grid * this.grid);
    this.cellOf = new Int32Array(capacity);
    this.sorted = new Int32Array(capacity);
    for (let i = 0; i < capacity; i++) this.seed[i] = this.rng();
    this.scatter(0);
  }

  setCount(count: number): void {
    this.count = Math.max(200, Math.min(this.capacity, Math.round(count)));
  }

  /** 원판 안에 균일하게 흩뿌린다. kick > 0 이면 바깥쪽 초기 속도를 준다. */
  scatter(kick = 0.6): void {
    for (let i = 0; i < this.capacity; i++) {
      const r = Math.sqrt(this.rng()) * 0.96;
      const t = this.rng() * Math.PI * 2;
      this.px[i] = Math.cos(t) * r;
      this.py[i] = Math.sin(t) * r;
      const k = kick * (0.4 + this.rng());
      this.vx[i] = Math.cos(t) * k + (this.rng() - 0.5) * kick;
      this.vy[i] = Math.sin(t) * k + (this.rng() - 0.5) * kick;
    }
  }

  /** 프리셋 전환·다이얼 급변: 위치는 그대로 두고 |W|에 비례한 속도 충격으로 흩트린다. */
  agitate(strength: number): void {
    const s0 = Math.max(0, Math.min(3, strength));
    for (let i = 0; i < this.count; i++) {
      const s = s0 * (0.35 + this.wAbs[i] + this.rng() * 0.6);
      const t = this.rng() * Math.PI * 2;
      this.vx[i] += Math.cos(t) * s;
      this.vy[i] += Math.sin(t) * s;
    }
  }

  setMode(n: number, m: number, intensity: number): void {
    this.n = n;
    this.m = m;
    this.intensity = Math.max(0, Math.min(1.2, intensity));
  }

  /** W(x, y)/2 ∈ [−1, 1] */
  field(x: number, y: number): number {
    const pi = Math.PI;
    const { n, m, a, b } = this;
    return (a * Math.cos(n * pi * x) * Math.cos(m * pi * y) + b * Math.cos(m * pi * x) * Math.cos(n * pi * y)) * 0.5;
  }

  step(dt: number, calm: boolean): number {
    this.acc += Math.min(dt, MAX_STEPS * STEP);
    let steps = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.integrate(STEP, calm);
      this.acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = 0;
    return steps;
  }

  private buildHash(): void {
    const { grid, cellSize, cellCount, cellStart, cellOf, sorted, count, px, py } = this;
    cellCount.fill(0);
    const inv = 1 / cellSize;
    for (let i = 0; i < count; i++) {
      let cx = Math.floor((px[i] + 1) * inv);
      let cy = Math.floor((py[i] + 1) * inv);
      if (cx < 0) cx = 0;
      else if (cx >= grid) cx = grid - 1;
      if (cy < 0) cy = 0;
      else if (cy >= grid) cy = grid - 1;
      const c = cx + cy * grid;
      cellOf[i] = c;
      cellCount[c]++;
    }
    let acc = 0;
    for (let c = 0; c < grid * grid; c++) {
      cellStart[c] = acc;
      acc += cellCount[c];
    }
    cellStart[grid * grid] = acc;
    // 채우기(cellCount를 커서로 재사용)
    for (let c = 0; c < grid * grid; c++) cellCount[c] = cellStart[c];
    for (let i = 0; i < count; i++) {
      sorted[cellCount[cellOf[i]]++] = i;
    }
  }

  private integrate(h: number, calm: boolean): void {
    const { px, py, vx, vy, fx, fy, wAbs, count, n, m, a, b } = this;
    const pi = Math.PI;
    const I = this.intensity;
    const kChar = pi * Math.max(n, m, 1);
    const gradGain = 6.0 * I;
    const noiseGain = (calm ? 0.55 : 2.4) * I * Math.sqrt(h);
    const damping = Math.exp(-6.2 * h);
    const rng = this.rng;

    // 1) 필드 힘 + 진동 킥
    let forceSum = 0;
    for (let i = 0; i < count; i++) {
      const x = px[i];
      const y = py[i];
      const cnx = Math.cos(n * pi * x);
      const snx = Math.sin(n * pi * x);
      const cmy = Math.cos(m * pi * y);
      const smy = Math.sin(m * pi * y);
      const cmx = Math.cos(m * pi * x);
      const smx = Math.sin(m * pi * x);
      const cny = Math.cos(n * pi * y);
      const sny = Math.sin(n * pi * y);
      const w = (a * cnx * cmy + b * cmx * cny) * 0.5;
      const dwdx = (-a * n * pi * snx * cmy - b * m * pi * smx * cny) * 0.5;
      const dwdy = (-a * m * pi * cnx * smy - b * n * pi * cmx * sny) * 0.5;
      const aw = Math.abs(w);
      wAbs[i] = aw;
      // −∇(W²)/2 를 모드 스케일로 정규화
      const gx = (-gradGain * w * dwdx) / kChar;
      const gy = (-gradGain * w * dwdy) / kChar;
      fx[i] = gx;
      fy[i] = gy;
      forceSum += Math.abs(gx) + Math.abs(gy);
      const kick = noiseGain * aw;
      vx[i] = (vx[i] + gx * h) * damping + (rng() - 0.5) * kick;
      vy[i] = (vy[i] + gy * h) * damping + (rng() - 0.5) * kick;
    }
    this.meanForce = count > 0 ? forceSum / count : 0;

    // 2) 포인터 쓸기
    if (this.pointerActive) {
      const R = this.pointerRadius;
      const R2 = R * R;
      const pxp = this.pointerX;
      const pyp = this.pointerY;
      const pvx = Math.max(-6, Math.min(6, this.pointerVX));
      const pvy = Math.max(-6, Math.min(6, this.pointerVY));
      for (let i = 0; i < count; i++) {
        const dx = px[i] - pxp;
        const dy = py[i] - pyp;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R2) continue;
        const d = Math.sqrt(d2) + 1e-6;
        const fall = 1 - d / R;
        const push = 9 * fall * fall;
        vx[i] += ((dx / d) * push + pvx * fall * 2.2) * h * 6;
        vy[i] += ((dy / d) * push + pvy * fall * 2.2) * h * 6;
      }
    }

    // 3) 입자 반발 (Spatial Hash)
    this.buildHash();
    const { grid, cellSize, cellStart, sorted } = this;
    const minD = this.radius * 2;
    const minD2 = minD * minD;
    const repel = 70;
    let contacts = 0;
    const inv = 1 / cellSize;
    for (let i = 0; i < count; i++) {
      const xi = px[i];
      const yi = py[i];
      let cx = Math.floor((xi + 1) * inv);
      let cy = Math.floor((yi + 1) * inv);
      if (cx < 0) cx = 0;
      else if (cx >= grid) cx = grid - 1;
      if (cy < 0) cy = 0;
      else if (cy >= grid) cy = grid - 1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx < grid - 1 ? cx + 1 : grid - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy < grid - 1 ? cy + 1 : grid - 1;
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const c = gx + gy * grid;
          const end = cellStart[c + 1];
          for (let k = cellStart[c]; k < end; k++) {
            const j = sorted[k];
            if (j <= i) continue;
            const dx = xi - px[j];
            const dy = yi - py[j];
            const d2 = dx * dx + dy * dy;
            if (d2 >= minD2 || d2 < 1e-12) continue;
            const d = Math.sqrt(d2);
            const overlap = (minD - d) / minD;
            const imp = repel * overlap * h;
            const ux = dx / d;
            const uy = dy / d;
            vx[i] += ux * imp;
            vy[i] += uy * imp;
            vx[j] -= ux * imp;
            vy[j] -= uy * imp;
            contacts++;
          }
        }
      }
    }
    this.contacts = contacts;

    // 4) 위치 적분 + 원형 경계
    const rMax = 1 - this.radius * 1.2;
    let hits = 0;
    for (let i = 0; i < count; i++) {
      let svx = vx[i];
      let svy = vy[i];
      const sp2 = svx * svx + svy * svy;
      if (sp2 > 9) {
        const s = 3 / Math.sqrt(sp2);
        svx *= s;
        svy *= s;
      }
      let x = px[i] + svx * h;
      let y = py[i] + svy * h;
      const r2 = x * x + y * y;
      if (r2 > rMax * rMax) {
        const r = Math.sqrt(r2);
        const nx = x / r;
        const ny = y / r;
        x = nx * rMax;
        y = ny * rMax;
        const vn = svx * nx + svy * ny;
        if (vn > 0) {
          svx -= 1.35 * vn * nx;
          svy -= 1.35 * vn * ny;
        }
        hits++;
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        x = 0;
        y = 0;
        svx = 0;
        svy = 0;
      }
      px[i] = x;
      py[i] = y;
      vx[i] = svx;
      vy[i] = svy;
    }
    this.boundaryHits = hits;
  }
}
