/**
 * 60 fps 스프링(질량-스프링-댐퍼). 마이크로 인터랙션(노브 회전, 세그먼트 썸 이동)에 쓴다.
 * 반암시적 오일러 + dt 클램프로 탭 전환 후에도 폭발하지 않는다.
 */
export class Spring {
  value: number;
  target: number;
  velocity = 0;

  constructor(initial: number, private stiffness = 320, private damping = 30) {
    this.value = initial;
    this.target = initial;
  }

  set(target: number): void {
    this.target = target;
  }

  snap(v: number): void {
    this.value = v;
    this.target = v;
    this.velocity = 0;
  }

  step(dt: number): number {
    const h = Math.min(dt, 1 / 30);
    const sub = 4;
    const k = h / sub;
    for (let i = 0; i < sub; i++) {
      const a = this.stiffness * (this.target - this.value) - this.damping * this.velocity;
      this.velocity += a * k;
      this.value += this.velocity * k;
    }
    if (Math.abs(this.target - this.value) < 1e-4 && Math.abs(this.velocity) < 1e-3) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }

  settled(): boolean {
    return this.value === this.target && this.velocity === 0;
  }
}
