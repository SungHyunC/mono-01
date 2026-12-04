import * as THREE from 'three';

/**
 * 스크롤 → 시네마틱 카메라 타임라인.
 * 브라우저 네이티브 스크롤을 그대로 두고, scrollY를 섹션 앵커에 대응시켜 샷(키프레임) 사이를 보간한다.
 * 각 샷은 '프레이밍 박스'(레이아웃 안의 빈 요소)에 피사체 AABB가 꽉 차도록 카메라 거리와
 * 렌즈 시프트(투영 행렬 오프셋)를 매 프레임 풀어 낸다. 데스크톱(1440×900)과 모바일(390×844)은
 * 서로 다른 키프레임 세트를 쓴다. 역스크롤하면 카메라만 되감기고 물리/선택 상태는 그대로 남는다.
 */

export type ShotId = 'hero' | 's2a' | 's2b' | 'lab' | 'gallery' | 'footer';

export interface ShotSpec {
  id: ShotId;
  az: number;
  el: number;
  fov: number;
  deck: number; // 0 = 전체 AABB, 1 = 덱(플래터+공명판) AABB
  explode: number;
  lid: number; // degrees
  bg: number; // 0 = #0B0C0F, 1 = #F2EFE9
  fill: number;
  shadow: number;
}

const DESKTOP: Record<ShotId, ShotSpec> = {
  hero: { id: 'hero', az: -27, el: 15, fov: 28, deck: 0, explode: 0, lid: 56, bg: 0, fill: 1.03, shadow: 0.85 },
  s2a: { id: 's2a', az: 30, el: 12, fov: 28, deck: 0, explode: 0, lid: 3, bg: 0, fill: 0.9, shadow: 0.85 },
  s2b: { id: 's2b', az: 36, el: 9, fov: 28, deck: 0, explode: 1, lid: 0, bg: 0, fill: 0.94, shadow: 0 },
  lab: { id: 'lab', az: 7, el: 57, fov: 28, deck: 0, explode: 0, lid: 60, bg: 0, fill: 0.99, shadow: 0.85 },
  gallery: { id: 'gallery', az: -35, el: 21, fov: 27, deck: 0, explode: 0, lid: 48, bg: 1, fill: 0.92, shadow: 1 },
  footer: { id: 'footer', az: -14, el: 23, fov: 28, deck: 0, explode: 0, lid: 34, bg: 0, fill: 0.9, shadow: 0.85 },
};

const MOBILE: Record<ShotId, ShotSpec> = {
  hero: { id: 'hero', az: -14, el: 29, fov: 30, deck: 0, explode: 0, lid: 54, bg: 0, fill: 1.1, shadow: 0.85 },
  s2a: { id: 's2a', az: 30, el: 13, fov: 30, deck: 0, explode: 0, lid: 3, bg: 0, fill: 0.92, shadow: 0.85 },
  s2b: { id: 's2b', az: 34, el: 10, fov: 30, deck: 0, explode: 1, lid: 0, bg: 0, fill: 0.96, shadow: 0 },
  // 덱(플래터+공명판)만으로 구도를 잡아 열린 커버는 프레임 위로 솟는다. fill은 커버 윗변이 부제 아래에 머무는 값.
  lab: { id: 'lab', az: 4, el: 64, fov: 30, deck: 1, explode: 0, lid: 64, bg: 0, fill: 0.86, shadow: 0.85 },
  gallery: { id: 'gallery', az: -33, el: 22, fov: 30, deck: 0, explode: 0, lid: 46, bg: 1, fill: 0.96, shadow: 1 },
  footer: { id: 'footer', az: -14, el: 24, fov: 30, deck: 0, explode: 0, lid: 34, bg: 0, fill: 0.92, shadow: 0.85 },
};

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Anchor {
  shot: ShotId;
  start: number;
  end: number;
  frame: HTMLElement;
}

export interface ShotState {
  spec: ShotSpec;
  region: Region;
  /** 현재 가장 지배적인 샷 */
  dominant: ShotId;
  /** S2 분해 섹션 진행도(콜아웃 표시용, 0..1) */
  explodeSection: number;
}

const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10); // smootherstep
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function blendSpec(a: ShotSpec, b: ShotSpec, t: number): ShotSpec {
  return {
    id: t < 0.5 ? a.id : b.id,
    az: lerp(a.az, b.az, t),
    el: lerp(a.el, b.el, t),
    fov: lerp(a.fov, b.fov, t),
    deck: lerp(a.deck, b.deck, t),
    explode: lerp(a.explode, b.explode, t),
    lid: lerp(a.lid, b.lid, t),
    bg: lerp(a.bg, b.bg, t),
    fill: lerp(a.fill, b.fill, t),
    shadow: lerp(a.shadow, b.shadow, t),
  };
}

