/**
 * MONO-01 설계 치수(1 단위 = 10 cm). 3D 모델, 각인 텍스처, 톤암 기하, 2D 폴백 평면도가 모두
 * 이 값을 공유한다.
 */

export const FEET_H = 0.34;
export const CHASSIS_W = 6.2;
export const CHASSIS_D = 3.8;
export const CHASSIS_H = 0.56;
export const CHASSIS_CORNER = 0.42;
export const CHASSIS_CHAMFER = 0.045;
export const CHASSIS_TOP = FEET_H + CHASSIS_H;

export const PLATTER_CENTER = { x: -1.25, z: -0.08 } as const;
export const PLATTER_RADIUS = 1.56;
export const PLATTER_HEIGHT = 0.2;
export const PLATTER_LIFT = 0.05; // 베어링 허브 위 간격
export const RECORD_RADIUS = 1.5;
export const RECORD_THICKNESS = 0.022;
export const PLATTER_TOP = CHASSIS_TOP + PLATTER_LIFT + PLATTER_HEIGHT;
export const RECORD_SURFACE = PLATTER_TOP + 0.004 + RECORD_THICKNESS;

export const TONEARM_PIVOT = { x: 0.7, z: -1.15 } as const;
export const TONEARM_LENGTH = 2.4;
export const TONEARM_REST_YAW = (88 * Math.PI) / 180;
export const TONEARM_HEIGHT = 0.4; // 섀시 상판 위 암 파이프 높이

export const PLATE_CENTER = { x: 1.98, z: -0.32 } as const;
export const PLATE_RADIUS = 0.82;
export const PLATE_PEDESTAL = 0.08;
export const PLATE_THICKNESS = 0.035;
export const PLATE_TOP = CHASSIS_TOP + PLATE_PEDESTAL + PLATE_THICKNESS;

export interface DialSpec {
  x: number;
  z: number;
  radius: number;
  sideHeight: number;
  label: string;
}

export const DIAL_SPECS: readonly DialSpec[] = [
  { x: 1.55, z: 1.28, radius: 0.24, sideHeight: 0.17, label: 'FREQ' },
  { x: 2.45, z: 1.28, radius: 0.24, sideHeight: 0.17, label: 'AMP' },
];

export const LID = { w: 6.14, d: 3.74, h: 0.98, wall: 0.035, top: 0.045, corner: 0.38 } as const;

/** 바닥 그림자 평면 크기(섀시 대비 배율). 텍스처 좌표와 3D 평면이 같은 값을 쓴다. */
export const FLOOR_SHADOW_SCALE = { x: 1.55, z: 1.75 } as const;

export const FEET_POSITIONS: readonly { x: number; z: number }[] = [
  { x: -2.6, z: -1.42 },
  { x: 2.6, z: -1.42 },
  { x: -2.6, z: 1.42 },
  { x: 2.6, z: 1.42 },
];

export const WOOFER_CENTER = { x: 0.15, z: 0.05 } as const;
export const WOOFER_RADIUS = 1.22;

/** 분해(explode = 1) 시 각 층의 수직 이동량 */
export const EXPLODE = {
  lid: 3.15,
  platter: 2.0,
  plate: 1.05,
  chassis: 0,
  feet: -0.32,
  magnet: -0.78,
  spider: -1.3,
  coil: -1.78,
  cone: -2.38,
  lift: 1.15, // 전체 모델을 위로 띄워 바닥 아래로 내려가지 않게
} as const;

/** 바늘 반경 r(스핀들 기준) → 톤암 월드 각도(atan2(z, x)) */
export function tonearmYawForRadius(r: number): number {
  const dx = PLATTER_CENTER.x - TONEARM_PIVOT.x;
  const dz = PLATTER_CENTER.z - TONEARM_PIVOT.z;
  const d = Math.hypot(dx, dz);
  const L = TONEARM_LENGTH;
  const base = Math.atan2(dz, dx);
  const c = Math.max(-1, Math.min(1, (d * d + L * L - r * r) / (2 * d * L)));
  return base - Math.acos(c);
}
