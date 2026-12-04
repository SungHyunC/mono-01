import { Spring } from './spring';

/**
 * 드래그·키보드 로터리 노브(role="slider"). 화면의 노브 각도는 스프링으로 값을 따라가고,
 * 같은 스프링 각도가 3D 섀시의 널링 다이얼에도 그대로 전달된다.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ARC = 270;
const TICKS = 31;

export interface KnobOptions {
  min: number;
  max: number;
  value: number;
  step: number;
  log?: boolean;
  format: (v: number) => string;
  onInput: (v: number) => void;
}

export class Knob {
  value: number;
  private readonly spring: Spring;
  private readonly ticks: SVGLineElement[] = [];
  private readonly cap: SVGGElement;
  private readonly output: HTMLElement | null;
  private dragging = false;
  private pointerId = -1;
  private lastX = 0;
  private lastY = 0;
  private reduced = false;

  constructor(private readonly el: HTMLElement, private readonly opt: KnobOptions) {
    this.value = opt.value;
    this.spring = new Spring(this.norm(opt.value), 260, 26);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('knob__svg');
    for (let i = 0; i < TICKS; i++) {
      const a = ((-ARC / 2 + (ARC * i) / (TICKS - 1) - 90) * Math.PI) / 180;
      const major = i % 5 === 0;
      const r0 = 51;
      const r1 = major ? 58 : 55.5;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(60 + Math.cos(a) * r0));
      line.setAttribute('y1', String(60 + Math.sin(a) * r0));
      line.setAttribute('x2', String(60 + Math.cos(a) * r1));
      line.setAttribute('y2', String(60 + Math.sin(a) * r1));
      line.setAttribute('class', major ? 'knob__tick knob__tick--major' : 'knob__tick');
      svg.appendChild(line);
      this.ticks.push(line);
    }
    const body = document.createElementNS(SVG_NS, 'circle');
    body.setAttribute('cx', '60');
    body.setAttribute('cy', '60');
    body.setAttribute('r', '44');
    body.setAttribute('class', 'knob__body');
    svg.appendChild(body);
    this.cap = document.createElementNS(SVG_NS, 'g');
    this.cap.setAttribute('class', 'knob__cap');
    // 널링 가장자리
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const l = document.createElementNS(SVG_NS, 'line');
      l.setAttribute('x1', String(60 + Math.cos(a) * 40));
      l.setAttribute('y1', String(60 + Math.sin(a) * 40));
      l.setAttribute('x2', String(60 + Math.cos(a) * 44));
      l.setAttribute('y2', String(60 + Math.sin(a) * 44));
      l.setAttribute('class', 'knob__knurl');
      this.cap.appendChild(l);
    }
    const face = document.createElementNS(SVG_NS, 'circle');
    face.setAttribute('cx', '60');
    face.setAttribute('cy', '60');
    face.setAttribute('r', '36');
    face.setAttribute('class', 'knob__face');
    this.cap.appendChild(face);
    const pointer = document.createElementNS(SVG_NS, 'line');
    pointer.setAttribute('x1', '60');
    pointer.setAttribute('y1', '30');
    pointer.setAttribute('x2', '60');
    pointer.setAttribute('y2', '44');
    pointer.setAttribute('class', 'knob__pointer');
    this.cap.appendChild(pointer);
    svg.appendChild(this.cap);
    el.prepend(svg);
    this.output = el.querySelector('[data-knob-value]');

    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('lostpointercapture', this.onUp);
    el.addEventListener('keydown', this.onKey);
    this.render(true);
  }

  setReduced(r: boolean): void {
    this.reduced = r;
  }

  /** 진행 중인 드래그를 즉시 해제한다(포인터 캡처 포함). */
  cancelDrag(): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.el.classList.remove('is-dragging');
    try {
      if (this.pointerId >= 0 && this.el.hasPointerCapture(this.pointerId)) this.el.releasePointerCapture(this.pointerId);
    } catch {
      /* noop */
    }
    this.pointerId = -1;
  }

  private norm(v: number): number {
    const { min, max, log } = this.opt;
    if (log) return Math.log(v / min) / Math.log(max / min);
    return (v - min) / (max - min);
  }

  private denorm(t: number): number {
    const { min, max, log } = this.opt;
    const c = Math.max(0, Math.min(1, t));
    if (log) return min * Math.pow(max / min, c);
    return min + (max - min) * c;
  }

  setValue(v: number, emit: boolean): void {
    const { min, max, step } = this.opt;
    const q = Math.round(Math.max(min, Math.min(max, v)) / step) * step;
    const changed = Math.abs(q - this.value) > 1e-9;
    this.value = q;
    this.spring.set(this.norm(q));
    if (this.reduced) this.spring.snap(this.norm(q));
    this.render(false);
    if (changed && emit) this.opt.onInput(q);
  }

  /** 스프링 각도(라디안, −135°…+135°): 3D 다이얼 동기화용 */
  angle(): number {
    return ((this.spring.value - 0.5) * ARC * Math.PI) / 180;
  }

  tick(dt: number): void {
    if (this.spring.settled()) return;
    this.spring.step(dt);
    this.render(true);
  }

  private render(visualOnly: boolean): void {
    const deg = (this.spring.value - 0.5) * ARC;
    this.cap.setAttribute('transform', `rotate(${deg.toFixed(2)} 60 60)`);
    const lit = Math.round(this.norm(this.value) * (TICKS - 1));
    if (!visualOnly) {
      this.ticks.forEach((t, i) => t.classList.toggle('is-lit', i <= lit));
      const text = this.opt.format(this.value);
      this.el.setAttribute('aria-valuenow', String(Math.round(this.value * 100) / 100));
      this.el.setAttribute('aria-valuetext', text);
      if (this.output) this.output.textContent = text;
    }
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.dragging = true;
    this.pointerId = e.pointerId;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.el.setPointerCapture(e.pointerId);
    this.el.classList.add('is-dragging');
    this.el.focus({ preventScroll: true });
    e.preventDefault();
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    const fine = e.shiftKey ? 0.25 : 1;
    const t = this.norm(this.value) + ((dx - dy) / 220) * fine;
    this.setValue(this.denorm(t), true);
  };

  private readonly onUp = (): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.pointerId = -1;
    this.el.classList.remove('is-dragging');
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    const t = this.norm(this.value);
    let next: number | null = null;
    const small = 1 / 96;
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        next = t + small;
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        next = t - small;
        break;
      case 'PageUp':
        next = t + small * 8;
        break;
      case 'PageDown':
        next = t - small * 8;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    this.setValue(this.denorm(next), true);
  };
}
