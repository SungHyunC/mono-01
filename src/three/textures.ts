import * as THREE from 'three';
import { DIAL_SPECS, PLATE_CENTER, PLATE_RADIUS, CHASSIS_W, CHASSIS_D, CHASSIS_CORNER, FEET_POSITIONS, FLOOR_SHADOW_SCALE, PLATTER_CENTER } from './dimensions';

/**
 * 1024 px 절차적 PBR 텍스처. 외부 이미지 0개: 모든 픽셀은 이 파일의 수식으로 만들어진다.
 * 높이장(height field) → 소벨 미분 → 탄젠트 공간 노멀맵(OpenGL, +Y = +v) 순서로 만든다.
 */

export const TEX_SIZE = 1024;

export interface ProceduralTextures {
  brushedNormal: THREE.DataTexture;
  brushedRough: THREE.DataTexture;
  beadNormal: THREE.DataTexture;
  beadRough: THREE.DataTexture;
  knurlNormal: THREE.DataTexture;
  recordColor: THREE.CanvasTexture;
  recordNormal: THREE.DataTexture;
  recordRough: THREE.DataTexture;
  recordAniso: THREE.DataTexture;
  carbonColor: THREE.DataTexture;
  carbonNormal: THREE.DataTexture;
  carbonRough: THREE.DataTexture;
  coilColor: THREE.DataTexture;
  coilNormal: THREE.DataTexture;
  decal: THREE.CanvasTexture;
  floorShadow: THREE.CanvasTexture;
  softDisc: THREE.CanvasTexture;
  all(): THREE.Texture[];
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 타일링 가능한 값 노이즈(격자 fx × fy). out에 amp를 곱해 누적한다. */
function addValueNoise(out: Float32Array, size: number, fx: number, fy: number, amp: number, rng: () => number): void {
  const lattice = new Float32Array(fx * fy);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const sx = fx / size;
  const sy = fy / size;
  for (let y = 0; y < size; y++) {
    const gy = y * sy;
    const y0 = Math.floor(gy);
    const ty = gy - y0;
    const wy = ty * ty * (3 - 2 * ty);
    const r0 = (y0 % fy) * fx;
    const r1 = ((y0 + 1) % fy) * fx;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const gx = x * sx;
      const x0 = Math.floor(gx);
      const tx = gx - x0;
      const wx = tx * tx * (3 - 2 * tx);
      const c0 = x0 % fx;
      const c1 = (x0 + 1) % fx;
      const a = lattice[r0 + c0];
      const b = lattice[r0 + c1];
      const c = lattice[r1 + c0];
      const d = lattice[r1 + c1];
      const top = a + (b - a) * wx;
      const bot = c + (d - c) * wx;
      out[row + x] += (top + (bot - top) * wy) * amp;
    }
  }
}

/** 높이장 → 노멀맵(RGBA8). strength = 높이 1당 기울기 배율, wrap = 타일링 */
function heightToNormal(h: Float32Array, size: number, strength: number, wrap = true): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = wrap ? (y - 1 + size) % size : Math.max(0, y - 1);
    const yp = wrap ? (y + 1) % size : Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const xm = wrap ? (x - 1 + size) % size : Math.max(0, x - 1);
      const xp = wrap ? (x + 1) % size : Math.min(size - 1, x + 1);
      const dx = (h[y * size + xp] - h[y * size + xm]) * strength;
      const dy = (h[yp * size + x] - h[ym * size + x]) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function dataTexture(data: Uint8Array, size: number, srgb: boolean, repeat: [number, number] = [1, 1]): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.repeat.set(repeat[0], repeat[1]);
  t.needsUpdate = true;
  return t;
}

/** 단일 채널 값(0..1)을 roughness(G)로 쓰는 RGBA 텍스처 */
function roughnessData(r: Float32Array, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(r[i] * 255)));
    out[i * 4] = 255;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}

const yieldFrame = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function makeBrushed(size: number): { normal: Uint8Array; rough: Uint8Array } {
  const rng = mulberry32(11);
  const h = new Float32Array(size * size);
  // u 방향으로 긴 줄무늬(헤어라인)
  addValueNoise(h, size, 4, 512, 0.55, rng);
  addValueNoise(h, size, 12, 1024, 0.35, rng);
  addValueNoise(h, size, 64, 256, 0.1, rng);
  // 드문 깊은 헤어라인
  for (let k = 0; k < 90; k++) {
    const row = Math.floor(rng() * size);
    const depth = 0.25 + rng() * 0.5;
    const start = Math.floor(rng() * size);
    const len = Math.floor(size * (0.2 + rng() * 0.8));
    for (let i = 0; i < len; i++) {
      const x = (start + i) % size;
      const fade = Math.sin((i / len) * Math.PI);
      h[row * size + x] -= depth * fade;
    }
  }
  const r = new Float32Array(size * size);
  for (let i = 0; i < r.length; i++) r[i] = 0.86 + (h[i] - 0.5) * 0.22;
  return { normal: heightToNormal(h, size, 1.6), rough: roughnessData(r, size) };
}