export class ShotTimeline {
  anchors: Anchor[] = [];
  mobile = false;
  private smoothScroll = 0;
  private initialized = false;
  private s2Range: [number, number] = [0, 1];

  constructor(private readonly frames: Record<ShotId, HTMLElement>, private readonly sections: Record<'s1' | 's2' | 's3' | 's4' | 's5', HTMLElement>) {}

  /** 레이아웃이 바뀔 때(리사이즈·폰트 로드) 앵커를 다시 잰다. */
  measure(viewportW: number, viewportH: number): void {
    this.mobile = viewportW < 820 || viewportW / viewportH < 0.82;
    const top = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;
    const s2 = this.sections.s2;
    const s3 = this.sections.s3;
    const s4 = this.sections.s4;
    const s5 = this.sections.s5;
    const vh = viewportH;
    const s2Top = top(s2);
    const s2H = s2.offsetHeight;
    const s3Top = top(s3);
    const s3H = s3.offsetHeight;
    const s4Top = top(s4);
    const s4H = s4.offsetHeight;
    const s5Top = top(s5);
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
    const s2Scrollable = Math.max(1, s2H - vh);
    this.s2Range = [s2Top, s2Top + s2Scrollable];
    const s3Hold = Math.max(s3Top, s3Top + s3H - vh);
    const s4Start = s4Top - vh * 0.08;
    const s4Hold = Math.max(s4Start + 1, s4Top + s4H - vh);
    const s5Start = Math.min(maxScroll, Math.max(s4Hold + 1, s5Top));
    this.anchors = [
      { shot: 'hero', start: 0, end: 0, frame: this.frames.hero },
      { shot: 's2a', start: s2Top, end: s2Top + s2Scrollable * 0.04, frame: this.frames.s2a },
      { shot: 's2b', start: s2Top + s2Scrollable * 0.62, end: s2Top + s2Scrollable, frame: this.frames.s2b },
      { shot: 'lab', start: s3Top, end: s3Hold, frame: this.frames.lab },
      { shot: 'gallery', start: s4Start, end: s4Hold, frame: this.frames.gallery },
      { shot: 'footer', start: s5Start, end: Math.max(s5Start, maxScroll), frame: this.frames.footer },
    ];
  }

  /** 다음 evaluate()에서 스크롤 스무딩 없이 현재 위치로 바로 맞춘다(리사이즈 보정 직후 등). */
  snap(): void {
    this.initialized = false;
  }

  private specs(): Record<ShotId, ShotSpec> {
    return this.mobile ? MOBILE : DESKTOP;
  }

  evaluate(scrollY: number, dt: number, reduced: boolean): ShotState {
    if (!this.initialized || reduced) {
      this.smoothScroll = scrollY;
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-Math.min(dt, 0.1) / 0.085);
      this.smoothScroll += (scrollY - this.smoothScroll) * k;
      if (Math.abs(scrollY - this.smoothScroll) < 0.25) this.smoothScroll = scrollY;
    }
    const s = this.smoothScroll;
    const specs = this.specs();
    const a = this.anchors;
    const [r0, r1] = this.s2Range;
    const explodeSection = Math.max(0, Math.min(1, (scrollY - r0) / Math.max(1, r1 - r0)));

    let iA = 0;
    let iB = 0;
    let t = 0;
    if (s <= a[0].end) {
      iA = iB = 0;
    } else if (s >= a[a.length - 1].start) {
      iA = iB = a.length - 1;
    } else {
      for (let i = 0; i < a.length - 1; i++) {
        if (s >= a[i].start && s <= a[i].end) {
          iA = iB = i;
          break;
        }
        if (s > a[i].end && s < a[i + 1].start) {
          iA = i;
          iB = i + 1;
          t = (s - a[i].end) / Math.max(1, a[i + 1].start - a[i].end);
          break;
        }
      }
    }
    if (reduced && iA !== iB) {
      // 단계 전환: 가장 가까운 샷으로 즉시 컷
      if (t < 0.5) iB = iA;
      else iA = iB;
      t = 0;
    }
    const e = ease(Math.max(0, Math.min(1, t)));
    const specA = specs[a[iA].shot];
    const specB = specs[a[iB].shot];
    const spec = iA === iB ? { ...specA } : blendSpec(specA, specB, e);
    const ra = a[iA].frame.getBoundingClientRect();
    const rb = a[iB].frame.getBoundingClientRect();
    const region: Region =
      iA === iB
        ? { x: ra.left, y: ra.top, w: ra.width, h: ra.height }
        : {
            x: lerp(ra.left, rb.left, e),
            y: lerp(ra.top, rb.top, e),
            w: lerp(ra.width, rb.width, e),
            h: lerp(ra.height, rb.height, e),
          };
    return { spec, region, dominant: e < 0.5 ? a[iA].shot : a[iB].shot, explodeSection };
  }
}

