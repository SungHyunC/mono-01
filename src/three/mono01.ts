import * as THREE from 'three';
import type { MaterialLibrary } from './materials';
import {
  CHASSIS_CHAMFER,
  CHASSIS_CORNER,
  CHASSIS_D,
  CHASSIS_H,
  CHASSIS_TOP,
  CHASSIS_W,
  DIAL_SPECS,
  EXPLODE,
  FEET_H,
  FEET_POSITIONS,
  FLOOR_SHADOW_SCALE,
  LID,
  PLATE_CENTER,
  PLATE_PEDESTAL,
  PLATE_RADIUS,
  PLATE_THICKNESS,
  PLATTER_CENTER,
  PLATTER_HEIGHT,
  PLATTER_LIFT,
  PLATTER_RADIUS,
  RECORD_RADIUS,
  RECORD_THICKNESS,
  TONEARM_HEIGHT,
  TONEARM_LENGTH,
  TONEARM_PIVOT,
  TONEARM_REST_YAW,
  WOOFER_CENTER,
} from './dimensions';
import { discWithPlanarUV, extrudeUp, lathe, merge, regroupByNormal, roundedRectPath, roundedRectShape, sharp } from './geometry';
import { KNURL_BAND } from './textures';

export type CalloutId = 'chassis' | 'drive' | 'plate';

export interface ModelPose {
  explode: number;
  lidAngle: number;
  platterTheta: number;
  strobe33: number;
  strobe45: number;
  armYaw: number;
  armLift: number;
  dialFreq: number;
  dialAmp: number;
  wooferZ: number;
  floorShadow: number;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], name: string): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  return m;
}

export class Mono01Model {
  readonly root = new THREE.Group();
  readonly lidLayer = new THREE.Group();
  readonly lidHinge = new THREE.Group();
  readonly platterLayer = new THREE.Group();
  readonly platterSpin = new THREE.Group();
  readonly plateLayer = new THREE.Group();
  readonly chassisLayer = new THREE.Group();
  readonly feetLayer = new THREE.Group();
  readonly wooferLayer = new THREE.Group();
  readonly magnetPart = new THREE.Group();
  readonly spiderPart = new THREE.Group();
  readonly coilPart = new THREE.Group();
  readonly conePart = new THREE.Group();
  readonly armYaw = new THREE.Group();
  readonly armPitch = new THREE.Group();
  readonly dials: THREE.Group[] = [];
  /** 입자 좌표계: 공명판 상면 중심, 반경 PLATE_RADIUS */
  readonly particleAnchor = new THREE.Group();
  /** HUD 토크 화살표를 붙일 플래터 좌표계 */
  readonly platterAnchor = new THREE.Group();
  readonly strobeRows: THREE.Mesh[] = [];
  readonly floorShadow: THREE.Mesh;
  readonly softShadow: THREE.Mesh;
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** 피벗에서 암 레스트까지 거리(로컬 x) */
  private restDistance = 1.6;
  private readonly tmpBox = new THREE.Box3();
  /**
   * 카메라 구도용 AABB 캐시. 분해량과 커버 각도로만 정해지는 기준 자세에서 잰 값이라,
   * 플래터·스트로브·다이얼 회전, 톤암 큐잉, 우퍼 진동이 있어도 바뀌지 않는다.
   */
  private readonly frameAll = new THREE.Box3();
  private readonly frameDeck = new THREE.Box3();
  private frameExplode = Number.NaN;
  private frameLid = Number.NaN;