function makeBead(size: number): { normal: Uint8Array; rough: Uint8Array } {
  const rng = mulberry32(23);
  const h = new Float32Array(size * size);
  addValueNoise(h, size, 512, 512, 0.6, rng);
  addValueNoise(h, size, 256, 256, 0.4, rng);
  addValueNoise(h, size, 64, 64, 0.25, rng);
  const r = new Float32Array(size * size);
  for (let i = 0; i < r.length; i++) r[i] = 0.9 + (h[i] - 0.6) * 0.18;
  return { normal: heightToNormal(h, size, 2.4), rough: roughnessData(r, size) };
}

/**
 * 다이아몬드 널링. 다이얼 Lathe UV에서 v ∈ [0, KNURL_BAND] 구간만 널링되고 위쪽은 평평하다.
 */
export const KNURL_BAND = 0.5;
export const KNURL_AROUND = 56;
function makeKnurl(size: number, worldPerVOverCircumference: number): Uint8Array {
  const h = new Float32Array(size * size);
  const N = KNURL_AROUND;
  // 정사각 다이아몬드가 되도록 v 반복 수를 (v 1당 높이)/(원주) 비로 맞춘다
  const M = Math.max(4, Math.round(N * worldPerVOverCircumference));
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const inBand = v < KNURL_BAND - 0.02 && v > 0.03;
    for (let x = 0; x < size; x++) {
      if (!inBand) {
        h[y * size + x] = 1;
        continue;
      }
      const u = (x + 0.5) / size;
      const s = u * N + v * M;
      const t = u * N - v * M;
      const ts = 1 - Math.abs(2 * (s - Math.floor(s)) - 1);
      const tt = 1 - Math.abs(2 * (t - Math.floor(t)) - 1);
      h[y * size + x] = Math.min(ts, tt) * 0.9 + 0.1;
    }
  }
  return heightToNormal(h, size, 9.0, false);
}

