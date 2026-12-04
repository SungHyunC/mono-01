/**
 * 플래터 회전 관성 물리.
 *
 * 상태는 각도 theta(시계 방향 +, rad)와 각속도 omega(rad/s).
 *   I · dω/dt = τ_motor + τ_hand + τ_friction
 * - τ_motor: 다이렉트 드라이브 모터. 목표 속도와의 차이에 비례하되 최대 토크로 제한된다.
 * - τ_hand : 사용자가 플래터를 잡았을 때의 손 스프링-댐퍼 토크(미끄러짐 한계 포함).
 * - τ_friction: 베어링 점성 마찰(−cω) + 쿨롱 마찰(−μ·sgn ω).
 * 240 Hz 고정 타임스텝으로 적분하고, 프레임 dt는 호출 측에서 클램프한다.
 */

export type RpmMode = 'rpm33' | 'rpm45' | 'stop';

export const OMEGA_33 = ((100 / 3) * 2 * Math.PI) / 60; // 3.4907 rad/s
export const OMEGA_45 = (45 * 2 * Math.PI) / 60; // 4.7124 rad/s

const STEP = 1 / 240;
const MAX_STEPS = 24;

/** 레코드 위 바늘이 지나는 반경 범위(모델 단위, 1 = 10 cm). */
export const GROOVE_OUTER = 1.43;
export const GROOVE_INNER = 0.66;
/** 시각적 재생 길이: 바깥 홈에서 안쪽 홈까지 이 회전 수만큼 걸린다. */
const PLAY_REVOLUTIONS = 150;

function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

/** 스트로보 샘플링으로 인지되는 표류 속도: 교정 속도의 정수배 근처에서 0이 된다. */
function strobeFold(omega: number, calibrated: number): number {
  return omega - calibrated * Math.round(omega / calibrated);
}

export interface PlatterTelemetry {
  omega: number;
  rpm: number;
  motor: number;
  hand: number;
  friction: number;
  grabbing: boolean;
}

export class PlatterPhysics {
  theta = 0;
  omega = 0;
  readonly inertia = 0.032; // kg·m² (2.8 kg · 0.15 m 디스크)

  mode: RpmMode = 'rpm33';
  motorGain = 1.15; // N·m / (rad/s)
  motorMaxTorque = 0.16; // N·m
  viscous = 0.0014; // N·m·s
  coulomb = 0.0011; // N·m
  private braking = false;

  // 손 그랩
  private grabbing = false;
  private grabTarget = 0;
  private lastPointerAngle = 0;
  private pointerOmega = 0;
  private lastPointerTime = 0;
  readonly grabStiffness = 24; // N·m/rad
  readonly grabDamping = 1.05; // N·m·s/rad
  readonly handMaxTorque = 1.6; // N·m
  readonly slipLimit = 0.9; // rad

  // 텔레메트리 토크
  tauMotor = 0;
  tauHand = 0;
  tauFriction = 0;

  // 스트로브 링(33⅓, 45 교정)의 인지 각도
  strobe33 = 0;
  strobe45 = 0;

  // 톤암 상태
  /** 0 = 바깥 홈, 1 = 안쪽 홈 */
  playProgress = 0;
  armYaw = 0; // 출력: 월드 각도(rad, atan2(z,x) 기준)
  armLift = 1; // 1 = 들림, 0 = 레코드 위
  private armYawVel = 0;
  private armLiftVel = 0;
  private acc = 0;
  private time = 0;

  constructor(
    /** 바늘 반경 r → 톤암 각도 변환(모델 기하에 의존) */
    private readonly yawForRadius: (r: number) => number,
    private readonly restYaw: number,
  ) {
    this.armYaw = restYaw;
  }

  setMode(mode: RpmMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.braking = mode === 'stop' && Math.abs(this.omega) > 0.05;
  }

  targetOmega(): number {
    if (this.mode === 'rpm33') return OMEGA_33;
    if (this.mode === 'rpm45') return OMEGA_45;
    return 0;
  }

  /** 손으로 플래터를 잡는다. pointerAngle = 스핀들 중심 기준 포인터 각도(시계 방향 +). */
  beginGrab(pointerAngle: number, timeMs: number): void {
    this.grabbing = true;
    this.braking = false;
    this.grabTarget = this.theta;
    this.lastPointerAngle = pointerAngle;
    this.lastPointerTime = timeMs;
    this.pointerOmega = this.omega;
  }

  moveGrab(pointerAngle: number, timeMs: number): void {
    if (!this.grabbing) return;
    const d = wrapAngle(pointerAngle - this.lastPointerAngle);
    this.lastPointerAngle = pointerAngle;
    this.grabTarget += d;
    // 손이 플래터보다 너무 앞서면 미끄러진다.
    const lead = this.grabTarget - this.theta;
    if (lead > this.slipLimit) this.grabTarget = this.theta + this.slipLimit;
    if (lead < -this.slipLimit) this.grabTarget = this.theta - this.slipLimit;
    const dt = Math.max(1, timeMs - this.lastPointerTime) / 1000;
    this.lastPointerTime = timeMs;
    const inst = d / dt;
    this.pointerOmega += (inst - this.pointerOmega) * Math.min(1, dt * 18);
  }

  endGrab(): void {
    this.grabbing = false;
  }

  isGrabbing(): boolean {
    return this.grabbing;
  }