/**
 * 피사체 AABB가 화면의 region 안에 fill 비율로 꽉 차도록 카메라 거리와 렌즈 시프트를 푼다.
 */
export class FramingSolver {
  private readonly corners = Array.from({ length: 8 }, () => new THREE.Vector3());
  /** 마지막으로 푼 시선 목표(피사체 AABB 중심, 월드 좌표) */
  readonly center = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  shiftX = 0;
  shiftY = 0;
  /** 마지막으로 푼 카메라–피사체 중심 거리(월드 단위, 검수용) */
  distance = 0;

  solve(camera: THREE.PerspectiveCamera, box: THREE.Box3, spec: ShotSpec, region: Region, viewW: number, viewH: number): void {
    box.getCenter(this.center);
    const az = THREE.MathUtils.degToRad(spec.az);
    const el = THREE.MathUtils.degToRad(spec.el);
    this.dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    this.fwd.copy(this.dir).negate();
    this.right.crossVectors(this.fwd, THREE.Object3D.DEFAULT_UP).normalize();
    this.up.crossVectors(this.right, this.fwd).normalize();
    const aspect = viewW / Math.max(1, viewH);
    const tanV = Math.tan(THREE.MathUtils.degToRad(spec.fov) / 2);
    const tanH = tanV * aspect;

    const { min, max } = box;
    let k = 0;
    for (let ix = 0; ix < 2; ix++)
      for (let iy = 0; iy < 2; iy++)
        for (let iz = 0; iz < 2; iz++) this.corners[k++].set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z);

    // 화면 region → NDC
    const W = Math.max(1, viewW);
    const H = Math.max(1, viewH);
    const rx0 = (region.x / W) * 2 - 1;
    const rx1 = ((region.x + region.w) / W) * 2 - 1;
    const ry0 = 1 - ((region.y + region.h) / H) * 2;
    const ry1 = 1 - (region.y / H) * 2;
    const rw = Math.max(0.05, rx1 - rx0) * spec.fill;
    const rh = Math.max(0.05, ry1 - ry0) * spec.fill;

    const radius = box.getSize(this.tmp).length() / 2;
    const project = (D: number) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const c of this.corners) {
        const vx = c.x - (this.center.x + this.dir.x * D);
        const vy = c.y - (this.center.y + this.dir.y * D);
        const vz = c.z - (this.center.z + this.dir.z * D);
        const z = vx * this.fwd.x + vy * this.fwd.y + vz * this.fwd.z;
        const x = vx * this.right.x + vy * this.right.y + vz * this.right.z;
        const y = vx * this.up.x + vy * this.up.y + vz * this.up.z;
        const zz = Math.max(1e-3, z);
        const nx = x / (zz * tanH);
        const ny = y / (zz * tanV);
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
      }
      return { minX, maxX, minY, maxY };
    };
    let lo = radius * 1.05 + 0.1;
    let hi = radius * 60 + 10;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2;
      const p = project(mid);
      const ratio = Math.max((p.maxX - p.minX) / rw, (p.maxY - p.minY) / rh);
      if (ratio > 1) lo = mid;
      else hi = mid;
    }
    const D = hi;
    this.distance = D;
    const p = project(D);
    const cx = (p.minX + p.maxX) / 2;
    const cy = (p.minY + p.maxY) / 2;
    this.shiftX = (rx0 + rx1) / 2 - cx;
    this.shiftY = (ry0 + ry1) / 2 - cy;

    camera.fov = spec.fov;
    camera.aspect = aspect;
    camera.near = Math.max(0.05, (D - radius) * 0.7);
    camera.far = D + radius * 2.5 + 20;
    camera.position.copy(this.center).addScaledVector(this.dir, D);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.center);
    camera.updateProjectionMatrix();
    // 렌즈 시프트: NDC = P·v 에서 P[2][0], P[2][1] 항으로 화면을 평행 이동
    camera.projectionMatrix.elements[8] -= this.shiftX;
    camera.projectionMatrix.elements[9] -= this.shiftY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  }
}