/** 레코드 상판(평면 UV, 원판이 정사각형에 내접) */
function makeRecordMaps(size: number): { normal: Uint8Array; rough: Uint8Array; aniso: Uint8Array } {
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const aniso = new Uint8Array(size * size * 4);
  const LABEL = 0.5 / 1.5;
  const GROOVE_IN = 0.43;
  const GROOVE_OUT = 0.955;
  const gaps = [0.55, 0.655, 0.76, 0.865];
  const pitch = 0.0062;
  for (let y = 0; y < size; y++) {
    const ry = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const rx = ((x + 0.5) / size) * 2 - 1;
      const r = Math.sqrt(rx * rx + ry * ry) + 1e-6;
      const i = (y * size + x) * 4;
      let slope = 0; // dh/dr
      let rgh = 0.3;
      let strength = 0;
      if (r < LABEL) {
        rgh = 0.74;
      } else if (r < GROOVE_IN) {
        rgh = 0.2; // 리드아웃 매끈한 면
        strength = 0.6;
        slope = Math.sin((r / (pitch * 6)) * Math.PI * 2) * 0.08;
      } else if (r < GROOVE_OUT) {
        let gapW = 0;
        for (const g of gaps) gapW = Math.max(gapW, 1 - Math.min(1, Math.abs(r - g) / 0.006));
        const groove = Math.sin((r / pitch) * Math.PI * 2);
        slope = groove * (1 - gapW) * 0.9;
        rgh = 0.3 - gapW * 0.12;
        strength = 1;
      } else if (r < 0.985) {
        slope = Math.sin((r / (pitch * 2.6)) * Math.PI * 2) * 0.7; // 리드인
        rgh = 0.27;
        strength = 1;
      } else {
        rgh = 0.34;
        strength = 0.4;
      }
      const nx = (rx / r) * -slope;
      const ny = (ry / r) * -slope;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      normal[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normal[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normal[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[i + 3] = 255;
      rough[i] = 255;
      rough[i + 1] = Math.round(rgh * 255);
      rough[i + 2] = 255;
      rough[i + 3] = 255;
      // 원주 방향 이방성(홈 방향)
      const tx = -ry / r;
      const ty = rx / r;
      aniso[i] = Math.round((tx * 0.5 + 0.5) * 255);
      aniso[i + 1] = Math.round((ty * 0.5 + 0.5) * 255);
      aniso[i + 2] = Math.round(strength * 255);
      aniso[i + 3] = 255;
    }
  }
  return { normal, rough, aniso };
}

function drawRecordLabel(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const cx = size / 2;
  g.fillStyle = '#0d0d0e';
  g.fillRect(0, 0, size, size);
  // 홈 영역의 미세한 광택 띠
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.arc(cx, cx, (size / 2) * (0.45 + k * 0.09), 0, Math.PI * 2);
    g.strokeStyle = 'rgba(255,255,255,0.018)';
    g.lineWidth = 2;
    g.stroke();
  }
  const R = (size / 2) * (0.5 / 1.5);
  g.beginPath();
  g.arc(cx, cx, R, 0, Math.PI * 2);
  g.fillStyle = '#e7dfcf';
  g.fill();
  g.beginPath();
  g.arc(cx, cx, R * 0.93, 0, Math.PI * 2);
  g.strokeStyle = '#c56a2e';
  g.lineWidth = R * 0.018;
  g.stroke();
  g.fillStyle = '#16171a';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${Math.round(R * 0.36)}px "Clash Display", "General Sans", sans-serif`;
  g.fillText('MONO-01', cx, cx - R * 0.42);
  g.font = `500 ${Math.round(R * 0.1)}px "JetBrains Mono", monospace`;
  g.fillStyle = '#57534b';
  g.fillText('SIDE A  ·  33⅓ RPM', cx, cx + R * 0.36);
  g.fillText('SOUND MOVES AIR', cx, cx + R * 0.54);
  // 스핀들 구멍 주위
  g.beginPath();
  g.arc(cx, cx, R * 0.09, 0, Math.PI * 2);
  g.fillStyle = '#2a2a2c';
  g.fill();
  return c;
}

/** 2×2 트윌 카본 위브 */
function makeCarbon(size: number): { color: Uint8Array; normal: Uint8Array; rough: Uint8Array } {
  const tows = 8; // 반복 당 토우 수
  const cell = size / tows;
  const h = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 4);
  const rough = new Float32Array(size * size);
  const rng = mulberry32(37);
  const fiber = new Float32Array(size * size);
  addValueNoise(fiber, size, 512, 16, 1, rng);
  const fiberV = new Float32Array(size * size);
  addValueNoise(fiberV, size, 16, 512, 1, rng);
  for (let y = 0; y < size; y++) {
    const j = Math.floor(y / cell);
    const ty = (y % cell) / cell;
    for (let x = 0; x < size; x++) {
      const i = Math.floor(x / cell);
      const tx = (x % cell) / cell;
      const warpUp = (i + j) % 4 < 2;
      // 토우 단면(반원) + 섬유 결
      const across = warpUp ? tx : ty;
      const along = warpUp ? ty : tx;
      const bump = Math.sqrt(Math.max(0, 1 - (2 * across - 1) ** 2));
      const dip = 0.25 * Math.sin(along * Math.PI);
      const idx = y * size + x;
      const fib = warpUp ? fiberV[idx] : fiber[idx];
      h[idx] = bump * 0.8 + dip * 0.3 + fib * 0.08;
      const sheen = warpUp ? 0.9 : 0.62;
      const base = (14 + bump * 22 * sheen + fib * 7) | 0;
      const o = idx * 4;
      color[o] = base;
      color[o + 1] = base + 1;
      color[o + 2] = base + 3;
      color[o + 3] = 255;
      rough[idx] = 0.42 - bump * 0.12;
    }
  }
  return { color, normal: heightToNormal(h, size, 3.2), rough: roughnessData(rough, size) };
}

/** 구리 보이스코일 권선(v 방향으로 감긴 선) */
function makeCoil(size: number): { color: Uint8Array; normal: Uint8Array } {
  const turns = 96;
  const h = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 4);
  const rng = mulberry32(41);
  const tint = new Float32Array(turns);
  for (let k = 0; k < turns; k++) tint[k] = rng();
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const t = v * turns;
    const k = Math.floor(t) % turns;
    const f = t - Math.floor(t);
    const prof = Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      h[idx] = prof;
      const shade = 0.82 + tint[k] * 0.18;
      const o = idx * 4;
      color[o] = Math.min(255, Math.round(214 * shade));
      color[o + 1] = Math.min(255, Math.round(124 * shade));
      color[o + 2] = Math.min(255, Math.round(74 * shade));
      color[o + 3] = 255;
    }
  }
  return { color, normal: heightToNormal(h, size, 2.2) };
}

/** 섀시 상판 레이저 각인(알파). 캔버스 좌표는 섀시 상판 UV와 1:1 */
function drawDecal(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return c;
  g.clearRect(0, 0, w, h);
  const sx = w / CHASSIS_W;
  const sz = h / CHASSIS_D;
  const toX = (x: number) => (x + CHASSIS_W / 2) * sx;
  const toY = (z: number) => (z + CHASSIS_D / 2) * sz;
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  g.lineCap = 'round';

  // 다이얼 눈금(270°)
  for (const d of DIAL_SPECS) {
    const cx = toX(d.x);
    const cy = toY(d.z);
    const r0 = (d.radius + 0.07) * sx;
    const r1 = (d.radius + 0.12) * sx;
    const r2 = (d.radius + 0.16) * sx;
    for (let k = 0; k <= 30; k++) {
      const a = (-225 + (270 * k) / 30) * (Math.PI / 180);
      const major = k % 5 === 0;
      g.lineWidth = major ? 3.2 : 1.8;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * (major ? r2 : r1), cy + Math.sin(a) * (major ? r2 : r1));
      g.stroke();
    }
    g.font = `500 ${Math.round(0.085 * sx)}px "JetBrains Mono", monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(d.label, cx, cy - (d.radius + 0.25) * sz);
  }

  // 공명판 둘레 각도 눈금
  {
    const cx = toX(PLATE_CENTER.x);
    const cy = toY(PLATE_CENTER.z);
    const r0 = (PLATE_RADIUS + 0.1) * sx;
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      const major = k % 6 === 0;
      g.lineWidth = major ? 2.6 : 1.4;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * (r0 + (major ? 0.07 : 0.04) * sx), cy + Math.sin(a) * (r0 + (major ? 0.07 : 0.04) * sx));
      g.stroke();
    }
  }

  // 전면 좌측 워드마크 + 속도 표기
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.font = `600 ${Math.round(0.16 * sx)}px "Clash Display", "General Sans", sans-serif`;
  g.fillText('MONO-01', toX(-CHASSIS_W / 2 + 0.34), toY(CHASSIS_D / 2 - 0.2));
  g.font = `500 ${Math.round(0.068 * sx)}px "JetBrains Mono", monospace`;
  g.fillText('DIRECT DRIVE  ·  33⅓ / 45 RPM  ·  CHLADNI PLATE', toX(-CHASSIS_W / 2 + 1.56), toY(CHASSIS_D / 2 - 0.2));
  // 플래터 둘레 가는 원
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(toX(PLATTER_CENTER.x), toY(PLATTER_CENTER.z), 1.66 * sx, 0, Math.PI * 2);
  g.stroke();
  return c;
}

