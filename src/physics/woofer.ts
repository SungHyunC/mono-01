/**
 * 우퍼 콘 스프링-댐퍼 진동.
 *   z̈ = F_drive(f, A)·sin(φ) − k·z − c·ż      (단위 질량)
 * 실제 수백 Hz 진동은 60 fps에서 에일리어싱되므로, 오디오 주파수를 눈으로 읽을 수 있는
 * 표시 주파수로 사상한다(저음일수록 느리고 크게, 고음일수록 빠르고 작게: 변위 ∝ 1/f^0.75).
 * 구동력 진폭은 정상 상태 응답 |H(ω)| 의 역수로 보정해 목표 변위에 정확히 수렴시킨다.
 */

const STEP = 1 / 480;
const MAX_STEPS = 40;

export class WooferPhysics {
  /** 콘 변위(모델 단위, + = 위) */
  z = 0;
  v = 0;
  drive = 0;
  private phase = 0;
  private acc = 0;
  readonly f0 = 4.2; // Hz, 표시용 고유 진동수
  readonly zeta = 0.3;
  private readonly k = (2 * Math.PI * 4.2) ** 2;
  private readonly c = 2 * 0.3 * (2 * Math.PI * 4.2);
  /** 마지막으로 계산된 목표 변위(텔레메트리) */
  targetExcursion = 0;
  displayHz = 0;

  static displayFrequency(hz: number): number {
    return 2.4 * Math.pow(Math.max(20, hz) / 64, 0.62);
  }

  static excursion(hz: number, intensity: number): number {
    return 0.06 * intensity * Math.pow(64 / Math.max(20, hz), 0.75);
  }

  /** 프리셋 전환 등 급격한 변화 시 과도 응답을 준다. */
  kick(strength: number): void {
    this.v += strength;
  }

  step(dt: number, hz: number, intensity: number): void {
    const fv = WooferPhysics.displayFrequency(hz);
    const w = 2 * Math.PI * fv;
    const target = WooferPhysics.excursion(hz, intensity);
    const re = this.k - w * w;
    const im = this.c * w;
    const gain = Math.sqrt(re * re + im * im); // 1/|H|
    const amp = target * gain;
    this.targetExcursion = target;
    this.displayHz = fv;
    this.acc += Math.min(dt, MAX_STEPS * STEP);
    let n = 0;
    while (this.acc >= STEP && n < MAX_STEPS) {
      this.phase += w * STEP;
      if (this.phase > Math.PI * 2) this.phase -= Math.PI * 2;
      this.drive = amp * Math.sin(this.phase);
      const a = this.drive - this.k * this.z - this.c * this.v;
      this.v += a * STEP;
      this.z += this.v * STEP;
      this.acc -= STEP;
      n++;
    }
    if (!Number.isFinite(this.z) || !Number.isFinite(this.v)) {
      this.z = 0;
      this.v = 0;
    }
    this.z = Math.max(-0.2, Math.min(0.2, this.z));
  }
}
