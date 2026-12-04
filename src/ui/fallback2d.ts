import type { ChladniField } from '../physics/chladni';
import {
  CHASSIS_CORNER,
  CHASSIS_D,
  CHASSIS_W,
  DIAL_SPECS,
  PLATE_CENTER,
  PLATE_RADIUS,
  PLATTER_CENTER,
  PLATTER_RADIUS,
  RECORD_RADIUS,
  TONEARM_LENGTH,
  TONEARM_PIVOT,
} from '../three/dimensions';
import type { FinishSpec } from '../three/materials';
import type { Region } from '../three/shotTimeline';
import type { SurfaceHit, SurfaceHitTester, SurfaceKind } from './interaction';

/**
 * WebGL을 쓸 수 없을 때(--disable-webgl 등)의 2D 평면도 스테이지.
 * 같은 물리 엔진 3종과 같은 컨트롤을 그대로 쓰고, 위에서 내려다본 정밀 도면으로 그린다.
 */

export interface FallbackFrame {
  region: Region;
  bg: number;
  deck: number;
  theta: number;
  strobe33: number;
  strobe45: number;
  armYaw: number;
  armLift: number;
  dialFreq: number;
  dialAmp: number;
  finish: FinishSpec;
  field: ChladniField;
  particlesOn: boolean;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function lerpColor(a: [number, number, number], b: [number, number, number], t: number): string {
  return `rgb(${Math.round(mix(a[0], b[0], t))}, ${Math.round(mix(a[1], b[1], t))}, ${Math.round(mix(a[2], b[2], t))})`;
}

export class FallbackStage implements SurfaceHitTester {
  private readonly ctx: CanvasRenderingContext2D | null;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private scale = 1;
  private ox = 0;
  private oy = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d');
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = w;
    this.h = h;
    this.dpr = Math.min(2, dpr);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
  }

  /** 모델 좌표(x, z) → 화면 CSS px */
  private sx(x: number): number {
    return this.ox + x * this.scale;
  }

  private sy(z: number): number {
    return this.oy + z * this.scale;
  }

  hit(clientX: number, clientY: number, only?: SurfaceKind): SurfaceHit | null {
    if (this.scale <= 0) return null;
    const x = (clientX - this.ox) / this.scale;
    const z = (clientY - this.oy) / this.scale;
    const tryPlatter = (): SurfaceHit | null => {
      const dx = x - PLATTER_CENTER.x;
      const dz = z - PLATTER_CENTER.z;
      const inside = Math.hypot(dx, dz) <= PLATTER_RADIUS;
      return { kind: 'platter', angle: Math.atan2(dz, dx), u: 0, v: 0, inside };
    };
    const tryPlate = (): SurfaceHit | null => {
      const u = (x - PLATE_CENTER.x) / PLATE_RADIUS;
      const v = (z - PLATE_CENTER.z) / PLATE_RADIUS;
      return { kind: 'plate', angle: 0, u, v, inside: Math.hypot(u, v) <= 1 };
    };
    if (only === 'platter') return tryPlatter();
    if (only === 'plate') return tryPlate();
    const p = tryPlatter();
    if (p && p.inside) return p;
    const q = tryPlate();
    if (q && q.inside) return q;
    return null;
  }

  /** 화면 밖 컬링: 배경색만 채운다 */
  clear(bg: number): void {
    const g = this.ctx;
    if (!g) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = lerpColor([11, 12, 15], [242, 239, 233], bg);
    g.fillRect(0, 0, this.w, this.h);
  }

