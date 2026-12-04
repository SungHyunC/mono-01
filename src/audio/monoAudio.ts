/**
 * Web Audio 신스. 음원 파일 0개: 모든 소리는 오실레이터와 코드로 만든 노이즈 버퍼에서 나온다.
 * AudioContext는 사용자가 [소리 켬]을 누른 순간에만 생성된다(기본 음소거).
 *
 * 그래프: 기본음(sine f) + 2배음(triangle) + 3배음(sine) → 로우패스 → 소프트 새츄레이션
 *        + 바이닐 크래클(노이즈 버퍼, 플래터 속도 비례) + 럼블 → 마스터 게인
 *        회전 주기에 맞춘 와우(피치)·트레몰로(음량) 변조
 */

type Ctor = typeof AudioContext;

export class MonoAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private toneGain: GainNode | null = null;
  private osc: OscillatorNode[] = [];
  private filter: BiquadFilterNode | null = null;
  private crackleGain: GainNode | null = null;
  private rumbleGain: GainNode | null = null;
  private tremolo: GainNode | null = null;
  private enabled = false;
  /** 검증용: 이 페이지에서 생성된 AudioContext 수 */
  static contextsCreated = 0;

  isEnabled(): boolean {
    return this.enabled;
  }

  hasContext(): boolean {
    return this.ctx !== null;
  }

  async enable(): Promise<boolean> {
    const AC: Ctor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
    if (!AC) return false;
    if (!this.ctx) {
      this.ctx = new AC({ latencyHint: 'interactive' });
      MonoAudio.contextsCreated++;
      this.build(this.ctx);
    }
    try {
      await this.ctx.resume();
    } catch {
      return false;
    }
    this.enabled = true;
    const now = this.ctx.currentTime;
    this.master!.gain.cancelScheduledValues(now);
    this.master!.gain.setTargetAtTime(1, now, 0.06);
    return true;
  }

  disable(): void {
    this.enabled = false;
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0, now, 0.03);
    window.setTimeout(() => {
      if (!this.enabled && ctx.state === 'running') void ctx.suspend();
    }, 220);
  }

  private build(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    master.connect(comp).connect(ctx.destination);

    // 아날로그 따뜻함: tanh 소프트 클리핑
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 1.6) / Math.tanh(1.6);
    }
    shaper.curve = curve;
    shaper.oversample = '2x';

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2400;
    filter.Q.value = 0.6;

    const tremolo = ctx.createGain();
    tremolo.gain.value = 1;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0;
    toneGain.connect(filter).connect(shaper).connect(tremolo).connect(master);

    const partials: [OscillatorType, number, number][] = [
      ['sine', 1, 0.62],
      ['triangle', 2, 0.2],
      ['sine', 3, 0.08],
    ];
    this.osc = partials.map(([type, mul, gain]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 144 * mul;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(toneGain);
      o.start();
      return o;
    });

    // 바이닐 크래클 + 히스: 2초 노이즈 버퍼를 코드로 생성
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < len; i++) {
      let v = (rand() * 2 - 1) * 0.06;
      if (rand() < 0.0009) v += (rand() * 2 - 1) * 0.9; // 팝
      data[i] = v;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3200;
    band.Q.value = 0.7;
    const crackleGain = ctx.createGain();
    crackleGain.gain.value = 0;
    noise.connect(band).connect(crackleGain).connect(master);
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 60;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0;
    noise.connect(rumbleFilter).connect(rumbleGain).connect(master);
    noise.start();

    this.ctx = ctx;
    this.master = master;
    this.toneGain = toneGain;
    this.filter = filter;
    this.crackleGain = crackleGain;
    this.rumbleGain = rumbleGain;
    this.tremolo = tremolo;
  }

  /** 매 프레임(또는 값 변경 시) 호출. 모든 변화는 setTargetAtTime으로 부드럽게. */
  update(freq: number, amplitude: number, resonance: number, omega: number, theta: number): void {
    if (!this.ctx || !this.enabled || !this.toneGain) return;
    const now = this.ctx.currentTime;
    // 회전에 따른 와우(±4 cent)
    const wow = 1 + Math.sin(theta) * 0.0023 * Math.min(1, Math.abs(omega) / 3.5);
    this.osc.forEach((o, i) => {
      const mul = i + 1;
      o.frequency.setTargetAtTime(freq * mul * wow, now, 0.025);
    });
    const level = 0.32 * amplitude * (0.45 + 0.55 * resonance);
    this.toneGain.gain.setTargetAtTime(level, now, 0.05);
    this.filter!.frequency.setTargetAtTime(1400 + freq * 4.5, now, 0.08);
    const spin = Math.min(1.4, Math.abs(omega) / 3.49);
    this.crackleGain!.gain.setTargetAtTime(0.05 * spin, now, 0.1);
    this.rumbleGain!.gain.setTargetAtTime(0.18 * spin, now, 0.1);
    this.tremolo!.gain.setTargetAtTime(1 - 0.06 * spin * (0.5 + 0.5 * Math.sin(theta)), now, 0.03);
  }
}