  /** 키보드/버튼용 튕기기: 각운동량 충격량을 더한다. */
  impulse(deltaOmega: number): void {
    this.omega += deltaOmega;
    this.braking = false;
  }

  step(dt: number, reducedMotion: boolean): void {
    this.acc += Math.min(dt, MAX_STEPS * STEP);
    let n = 0;
    while (this.acc >= STEP && n < MAX_STEPS) {
      this.integrate(STEP);
      this.acc -= STEP;
      n++;
    }
    this.updateArm(dt, reducedMotion);
  }

  private integrate(h: number): void {
    this.time += h;
    const target = this.targetOmega();
    let motor = 0;
    if (this.mode !== 'stop') {
      motor = this.motorGain * (target - this.omega);
    } else if (this.braking) {
      motor = -this.motorGain * this.omega;
      if (Math.abs(this.omega) < 0.04) this.braking = false;
    }
    motor = Math.max(-this.motorMaxTorque, Math.min(this.motorMaxTorque, motor));

    let hand = 0;
    if (this.grabbing) {
      // 포인터 각속도는 잡고 있는 동안 서서히 0으로(멈춰 잡은 손)
      this.pointerOmega *= Math.exp(-h * 6);
      hand =
        this.grabStiffness * (this.grabTarget - this.theta) +
        this.grabDamping * (this.pointerOmega - this.omega);
      hand = Math.max(-this.handMaxTorque, Math.min(this.handMaxTorque, hand));
    }

    let friction = -this.viscous * this.omega;
    const sgn = Math.sign(this.omega);
    const coulomb = this.coulomb * sgn;
    // 쿨롱 마찰이 속도 부호를 뒤집지 않도록 처리
    if (Math.abs(this.omega) < (this.coulomb / this.inertia) * h && Math.abs(motor + hand) < this.coulomb) {
      friction = 0;
      this.omega = 0;
    } else {
      friction -= coulomb;
    }

    const alpha = (motor + hand + friction) / this.inertia;
    this.omega += alpha * h;
    if (!Number.isFinite(this.omega)) this.omega = 0;
    this.omega = Math.max(-40, Math.min(40, this.omega));
    const dTheta = this.omega * h;
    this.theta += dTheta;
    if (Math.abs(this.theta) > 1e6) {
      const wrap = 2 * Math.PI * Math.round(this.theta / (2 * Math.PI));
      this.theta -= wrap;
      this.grabTarget -= wrap;
    }

    this.strobe33 = wrapAngle(this.strobe33 + strobeFold(this.omega, OMEGA_33) * h);
    this.strobe45 = wrapAngle(this.strobe45 + strobeFold(this.omega, OMEGA_45) * h);

    // 재생 진행: 레코드가 바늘 아래를 지나간 회전량
    if (this.mode !== 'stop' && this.armLift < 0.2) {
      this.playProgress += dTheta / (2 * Math.PI * PLAY_REVOLUTIONS);
      if (this.playProgress > 1) this.playProgress = 0; // 리드아웃 후 다시 바깥 홈으로
      if (this.playProgress < 0) this.playProgress = 0;
    }

    this.tauMotor = motor;
    this.tauHand = hand;
    this.tauFriction = friction;
  }

  private updateArm(dt: number, reducedMotion: boolean): void {
    const playing = this.mode !== 'stop';
    const r = GROOVE_OUTER - (GROOVE_OUTER - GROOVE_INNER) * this.playProgress;
    const targetYaw = playing ? this.yawForRadius(r) : this.restYaw;
    // 이동 중에는 들고, 도착하면 내린다(큐잉)
    const yawErr = targetYaw - this.armYaw;
    const targetLift = playing && Math.abs(yawErr) < 0.01 ? 0 : 1;
    if (reducedMotion) {
      this.armYaw = targetYaw;
      this.armLift = targetLift;
      this.armYawVel = 0;
      this.armLiftVel = 0;
      return;
    }
    const h = Math.min(dt, 1 / 30);
    // 임계 감쇠 스프링(유압 큐 리프트의 묵직한 움직임)
    const wy = 5.2;
    this.armYawVel += (wy * wy * yawErr - 2 * wy * this.armYawVel) * h;
    // 리프트가 내려가 있지 않으면 수평 이동이 허용된다
    const liftGate = this.armLift > 0.85 || Math.abs(yawErr) < 0.012 ? 1 : 0.15;
    this.armYaw += this.armYawVel * h * liftGate;
    const wl = 4.2;
    const liftErr = targetLift - this.armLift;
    this.armLiftVel += (wl * wl * liftErr - 2 * wl * this.armLiftVel) * h;
    this.armLift = Math.max(0, Math.min(1, this.armLift + this.armLiftVel * h));
  }

  /** 레코드 미세 휨에 따른 톤암 상하 흔들림(모델 단위). */
  warpWobble(): number {
    if (this.armLift > 0.3) return 0;
    return Math.sin(this.theta * 2) * 0.0018 + Math.sin(this.theta * 5 + 1.3) * 0.0006;
  }

  rpm(): number {
    return (this.omega * 60) / (2 * Math.PI);
  }

  telemetry(): PlatterTelemetry {
    return {
      omega: this.omega,
      rpm: this.rpm(),
      motor: this.tauMotor,
      hand: this.tauHand,
      friction: this.tauFriction,
      grabbing: this.grabbing,
    };
  }
}