  frame(f: FallbackFrame): void {
    const g = this.ctx;
    if (!g) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const dark: [number, number, number] = [11, 12, 15];
    const light: [number, number, number] = [242, 239, 233];
    g.fillStyle = lerpColor(dark, light, f.bg);
    g.fillRect(0, 0, this.w, this.h);

    // 프레이밍: 전체(섀시) ↔ 덱(플래터+공명판)
    const fullW = CHASSIS_W + 0.5;
    const fullD = CHASSIS_D + 0.5;
    const deckW = 6.0;
    const deckD = 3.5;
    const mw = mix(fullW, deckW, f.deck);
    const md = mix(fullD, deckD, f.deck);
    const r = f.region;
    this.scale = Math.max(1, Math.min(r.w / mw, r.h / md) * 0.94);
    this.ox = r.x + r.w / 2;
    this.oy = r.y + r.h / 2;
    const s = this.scale;
    const [c0, c1] = f.finish.flat;

    // 그림자 + 섀시
    g.save();
    g.shadowColor = `rgba(0,0,0,${0.35 + f.bg * 0.15})`;
    g.shadowBlur = 40;
    g.shadowOffsetY = 18;
    const grad = g.createLinearGradient(this.sx(-CHASSIS_W / 2), this.sy(-CHASSIS_D / 2), this.sx(CHASSIS_W / 2), this.sy(CHASSIS_D / 2));
    grad.addColorStop(0, c0);
    grad.addColorStop(1, c1);
    g.fillStyle = grad;
    g.beginPath();
    g.roundRect(this.sx(-CHASSIS_W / 2), this.sy(-CHASSIS_D / 2), CHASSIS_W * s, CHASSIS_D * s, CHASSIS_CORNER * s);
    g.fill();
    g.restore();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1;
    g.stroke();

    const marking = f.finish.marking;
    // 다이얼
    DIAL_SPECS.forEach((d, i) => {
      const cx = this.sx(d.x);
      const cy = this.sy(d.z);
      g.strokeStyle = marking;
      g.lineWidth = 1;
      for (let k = 0; k <= 30; k++) {
        const a = (-225 + (270 * k) / 30) * (Math.PI / 180);
        const r0 = (d.radius + 0.07) * s;
        const r1 = (d.radius + (k % 5 === 0 ? 0.15 : 0.11)) * s;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        g.stroke();
      }
      g.beginPath();
      g.arc(cx, cy, d.radius * s, 0, Math.PI * 2);
      g.fillStyle = c0;
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.stroke();
      const ang = (i === 0 ? f.dialFreq : f.dialAmp) - Math.PI / 2;
      g.beginPath();
      g.arc(cx + Math.cos(ang) * (d.radius - 0.07) * s, cy + Math.sin(ang) * (d.radius - 0.07) * s, 0.025 * s, 0, Math.PI * 2);
      g.fillStyle = '#d98250';
      g.fill();
    });

    // 플래터 + 스트로브 링
    const pcx = this.sx(PLATTER_CENTER.x);
    const pcy = this.sy(PLATTER_CENTER.z);
    g.beginPath();
    g.arc(pcx, pcy, PLATTER_RADIUS * s, 0, Math.PI * 2);
    g.fillStyle = c1;
    g.fill();
    const rows: [number, number, number][] = [
      [PLATTER_RADIUS - 0.015, 90, f.strobe33],
      [PLATTER_RADIUS - 0.04, 72, f.strobe45],
    ];
    g.fillStyle = 'rgba(239,232,218,0.9)';
    for (const [rr, n, ang] of rows) {
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + ang;
        g.fillRect(pcx + Math.cos(a) * rr * s - 0.6, pcy + Math.sin(a) * rr * s - 0.6, 1.2, 1.2);
      }
    }
    // 레코드(홈 + 레이블)
    g.beginPath();
    g.arc(pcx, pcy, RECORD_RADIUS * s, 0, Math.PI * 2);
    g.fillStyle = '#0e0e10';
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    for (let k = 0; k < 22; k++) {
      g.beginPath();
      g.arc(pcx, pcy, (0.62 + k * 0.038) * s, 0, Math.PI * 2);
      g.stroke();
    }
    g.save();
    g.translate(pcx, pcy);
    g.rotate(f.theta);
    g.beginPath();
    g.arc(0, 0, 0.5 * s, 0, Math.PI * 2);
    g.fillStyle = '#e7dfcf';
    g.fill();
    g.fillStyle = '#16171a';
    g.font = `600 ${Math.max(8, 0.16 * s)}px "Clash Display", "General Sans", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('MONO-01', 0, -0.2 * s);
    g.fillRect(-0.004 * s, 0.18 * s, 0.008 * s, 0.14 * s);
    g.restore();
    g.beginPath();
    g.arc(pcx, pcy, 0.04 * s, 0, Math.PI * 2);
    g.fillStyle = '#c39a5c';
    g.fill();

    // 톤암
    const px = this.sx(TONEARM_PIVOT.x);
    const pz = this.sy(TONEARM_PIVOT.z);
    g.beginPath();
    g.arc(px, pz, 0.27 * s, 0, Math.PI * 2);
    g.fillStyle = c0;
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.3)';
    g.stroke();
    g.save();
    g.translate(px, pz);
    g.rotate(f.armYaw);
    g.strokeStyle = c0;
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, 0.055 * s);
    g.beginPath();
    g.moveTo(-0.5 * s, 0);
    g.bezierCurveTo(0.8 * s, -0.04 * s, 1.4 * s, -0.24 * s, (TONEARM_LENGTH - 0.33) * s, -0.13 * s);
    g.stroke();
    g.fillStyle = c1;
    g.fillRect(-0.62 * s, -0.125 * s, 0.27 * s, 0.25 * s);
    g.translate(TONEARM_LENGTH * s, 0);
    g.rotate(0.384);
    g.fillStyle = '#1b1c1f';
    g.fillRect(-0.36 * s, -0.065 * s, 0.44 * s, 0.13 * s);
    g.restore();

    // 공명판 + 입자
    const ccx = this.sx(PLATE_CENTER.x);
    const ccy = this.sy(PLATE_CENTER.z);
    const R = PLATE_RADIUS * s;
    g.beginPath();
    g.arc(ccx, ccy, R + 0.025 * s, 0, Math.PI * 2);
    g.fillStyle = '#d98250';
    g.fill();
    g.beginPath();
    g.arc(ccx, ccy, R, 0, Math.PI * 2);
    g.fillStyle = '#15161a';
    g.fill();
    if (f.particlesOn) {
      const fld = f.field;
      const dot = Math.max(1, Math.min(2.4, R * 0.012));
      for (let i = 0; i < fld.count; i++) {
        const copper = (fld.seed[i] * 91.7) % 1 > 0.7;
        g.fillStyle = copper ? '#d0844d' : '#efe7d5';
        g.fillRect(ccx + fld.px[i] * R - dot / 2, ccy + fld.py[i] * R - dot / 2, dot, dot);
      }
    }
    void f.armLift;
  }
}
