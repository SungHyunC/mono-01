/**
 * 「MONO-01 어쿠스틱 스펙 카드」. 현재 마감·주파수·공명 패턴을 2D 캔버스에 그려
 * PNG로 저장한다. 100% 브라우저 로컬 처리(서버 전송 없음).
 */

export interface SpecCardData {
  finishName: string;
  finishFlat: [string, string];
  freq: number;
  n: number;
  m: number;
  amplitude: number;
  resonance: number;
  rpmLabel: string;
  reservation: string | null;
  date: Date;
  px: Float32Array;
  py: Float32Array;
  seed: Float32Array;
  count: number;
}

export const CARD_W = 1200;
export const CARD_H = 1500;

/** 공명판 둘레 각도 눈금의 안쪽·바깥쪽 반경 오프셋(카드 단위) */
const TICK_IN = 24;
const TICK_OUT = 40;
/** 스펙 표 상단(카드 단위). 6시 눈금 끝(684 + 348 + 40 = 1072)과 32 떨어진다. */
const TABLE_TOP = 1104;

const INK = '#F4F1EA';
const MUTED = '#9D988E';
const COPPER = '#D97736';
const BG = '#0B0C0F';
const SURFACE = '#12141A';

function fmtMode(v: number): string {
  return Math.abs(v - Math.round(v)) < 0.02 ? String(Math.round(v)) : v.toFixed(2);
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function drawSpecCard(ctx: CanvasRenderingContext2D, width: number, height: number, d: SpecCardData): void {
  const s = width / CARD_W;
  ctx.save();
  ctx.setTransform(s, 0, 0, height / CARD_H, 0, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.strokeStyle = 'rgba(244,241,234,0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, CARD_W - 72, CARD_H - 72);

  // 헤더
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = '600 132px "Clash Display", "General Sans", sans-serif';
  ctx.fillText('MONO-01', 84, 196);
  ctx.font = '600 38px "Pretendard Variable", "Pretendard", sans-serif';
  ctx.fillStyle = MUTED;
  ctx.fillText('어쿠스틱 스펙 카드', 88, 254);
  ctx.textAlign = 'right';
  ctx.font = '500 26px "JetBrains Mono", monospace';
  const date = `${d.date.getFullYear()}.${pad(d.date.getMonth() + 1)}.${pad(d.date.getDate())}`;
  ctx.fillText(date, CARD_W - 84, 122);
  ctx.fillStyle = d.reservation ? COPPER : MUTED;
  ctx.fillText(d.reservation ? `예약 ${d.reservation}` : '청음 예약 전', CARD_W - 84, 162);

  // 공명판 + 입자
  // 세로 배치(카드 단위 1200×1500): 부제 하단(약 264) ─ 여백 32 ─ 눈금 바깥(cy − R − TICK_OUT)
  // … 눈금 바깥(cy + R + TICK_OUT) ─ 여백 32 ─ 스펙 표(TABLE_TOP). 1600×2000 PNG에서 위아래 약 43px씩 비운다.
  const cx = CARD_W / 2;
  const cy = 684;
  const R = 348;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 14, 0, Math.PI * 2);
  ctx.fillStyle = '#1b1712';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = COPPER;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = '#15161a';
  ctx.fill();
  // 각도 눈금
  ctx.strokeStyle = 'rgba(244,241,234,0.28)';
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    const r0 = R + TICK_IN;
    const r1 = R + (k % 6 === 0 ? TICK_OUT : TICK_OUT - 7);
    ctx.lineWidth = k % 6 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  const dot = 2.7;
  for (let i = 0; i < d.count; i++) {
    const copper = (d.seed[i] * 91.7) % 1 > 0.7;
    ctx.fillStyle = copper ? '#d0844d' : '#efe7d5';
    ctx.beginPath();
    ctx.arc(cx + d.px[i] * R, cy + d.py[i] * R, dot * (0.75 + ((d.seed[i] * 3.917) % 1) * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }

  // 스펙 표(첫 줄 기준선 = TABLE_TOP + 56)
  const top = TABLE_TOP + 56;
  ctx.fillStyle = SURFACE;
  ctx.fillRect(84, TABLE_TOP, CARD_W - 168, 250);
  const rows: [string, string][] = [
    ['마감', d.finishName],
    ['주파수', `${d.freq.toFixed(1)} Hz`],
    ['모드', `n = ${fmtMode(d.n)} · m = ${fmtMode(d.m)}`],
    ['진폭', `${Math.round(d.amplitude * 100)} %`],
    ['플래터', d.rpmLabel],
    ['공명도', d.resonance.toFixed(2)],
  ];
  rows.forEach(([k, v], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 120 + col * 500;
    const y = top + row * 78;
    ctx.textAlign = 'left';
    ctx.font = '500 26px "Pretendard Variable", "Pretendard", sans-serif';
    ctx.fillStyle = MUTED;
    ctx.fillText(k, x, y);
    ctx.font = '500 34px "JetBrains Mono", monospace';
    ctx.fillStyle = INK;
    ctx.fillText(v, x + 130, y);
  });
  // 마감 스와치
  const g = ctx.createLinearGradient(980, top - 30, 1080, top + 30);
  g.addColorStop(0, d.finishFlat[0]);
  g.addColorStop(1, d.finishFlat[1]);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(1010, top - 36, 60, 44, 10);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.font = '400 24px "JetBrains Mono", monospace';
  ctx.fillStyle = MUTED;
  ctx.fillText(`W(x, y) = cos(${fmtMode(d.n)}πx)·cos(${fmtMode(d.m)}πy) − cos(${fmtMode(d.m)}πx)·cos(${fmtMode(d.n)}πy)`, 88, 1400);
  ctx.font = '400 24px "Pretendard Variable", "Pretendard", sans-serif';
  ctx.fillText('데모 카드 · 이 브라우저 안에서 생성됨 · 어떤 정보도 서버로 전송되지 않습니다', 88, 1442);
  ctx.restore();
}

/** 고해상도(1600×2000) PNG를 로컬에서 만들어 저장한다. */
export function exportSpecCard(d: SpecCardData): Promise<boolean> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 2000;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(false);
      return;
    }
    drawSpecCard(ctx, canvas.width, canvas.height, d);
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MONO-01-spec-card-${Math.round(d.freq)}Hz.png`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve(true);
    }, 'image/png');
  });
}
