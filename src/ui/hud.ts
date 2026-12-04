/**
 * [물리 보기] HUD 패널(기본 OFF). FPS·프레임 시간·드로우콜·삼각형·DPR, 플래터 토크, 입자 충돌,
 * 우퍼 변위를 8 Hz로 갱신한다. 3D 힘 벡터/토크 호는 ForceOverlay가 그린다.
 */

export interface HudData {
  fps: number;
  frameMs: number;
  calls: number;
  triangles: number;
  dpr: number;
  renderer: string;
  particles: number;
  contacts: number;
  boundary: number;
  meanForce: number;
  omega: number;
  rpm: number;
  tauMotor: number;
  tauHand: number;
  tauFriction: number;
  wooferZ: number;
  wooferHz: number;
  mode: string;
  resonance: number;
}

export class PhysicsHud {
  private readonly cells = new Map<string, HTMLElement>();
  private acc = 0;
  visible = false;

  constructor(private readonly el: HTMLElement) {
    el.querySelectorAll<HTMLElement>('[data-hud]').forEach((c) => this.cells.set(c.dataset.hud ?? '', c));
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.hidden = !v;
  }

  update(dt: number, d: HudData): void {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.125) return;
    this.acc = 0;
    const set = (k: string, v: string) => {
      const c = this.cells.get(k);
      if (c && c.textContent !== v) c.textContent = v;
    };
    set('fps', d.fps.toFixed(0));
    set('ms', d.frameMs.toFixed(1));
    set('calls', String(d.calls));
    set('tris', d.triangles >= 1000 ? `${(d.triangles / 1000).toFixed(1)}k` : String(d.triangles));
    set('dpr', d.dpr.toFixed(2));
    set('renderer', d.renderer);
    set('particles', d.particles.toLocaleString('ko-KR'));
    set('contacts', d.contacts.toLocaleString('ko-KR'));
    set('boundary', String(d.boundary));
    set('force', d.meanForce.toFixed(3));
    set('omega', d.omega.toFixed(2));
    set('rpm', d.rpm.toFixed(1));
    set('motor', d.tauMotor.toFixed(3));
    set('hand', d.tauHand.toFixed(3));
    set('friction', d.tauFriction.toFixed(4));
    set('woofer', (d.wooferZ * 100).toFixed(2));
    set('wooferHz', d.wooferHz.toFixed(2));
    set('mode', d.mode);
    set('resonance', d.resonance.toFixed(2));
  }
}
