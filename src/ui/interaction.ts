/**
 * 3D(또는 2D 폴백) 표면 직접 조작: 플래터 잡아 돌리기, 공명판 쓸기.
 *
 * 터치 스크롤 보호 원칙
 *  - 일반 배경 위 세로 스와이프는 브라우저 기본 스크롤을 100% 유지한다.
 *  - 손가락이 플래터/공명판 히트 영역에서 시작될 때만 touchstart에서 preventDefault 한다.
 *  - pointercancel / lostpointercapture / blur 시 드래그를 안전하게 해제한다.
 */

export type SurfaceKind = 'platter' | 'plate';

export interface SurfaceHit {
  kind: SurfaceKind;
  /** 플래터: 스핀들 기준 각도(atan2(z, x), 시계 방향 +) */
  angle: number;
  /** 공명판: 정규화 좌표(반경 1) */
  u: number;
  v: number;
  inside: boolean;
}

export interface SurfaceHitTester {
  hit(clientX: number, clientY: number, only?: SurfaceKind): SurfaceHit | null;
}

export interface SurfaceHandlers {
  platterDown(angle: number, t: number): void;
  platterMove(angle: number, t: number): void;
  platterUp(): void;
  plateDown(u: number, v: number): void;
  plateMove(u: number, v: number, vu: number, vv: number): void;
  plateUp(): void;
}

const BLOCK_SELECTOR = 'a, button, input, select, textarea, label, output, [role="slider"], [data-surface-block]';

export class SurfaceInteraction {
  private active: { id: number; kind: SurfaceKind } | null = null;
  private lastU = 0;
  private lastV = 0;
  private lastT = 0;
  private hoverQueued = false;
  private hoverX = 0;
  private hoverY = 0;
  enabled = true;

  constructor(private readonly tester: SurfaceHitTester, private readonly h: SurfaceHandlers) {
    window.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    window.addEventListener('blur', this.onCancel);
    document.documentElement.addEventListener('lostpointercapture', this.onLost);
    document.addEventListener('visibilitychange', this.onCancel);
    document.addEventListener('touchstart', this.onTouchStart, { passive: false });
    document.addEventListener('touchmove', this.onTouchMove, { passive: false });
    // 드래그 중 텍스트 선택·네이티브 드래그 방지
    document.addEventListener('selectstart', this.onSelectStart);
    document.addEventListener('dragstart', this.onSelectStart);
  }

  private readonly onSelectStart = (e: Event): void => {
    if (this.active) e.preventDefault();
  };

  isDragging(): boolean {
    return this.active !== null;
  }

  /** 진행 중인 플래터/공명판 드래그를 즉시 해제한다(포인터 캡처·is-grabbing 포함). */
  cancel(): void {
    this.end();
    document.documentElement.classList.remove('is-grabbing');
  }

  private blocked(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(BLOCK_SELECTOR) !== null;
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (!this.enabled || e.touches.length !== 1) return;
    if (this.blocked(e.target)) return;
    const t = e.touches[0];
    const hit = this.tester.hit(t.clientX, t.clientY);
    // 히트 영역 위에서 시작한 터치만 스크롤을 막는다
    if (hit && hit.inside) e.preventDefault();
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (this.active) e.preventDefault();
  };

  private readonly onDown = (e: PointerEvent): void => {
    if (!this.enabled || this.active || !e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.blocked(e.target)) return;
    const hit = this.tester.hit(e.clientX, e.clientY);
    if (!hit || !hit.inside) return;
    this.active = { id: e.pointerId, kind: hit.kind };
    e.preventDefault();
    try {
      document.documentElement.setPointerCapture(e.pointerId);
    } catch {
      /* 일부 환경에서 캡처 불가: window 리스너로 계속 추적 */
    }
    document.documentElement.classList.add('is-grabbing');
    if (hit.kind === 'platter') {
      this.h.platterDown(hit.angle, e.timeStamp);
    } else {
      this.lastU = hit.u;
      this.lastV = hit.v;
      this.lastT = e.timeStamp;
      this.h.plateDown(hit.u, hit.v);
    }
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (this.active && e.pointerId === this.active.id) {
      const hit = this.tester.hit(e.clientX, e.clientY, this.active.kind);
      if (!hit) return;
      if (this.active.kind === 'platter') {
        this.h.platterMove(hit.angle, e.timeStamp);
      } else {
        const dt = Math.max(1, e.timeStamp - this.lastT) / 1000;
        const vu = (hit.u - this.lastU) / dt;
        const vv = (hit.v - this.lastV) / dt;
        this.lastU = hit.u;
        this.lastV = hit.v;
        this.lastT = e.timeStamp;
        this.h.plateMove(hit.u, hit.v, vu, vv);
      }
      return;
    }
    if (e.pointerType !== 'mouse' || !this.enabled) return;
    this.hoverX = e.clientX;
    this.hoverY = e.clientY;
    if (!this.hoverQueued) {
      this.hoverQueued = true;
      requestAnimationFrame(this.updateHover);
    }
  };

  private readonly updateHover = (): void => {
    this.hoverQueued = false;
    const el = document.elementFromPoint(this.hoverX, this.hoverY);
    const hit = !this.blocked(el) ? this.tester.hit(this.hoverX, this.hoverY) : null;
    document.documentElement.classList.toggle('is-grabbable', !!hit && hit.inside);
  };

  private end(): void {
    if (!this.active) return;
    const { kind, id } = this.active;
    this.active = null;
    try {
      if (document.documentElement.hasPointerCapture(id)) document.documentElement.releasePointerCapture(id);
    } catch {
      /* noop */
    }
    document.documentElement.classList.remove('is-grabbing');
    if (kind === 'platter') this.h.platterUp();
    else this.h.plateUp();
  }

  private readonly onUp = (e: PointerEvent): void => {
    if (this.active && e.pointerId === this.active.id) this.end();
  };

  private readonly onCancel = (): void => {
    this.end();
  };

  private readonly onLost = (e: PointerEvent): void => {
    if (this.active && e.pointerId === this.active.id) this.end();
  };
}