  constructor(private readonly mats: MaterialLibrary) {
    this.root.name = 'MONO-01';
    this.root.add(this.lidLayer, this.platterLayer, this.plateLayer, this.chassisLayer, this.feetLayer, this.wooferLayer);
    this.buildChassis();
    this.buildFeet();
    this.buildPlatter();
    this.buildTonearm();
    this.buildPlate();
    this.buildLid();
    this.buildWoofer();
    this.floorShadow = this.buildFloorShadow();
    this.softShadow = this.buildSoftShadow();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !this.geometries.includes(m.geometry)) this.geometries.push(m.geometry);
    });
  }

  private buildChassis(): void {
    const shape = roundedRectShape(CHASSIS_W, CHASSIS_D, CHASSIS_CORNER);
    const body = regroupByNormal(extrudeUp(shape, CHASSIS_H, CHASSIS_CHAMFER, 20));
    // 상판 UV를 섀시 폭 기준으로 정규화(브러시 방향 = +x)
    const uv = body.attributes.uv as THREE.BufferAttribute;
    const pos = body.attributes.position as THREE.BufferAttribute;
    const cap = body.groups[0];
    for (let i = cap.start; i < cap.start + cap.count; i++) {
      uv.setXY(i, pos.getX(i) / CHASSIS_W + 0.5, pos.getZ(i) / CHASSIS_W + 0.5);
    }
    const chassis = mesh(body, [this.mats.chassisTop, this.mats.chassisSide, this.mats.arm], 'chassis');
    chassis.position.y = FEET_H;
    this.chassisLayer.add(chassis);

    // 상판 디테일: 플래터 베어링 하우징, 공명판 익사이터 받침, 다이얼 베젤, 힌지 블록
    const parts: THREE.BufferGeometry[] = [];
    const bearing = lathe(sharp([[0.05, 0], [0.24, 0], [0.24, 0.03], [0.2, PLATTER_LIFT - 0.004], [0.05, PLATTER_LIFT - 0.004]]), 64);
    bearing.translate(PLATTER_CENTER.x, CHASSIS_TOP, PLATTER_CENTER.z);
    parts.push(bearing);
    const pedestal = lathe(sharp([[0.01, 0], [0.34, 0], [0.34, 0.012], [0.22, 0.03], [0.16, PLATE_PEDESTAL], [0.01, PLATE_PEDESTAL]]), 64);
    pedestal.translate(PLATE_CENTER.x, CHASSIS_TOP, PLATE_CENTER.z);
    parts.push(pedestal);
    for (const d of DIAL_SPECS) {
      const bezel = lathe(sharp([[d.radius + 0.01, 0.0], [d.radius + 0.065, 0.0], [d.radius + 0.065, 0.006], [d.radius + 0.035, 0.016], [d.radius + 0.01, 0.016]]), 64);
      bezel.translate(d.x, CHASSIS_TOP, d.z);
      parts.push(bezel);
    }
    for (const sx of [-2.25, 2.25]) {
      const leaf = new THREE.BoxGeometry(0.5, 0.36, 0.08, 1, 1, 1);
      leaf.translate(sx, CHASSIS_TOP - 0.1, -CHASSIS_D / 2 - 0.035);
      parts.push(leaf);
      const pin = new THREE.CylinderGeometry(0.045, 0.045, 0.56, 24);
      pin.rotateZ(Math.PI / 2);
      pin.translate(sx, CHASSIS_TOP + 0.06, -CHASSIS_D / 2 - 0.05);
      parts.push(pin);
    }
    this.chassisLayer.add(mesh(merge(parts), this.mats.base, 'chassis-details'));

    // 레이저 각인 데칼
    const decalGeo = new THREE.PlaneGeometry(CHASSIS_W - 0.02, CHASSIS_D - 0.02);
    decalGeo.rotateX(-Math.PI / 2);
    const decal = mesh(decalGeo, this.mats.decal, 'decal');
    decal.position.y = CHASSIS_TOP + 0.0015;
    decal.renderOrder = 1;
    this.chassisLayer.add(decal);

    // 널링 다이얼 2개
    for (const d of DIAL_SPECS) {
      const group = new THREE.Group();
      group.position.set(d.x, CHASSIS_TOP + 0.004, d.z);
      // 측면이 v ∈ [0, KNURL_BAND] 에 오도록 점 배치
      const r = d.radius;
      const h = d.sideHeight;
      const profile: [number, number][] = [
        [0.02, 0],
        [r, 0],
        [r, h * 0.25],
        [r, h * 0.5],
        [r, h * 0.75],
        [r, h],
        [r - 0.014, h + 0.014],
        [r - 0.04, h + 0.016],
        [r * 0.55, h + 0.006],
        [r * 0.3, h + 0.004],
        [0.02, h + 0.004],
      ];
      // 프로파일 점 10개 중 5번째(인덱스 5)가 v = 0.5 → KNURL_BAND와 일치
      void KNURL_BAND;
      const geo = lathe(profile, 72);
      group.add(mesh(geo, this.mats.dial, 'dial'));
      const dot = new THREE.CylinderGeometry(0.022, 0.022, 0.01, 20);
      dot.translate(0, h + 0.012, -(r - 0.07));
      group.add(mesh(dot, this.mats.copper, 'dial-indicator'));
      this.dials.push(group);
      this.chassisLayer.add(group);
    }
  }

  private buildFeet(): void {
    const parts: THREE.BufferGeometry[] = [];
    for (const p of FEET_POSITIONS) {
      // 황동 스파이크 인슐레이터: 디스크 + 원뿔 스파이크 + 바닥 슈
      const spike = lathe(
        sharp([
          [0.001, 0.035],
          [0.05, 0.035],
          [0.16, FEET_H - 0.1],
          [0.26, FEET_H - 0.09],
          [0.27, FEET_H - 0.075],
          [0.27, FEET_H - 0.012],
          [0.25, FEET_H],
          [0.001, FEET_H],
        ]),
        48,
      );
      spike.translate(p.x, 0, p.z);
      parts.push(spike);
      const shoe = lathe(sharp([[0.001, 0], [0.19, 0], [0.19, 0.022], [0.15, 0.034], [0.001, 0.034]]), 48);
      shoe.translate(p.x, 0, p.z);
      parts.push(shoe);
    }
    this.feetLayer.add(mesh(merge(parts), this.mats.brass, 'feet'));
  }

  private buildPlatter(): void {
    this.platterLayer.position.set(PLATTER_CENTER.x, CHASSIS_TOP + PLATTER_LIFT, PLATTER_CENTER.z);
    this.platterLayer.add(this.platterSpin);
    this.platterLayer.add(this.platterAnchor);
    const R = PLATTER_RADIUS;
    const H = PLATTER_HEIGHT;
    const platterGeo = lathe(
      sharp([
        [0.16, -0.04],
        [0.44, -0.04],
        [0.44, 0],
        [1.32, 0],
        [1.48, 0.018],
        [R - 0.006, 0.03],
        [R, 0.045],
        [R, H - 0.016],
        [R - 0.014, H],
        [RECORD_RADIUS - 0.02, H],
        [0.06, H],
      ]),
      128,
    );
    this.platterSpin.add(mesh(platterGeo, this.mats.platter, 'platter'));

    // 바이닐 레코드(평면 UV 상판)
    const record = discWithPlanarUV(RECORD_RADIUS, RECORD_THICKNESS, 128, 0.036);
    record.translate(0, H + 0.004, 0);
    this.platterSpin.add(mesh(record, this.mats.vinyl, 'record'));

    // 황동 스핀들
    const spindle = lathe(sharp([[0.001, 0], [0.036, 0], [0.036, 0.1], [0.03, 0.13], [0.014, 0.148], [0.001, 0.15]]), 32);
    spindle.translate(0, H - 0.02, 0);
    this.platterSpin.add(mesh(spindle, this.mats.brass, 'spindle'));

    // 스트로브 도트 링 2줄(33⅓ / 45 교정). 회전은 스트로브 인지 각도로 따로 구동
    const rows: [number, number][] = [
      [0.078, 90],
      [0.148, 72],
    ];
    for (const [y, count] of rows) {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2;
        const dot = new THREE.CylinderGeometry(0.0145, 0.0145, 0.008, 10);
        dot.rotateX(Math.PI / 2);
        dot.translate(0, y, R + 0.003);
        dot.rotateY(a);
        parts.push(dot);
      }
      const row = mesh(merge(parts), this.mats.strobe, 'strobe-row');
      this.strobeRows.push(row);
      this.platterLayer.add(row);
    }
  }

  private buildTonearm(): void {
    const base = new THREE.Group();
    base.position.set(TONEARM_PIVOT.x, CHASSIS_TOP, TONEARM_PIVOT.z);
    // 톤암은 플래터 층과 함께 분해되므로 플래터 층 좌표로 옮긴다
    base.position.sub(new THREE.Vector3(PLATTER_CENTER.x, CHASSIS_TOP + PLATTER_LIFT, PLATTER_CENTER.z));
    this.platterLayer.add(base);

    const armY = TONEARM_HEIGHT;
    // S자 암 파이프: 끝은 헤드셸 연결부 접선(+22°)과 일치
    const headYaw = (22 * Math.PI) / 180;
    const L = TONEARM_LENGTH;
    const headDir = new THREE.Vector3(Math.cos(headYaw), 0, Math.sin(headYaw));
    const tubeEnd = new THREE.Vector3(L, 0, 0).addScaledVector(headDir, -0.36);
    const curve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-0.52, 0, 0),
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.6, 0, -0.035),
        new THREE.Vector3(1.2, 0, -0.13),
        new THREE.Vector3(1.68, 0, -0.2),
        tubeEnd.clone().addScaledVector(headDir, -0.06),
        tubeEnd,
      ],
      false,
      'centripetal',
    );

    const baseParts: THREE.BufferGeometry[] = [];
    baseParts.push(
      lathe(
        sharp([
          [0.001, 0],
          [0.27, 0],
          [0.27, 0.045],
          [0.24, 0.06],
          [0.15, 0.06],
          [0.13, 0.08],
          [0.13, armY - 0.12],
          [0.1, armY - 0.1],
          [0.001, armY - 0.1],
        ]),
        64,
      ),
    );
    // 암 레스트: 휴지 각도에서 실제 파이프가 지나는 지점 아래에 받침을 둔다
    const restU = 0.66;
    const restLocal = curve.getPointAt(restU);
    const restTan = curve.getTangentAt(restU);
    const yawM = new THREE.Matrix4().makeRotationY(-TONEARM_REST_YAW);
    const restPoint = restLocal.clone().applyMatrix4(yawM);
    const restDir = restTan.clone().transformDirection(yawM);
    const post = lathe(sharp([[0.001, 0], [0.05, 0], [0.05, 0.02], [0.022, 0.03], [0.022, armY - 0.07], [0.001, armY - 0.07]]), 24);
    post.translate(restPoint.x, 0, restPoint.z);
    baseParts.push(post);
    const cradle = new THREE.TorusGeometry(0.042, 0.011, 10, 24, Math.PI);
    cradle.rotateZ(Math.PI);
    cradle.rotateY(Math.atan2(restDir.x, restDir.z));
    cradle.translate(restPoint.x, armY - 0.026, restPoint.z);
    baseParts.push(cradle);
    base.add(mesh(merge(baseParts), this.mats.base, 'tonearm-base'));
    this.restDistance = restLocal.x;

    // 회전부: yaw(수평) → pitch(큐 리프트)
    this.armYaw.position.set(0, armY, 0);
    this.armYaw.rotation.y = -TONEARM_REST_YAW;
    base.add(this.armYaw);
    this.armYaw.add(this.armPitch);

    const metal: THREE.BufferGeometry[] = [];
    const dark: THREE.BufferGeometry[] = [];
    // 짐벌 요크 + 수직 베어링 축
    const yoke = new THREE.CylinderGeometry(0.075, 0.075, 0.2, 32);
    yoke.translate(0, -0.06, 0);
    metal.push(yoke);
    const pivotAxle = new THREE.CylinderGeometry(0.03, 0.03, 0.26, 20);
    pivotAxle.rotateX(Math.PI / 2);
    metal.push(pivotAxle);

    metal.push(new THREE.TubeGeometry(curve, 140, 0.026, 18, false));
    // 카운터웨이트(널링 홈이 있는 Lathe를 암 축(-x)으로 눕힘)
    const cw = lathe(
      sharp([
        [0.03, 0],
        [0.118, 0],
        [0.125, 0.012],
        [0.125, 0.06],
        [0.112, 0.068],
        [0.125, 0.076],
        [0.125, 0.19],
        [0.112, 0.198],
        [0.125, 0.206],
        [0.125, 0.25],
        [0.115, 0.262],
        [0.03, 0.262],
      ]),
      64,
    );
    cw.rotateZ(Math.PI / 2);
    cw.translate(-0.36, 0, 0);
    metal.push(cw);
    // 헤드셸(스타일러스 지점 기준 프레임)
    const head = new THREE.Matrix4().makeRotationY(-headYaw).setPosition(L, 0, 0);
    const shellShape = new THREE.Shape();
    shellShape.moveTo(-0.36, -0.03);
    shellShape.lineTo(-0.06, -0.068);
    shellShape.lineTo(0.06, -0.068);
    shellShape.quadraticCurveTo(0.085, -0.068, 0.085, -0.04);
    shellShape.lineTo(0.085, 0.04);
    shellShape.quadraticCurveTo(0.085, 0.068, 0.06, 0.068);
    shellShape.lineTo(-0.06, 0.068);
    shellShape.lineTo(-0.36, 0.03);
    shellShape.lineTo(-0.36, -0.03);
    const shell = new THREE.ExtrudeGeometry(shellShape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1, curveSegments: 6 });
    shell.rotateX(Math.PI / 2);
    shell.translate(0, -0.026, 0);
    shell.applyMatrix4(head);
    metal.push(shell);
    const collar = new THREE.CylinderGeometry(0.034, 0.034, 0.09, 20);
    collar.rotateZ(Math.PI / 2);
    collar.translate(-0.33, 0, 0);
    collar.applyMatrix4(head);
    metal.push(collar);
    const lift = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([new THREE.Vector3(0.0, -0.03, 0.06), new THREE.Vector3(0.02, -0.02, 0.15), new THREE.Vector3(0.05, 0.03, 0.2)]),
      16,
      0.008,
      8,
      false,
    );
    lift.applyMatrix4(head);
    metal.push(lift);
    // 카트리지 + 캔틸레버
    const cart = new THREE.BoxGeometry(0.17, 0.068, 0.07);
    cart.translate(-0.045, -0.068, 0);
    cart.applyMatrix4(head);
    dark.push(cart);
    const stylusBody = new THREE.BoxGeometry(0.05, 0.02, 0.03);
    stylusBody.translate(0.015, -0.11, 0);
    stylusBody.applyMatrix4(head);
    dark.push(stylusBody);
    const cantilever = new THREE.CylinderGeometry(0.003, 0.004, 0.034, 8);
    cantilever.rotateZ(0.6);
    cantilever.translate(0.002, -0.112, 0);
    cantilever.applyMatrix4(head);
    dark.push(cantilever);

    this.armPitch.add(mesh(merge(metal), this.mats.arm, 'tonearm'));
    this.armPitch.add(mesh(merge(dark), this.mats.graphite, 'cartridge'));
  }

  private buildPlate(): void {
    this.plateLayer.position.set(PLATE_CENTER.x, CHASSIS_TOP + PLATE_PEDESTAL, PLATE_CENTER.z);
    const R = PLATE_RADIUS;
    const disc = new THREE.CylinderGeometry(R, R, PLATE_THICKNESS, 128, 1, false);
    disc.translate(0, PLATE_THICKNESS / 2, 0);
    this.plateLayer.add(mesh(disc, this.mats.plate, 'chladni-plate'));
    const copper: THREE.BufferGeometry[] = [];
    // 진동 링(얇은 구리 립)
    copper.push(
      lathe(
        sharp([
          [R - 0.004, -0.004],
          [R + 0.024, -0.004],
          [R + 0.024, PLATE_THICKNESS + 0.016],
          [R + 0.012, PLATE_THICKNESS + 0.022],
          [R - 0.004, PLATE_THICKNESS + 0.016],
          [R - 0.004, PLATE_THICKNESS + 0.002],
        ]),
        128,
      ),
    );
    // 중앙 구동 익사이터(분해 시 아래에서 보임)
    const exciter = lathe(sharp([[0.001, -0.06], [0.13, -0.06], [0.14, -0.045], [0.14, 0], [0.001, 0]]), 48);
    copper.push(exciter);
    this.plateLayer.add(mesh(merge(copper), this.mats.copper, 'plate-ring'));
    this.particleAnchor.position.y = PLATE_THICKNESS;
    this.plateLayer.add(this.particleAnchor);
  }

  private buildLid(): void {
    const { w, d, h, wall, top, corner } = LID;
    const ring = roundedRectShape(w, d, corner);
    ring.holes.push(roundedRectPath(w - wall * 2, d - wall * 2, corner - wall));
    const walls = extrudeUp(ring, h - top, 0, 20);
    const cap = extrudeUp(roundedRectShape(w, d, corner), top, 0.012, 20);
    cap.translate(0, h - top, 0);
    const geo = merge([walls, cap]);
    geo.translate(0, 0, d / 2);
    const back = mesh(geo, this.mats.acrylicBack, 'lid-back');
    const front = mesh(geo, this.mats.acrylicFront, 'lid-front');
    back.renderOrder = 3;
    front.renderOrder = 4;
    this.lidHinge.position.set(0, CHASSIS_TOP + 0.006, -CHASSIS_D / 2 + (CHASSIS_D - d) / 2);
    this.lidHinge.add(back, front);
    this.lidLayer.add(this.lidHinge);
  }

  private buildWoofer(): void {
    this.wooferLayer.position.set(WOOFER_CENTER.x, FEET_H, WOOFER_CENTER.z);
    this.wooferLayer.add(this.magnetPart, this.spiderPart, this.coilPart, this.conePart);
    // 콘(바닥을 향해 열림): 바깥 림(아래) → 정점(위)
    const coneProfile: [number, number][] = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const r = 1.1 - 0.8 * t;
      const y = 0.03 + 0.2 * Math.pow(t, 0.72);
      coneProfile.push([r, y]);
    }
    const cone = lathe(coneProfile, 96);
    const capProfile: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      capProfile.push([0.001 + Math.sin(a) * 0.3, 0.23 - Math.cos(a) * 0.075]);
    }
    const dustCap = lathe(capProfile, 64);
    this.conePart.add(mesh(merge([cone, dustCap]), this.mats.carbon, 'cone'));
    const surround: [number, number][] = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI;
      surround.push([1.19 + Math.cos(Math.PI - a) * 0.095, 0.03 - Math.sin(a) * 0.075]);
    }
    this.conePart.add(mesh(lathe(surround, 96), this.mats.rubber, 'surround'));

    // 보이스코일(두께 있는 튜브)
    const coil = lathe(
      sharp([
        [0.285, 0.23],
        [0.315, 0.23],
        [0.315, 0.47],
        [0.285, 0.47],
        [0.285, 0.23],
      ]),
      64,
    );
    this.coilPart.add(mesh(coil, this.mats.coil, 'voice-coil'));

    // 스파이더(주름 댐퍼)
    const spider: [number, number][] = [];
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const r = 0.33 + 0.62 * t;
      spider.push([r, 0.36 + Math.sin(t * Math.PI * 9) * 0.018]);
    }
    this.spiderPart.add(mesh(lathe(spider, 72), this.mats.spider, 'spider'));

    // 자기 회로: 니켈 도금 네오디뮴 링 + 강철 상/하판·폴피스
    const magnet = lathe(sharp([[0.42, 0.44], [0.9, 0.44], [0.9, 0.52], [0.42, 0.52], [0.42, 0.44]]), 96);
    this.magnetPart.add(mesh(magnet, this.mats.nickel, 'magnet-ring'));
    const steel = merge([
      lathe(sharp([[0.33, 0.4], [0.95, 0.4], [0.95, 0.44], [0.33, 0.44], [0.33, 0.4]]), 96),
      lathe(sharp([[0.001, 0.52], [0.95, 0.52], [0.95, 0.555], [0.001, 0.555]]), 96),
      lathe(sharp([[0.001, 0.3], [0.27, 0.3], [0.27, 0.52], [0.001, 0.52]]), 48),
    ]);
    this.magnetPart.add(mesh(steel, this.mats.steel, 'magnet-plates'));
  }

  private buildFloorShadow(): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(CHASSIS_W * FLOOR_SHADOW_SCALE.x, CHASSIS_D * FLOOR_SHADOW_SCALE.z);
    geo.rotateX(-Math.PI / 2);
    const m = mesh(geo, this.mats.floorShadow, 'floor-shadow');
    m.position.y = 0.002;
    m.renderOrder = -1;
    this.root.add(m);
    return m;
  }

  private buildSoftShadow(): THREE.Mesh {
    const q1 = new THREE.PlaneGeometry((PLATTER_RADIUS + 0.32) * 2, (PLATTER_RADIUS + 0.32) * 2);
    q1.rotateX(-Math.PI / 2);
    q1.translate(PLATTER_CENTER.x, 0, PLATTER_CENTER.z);
    const q2 = new THREE.PlaneGeometry((PLATE_RADIUS + 0.26) * 2, (PLATE_RADIUS + 0.26) * 2);
    q2.rotateX(-Math.PI / 2);
    q2.translate(PLATE_CENTER.x, 0, PLATE_CENTER.z);
    const m = mesh(merge([q1, q2]), this.mats.softShadow, 'contact-ao');
    m.position.y = CHASSIS_TOP + 0.001;
    m.renderOrder = 0;
    this.chassisLayer.add(m);
    return m;
  }

  /**
   * 포즈 적용. (1) 분해량·커버 각도로 정해지는 정적 배치를 먼저 놓고, 둘 중 하나라도 바뀌었을 때만
   * 움직이는 부품을 기준 자세에 둔 채 구도용 AABB를 다시 잰다. (2) 그다음 플래터·스트로브 회전,
   * 톤암, 다이얼, 우퍼 콘 변위를 얹는다. 회전하는 원판의 로컬 AABB를 돌려 잰 월드 AABB는 각도에 따라
   * 최대 √2배까지 부풀었다 줄어들기 때문에, 이렇게 분리하지 않으면 카메라가 매 프레임 다시 맞춰지며
   * 정지 화면에서도 본체 전체가 흔들려 보인다.
   */
  update(p: ModelPose): void {
    const e = Math.max(0, Math.min(1, p.explode));
    const lift = smooth(0, 1, e) * EXPLODE.lift;
    this.root.position.y = lift;
    this.lidLayer.position.y = smooth(0.0, 0.7, e) * EXPLODE.lid;
    this.platterLayer.position.y = CHASSIS_TOP + PLATTER_LIFT + smooth(0.05, 0.75, e) * EXPLODE.platter;
    this.plateLayer.position.y = CHASSIS_TOP + PLATE_PEDESTAL + smooth(0.1, 0.8, e) * EXPLODE.plate;
    this.feetLayer.position.y = smooth(0.15, 0.85, e) * EXPLODE.feet;
    const we = (a: number) => smooth(0.18 + a, 0.86 + a * 0.4, e);
    this.magnetPart.position.y = we(0) * EXPLODE.magnet;
    this.spiderPart.position.y = we(0.03) * EXPLODE.spider;
    const coilY = we(0.06) * EXPLODE.coil;
    const coneY = we(0.09) * EXPLODE.cone;
    this.wooferLayer.visible = e > 0.004;
    this.lidHinge.rotation.x = -p.lidAngle;
    const restDrop = 0.034 / this.restDistance;

    if (e !== this.frameExplode || p.lidAngle !== this.frameLid) {
      this.coilPart.position.y = coilY;
      this.conePart.position.y = coneY;
      this.platterSpin.rotation.y = 0;
      this.strobeRows[0].rotation.y = 0;
      this.strobeRows[1].rotation.y = 0;
      this.armYaw.rotation.y = -TONEARM_REST_YAW;
      this.armPitch.rotation.z = -restDrop;
      this.dials[0].rotation.y = 0;
      this.dials[1].rotation.y = 0;
      this.measureBounds('all', this.frameAll);
      this.measureBounds('deck', this.frameDeck);
      this.frameExplode = e;
      this.frameLid = p.lidAngle;
    }

    this.coilPart.position.y = coilY + p.wooferZ;
    this.conePart.position.y = coneY + p.wooferZ;
    this.platterSpin.rotation.y = -p.platterTheta;
    this.strobeRows[0].rotation.y = -p.strobe33;
    this.strobeRows[1].rotation.y = -p.strobe45;
    this.armYaw.rotation.y = -p.armYaw;
    // 휴지 위치에서는 받침에 얹히도록 살짝 내려가고, 큐 리프트 중에는 들린다
    const restBlend = 1 - smooth(0, 0.07, Math.abs(p.armYaw - TONEARM_REST_YAW));
    this.armPitch.rotation.z = p.armLift * (0.03 - restBlend * (0.03 + restDrop));
    this.dials[0].rotation.y = -p.dialFreq;
    this.dials[1].rotation.y = -p.dialAmp;

    const floor = this.mats.floorShadow;
    floor.opacity = p.floorShadow * (1 - smooth(0, 0.35, e));
    this.floorShadow.visible = floor.opacity > 0.01;
    this.mats.softShadow.opacity = 0.6 * (1 - smooth(0, 0.25, e));
    this.softShadow.visible = this.mats.softShadow.opacity > 0.01;
  }

  /** 카메라 구도용 월드 AABB(전체 또는 덱 부분). 마지막 update()의 분해량·커버 각도 기준 자세에서 잰 값이다. */
  framingBounds(kind: 'all' | 'deck', target: THREE.Box3): THREE.Box3 {
    return target.copy(kind === 'all' ? this.frameAll : this.frameDeck);
  }

  /** 지금 걸린 자세의 월드 AABB(전체 또는 덱 부분) */
  private measureBounds(kind: 'all' | 'deck', target: THREE.Box3): THREE.Box3 {
    this.root.updateMatrixWorld(true);
    target.makeEmpty();
    if (kind === 'all') {
      for (const layer of [this.lidLayer, this.platterLayer, this.plateLayer, this.chassisLayer, this.feetLayer]) {
        this.tmpBox.setFromObject(layer, false);
        target.union(this.tmpBox);
      }
      if (this.wooferLayer.visible) {
        this.tmpBox.setFromObject(this.wooferLayer, false);
        target.union(this.tmpBox);
      }
      return target;
    }
    // 덱: 플래터 + 공명판 + 톤암 영역
    this.tmpBox.setFromObject(this.platterLayer, false);
    target.union(this.tmpBox);
    this.tmpBox.setFromObject(this.plateLayer, false);
    target.union(this.tmpBox);
    return target;
  }

  /** 월드 좌표의 플래터 상면 중심/높이 */
  platterHit(): { cx: number; cz: number; y: number; r: number } {
    const y = this.root.position.y + this.platterLayer.position.y + PLATTER_HEIGHT + 0.03;
    return { cx: PLATTER_CENTER.x, cz: PLATTER_CENTER.z, y, r: PLATTER_RADIUS };
  }

  plateHit(): { cx: number; cz: number; y: number; r: number } {
    const y = this.root.position.y + this.plateLayer.position.y + PLATE_THICKNESS;
    return { cx: PLATE_CENTER.x, cz: PLATE_CENTER.z, y, r: PLATE_RADIUS };
  }

  /** S2 콜아웃 지시선이 가리키는 부품 위치(월드 좌표) */
  calloutAnchor(id: CalloutId, target: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    if (id === 'chassis') {
      // 섀시 정면 왼쪽 끝. 라벨 순서(01 드라이브 · 02 섀시 · 03 공명판)를 앵커의 화면 각도 순서와 맞춰
      // 03(공명판) 지시선이 항상 이 앵커 아래로 지나가므로 화면 비율과 관계없이 지시선끼리 교차하지 않는다.
      target.set(-CHASSIS_W / 2 + 0.75, FEET_H + CHASSIS_H * 0.55, CHASSIS_D / 2);
      return this.chassisLayer.localToWorld(target);
    }
    if (id === 'drive') {
      target.set(0, -0.04, 0.44);
      return this.platterLayer.localToWorld(target);
    }
    target.set(PLATE_RADIUS * 0.58, PLATE_THICKNESS, PLATE_RADIUS * 0.46);
    return this.plateLayer.localToWorld(target);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
  }
}