/** 바닥 접촉 음영: shadowBlur 트릭(모든 브라우저 지원) */
/**
 * 바닥 접지 그림자. 평면은 섀시의 FLOOR_SHADOW_SCALE 배(텍스처 1 px = 평면/size)이며
 * 세 겹으로 그린다: 옅고 짧은 반그림자 → 섀시 가장자리 바로 아래의 진한 접지 AO → 황동 발 4개의 접점.
 * 넓고 짙은 그림자가 본체를 떠 보이게 하므로 퍼짐을 줄이고 밀도를 발자국 근처로 모은다.
 */
function drawFloorShadow(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const planeW = CHASSIS_W * FLOOR_SHADOW_SCALE.x;
  const planeD = CHASSIS_D * FLOOR_SHADOW_SCALE.z;
  const px = (x: number) => (x / planeW) * size; // 월드 x → 텍스처 px
  const pz = (z: number) => (z / planeD) * size; // 월드 z → 텍스처 px
  // 화면 밖(off)에 그린 도형의 그림자만 남겨 가우시안 블러를 얻는다(ctx.filter 미지원 브라우저 호환)
  const off = size * 4;
  const blurred = (alpha: number, blur: number, draw: () => void) => {
    g.save();
    g.shadowColor = `rgba(0,0,0,${alpha})`;
    g.shadowBlur = blur;
    g.shadowOffsetX = off;
    g.fillStyle = '#000';
    g.translate(-off, 0);
    g.beginPath();
    draw();
    g.fill();
    g.restore();
  };
  const footprint = (sx: number, sz: number, alpha: number, blur: number) =>
    blurred(alpha, blur, () => {
      const w = px(CHASSIS_W * sx);
      const h = pz(CHASSIS_D * sz);
      g.roundRect(size / 2 - w / 2, size / 2 - h / 2, w, h, px(CHASSIS_CORNER));
    });
  // 1) 반그림자: 발자국보다 조금 크고 옅게, 바깥 퍼짐은 약 0.6 단위(6 cm) 이내
  footprint(1.02, 1.04, 0.15, size * 0.0625);
  // 2) 접지 AO: 본체 아래(발 높이 3.4 cm 틈)를 진하게, 섀시 가장자리 밖으로는 0.2 단위 안에 사라진다
  footprint(0.985, 0.975, 0.65, size * 0.024);
  // 3) 발 접점: 황동 슈(반경 0.19) 아래의 작고 진한 타원
  for (const f of FEET_POSITIONS) {
    blurred(0.5, size * 0.012, () => {
      g.ellipse(size / 2 + px(f.x), size / 2 + pz(f.z), px(0.26), pz(0.26), 0, 0, Math.PI * 2);
    });
  }
  return c;
}

function drawSoftDisc(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const grad = g.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** 텍스처를 프레임 사이사이에 나눠 생성해 메인 스레드를 길게 막지 않는다. */
export async function buildTextures(maxAnisotropy: number): Promise<ProceduralTextures> {
  const S = TEX_SIZE;
  const brushed = makeBrushed(S);
  await yieldFrame();
  const bead = makeBead(S);
  await yieldFrame();
  const dial = DIAL_SPECS[0];
  // 다이얼 측면은 Lathe v ∈ [0.1, 0.5] 구간(0.4)을 차지한다
  const knurl = makeKnurl(S, dial.sideHeight / 0.4 / (2 * Math.PI * dial.radius));
  await yieldFrame();
  const rec = makeRecordMaps(S);
  await yieldFrame();
  const carbon = makeCarbon(S);
  await yieldFrame();
  const coil = makeCoil(S);
  await yieldFrame();

  const set: ProceduralTextures = {
    brushedNormal: dataTexture(brushed.normal, S, false),
    brushedRough: dataTexture(brushed.rough, S, false),
    beadNormal: dataTexture(bead.normal, S, false),
    beadRough: dataTexture(bead.rough, S, false),
    knurlNormal: dataTexture(knurl, S, false),
    recordColor: canvasTexture(drawRecordLabel(S), true),
    recordNormal: dataTexture(rec.normal, S, false),
    recordRough: dataTexture(rec.rough, S, false),
    recordAniso: dataTexture(rec.aniso, S, false),
    carbonColor: dataTexture(carbon.color, S, true, [10, 3]),
    carbonNormal: dataTexture(carbon.normal, S, false, [10, 3]),
    carbonRough: dataTexture(carbon.rough, S, false, [10, 3]),
    coilColor: dataTexture(coil.color, S, true, [1, 4]),
    coilNormal: dataTexture(coil.normal, S, false, [1, 4]),
    decal: canvasTexture(drawDecal(2048, Math.round((2048 * CHASSIS_D) / CHASSIS_W)), false),
    floorShadow: canvasTexture(drawFloorShadow(512), true),
    softDisc: canvasTexture(drawSoftDisc(256), true),
    all() {
      return [
        this.brushedNormal,
        this.brushedRough,
        this.beadNormal,
        this.beadRough,
        this.knurlNormal,
        this.recordColor,
        this.recordNormal,
        this.recordRough,
        this.recordAniso,
        this.carbonColor,
        this.carbonNormal,
        this.carbonRough,
        this.coilColor,
        this.coilNormal,
        this.decal,
        this.floorShadow,
        this.softDisc,
      ];
    },
  };
  for (const t of [set.recordColor, set.recordNormal, set.recordRough, set.recordAniso, set.decal, set.floorShadow, set.softDisc]) {
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
  }
  for (const t of set.all()) t.anisotropy = maxAnisotropy;
  return set;
}

/** 글꼴이 늦게 도착하면 캔버스 텍스처(레이블·각인)를 다시 그린다. */
export function redrawCanvasTextures(set: ProceduralTextures): void {
  const label = drawRecordLabel(TEX_SIZE);
  const decal = drawDecal(2048, Math.round((2048 * CHASSIS_D) / CHASSIS_W));
  set.recordColor.image = label;
  set.recordColor.needsUpdate = true;
  set.decal.image = decal;
  set.decal.needsUpdate = true;
}
