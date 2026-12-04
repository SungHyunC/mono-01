import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** 둥근 모서리 사각형 셰이프(XY 평면, 중심 원점) */
export function roundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x0 = -w / 2;
  const x1 = w / 2;
  const y0 = -d / 2;
  const y1 = d / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r);
  s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1);
  s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

export function roundedRectPath(w: number, d: number, r: number): THREE.Path {
  const p = new THREE.Path();
  const x0 = -w / 2;
  const x1 = w / 2;
  const y0 = -d / 2;
  const y1 = d / 2;
  // 구멍은 반대 방향으로 감는다
  p.moveTo(x0 + r, y0);
  p.absarc(x0 + r, y0 + r, r, Math.PI * 1.5, Math.PI, true);
  p.lineTo(x0, y1 - r);
  p.absarc(x0 + r, y1 - r, r, Math.PI, Math.PI / 2, true);
  p.lineTo(x1 - r, y1);
  p.absarc(x1 - r, y1 - r, r, Math.PI / 2, 0, true);
  p.lineTo(x1, y0 + r);
  p.absarc(x1 - r, y0 + r, r, 0, -Math.PI / 2, true);
  p.lineTo(x0 + r, y0);
  return p;
}

/** XY 셰이프를 +Y로 돌출(바닥 y = 0) */
export function extrudeUp(shape: THREE.Shape, height: number, chamfer: number, curveSegments = 18): THREE.BufferGeometry {
  const depth = Math.max(0.0001, height - chamfer * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: chamfer > 0,
    bevelThickness: chamfer,
    bevelSize: chamfer,
    bevelOffset: -chamfer,
    bevelSegments: 1,
    curveSegments,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, chamfer, 0);
  return geo;
}

/** 프로파일 점 배열(r, y) → LatheGeometry. 같은 점을 두 번 넣으면 그 모서리는 날카롭게 남는다. */
export function lathe(points: [number, number][], segments = 64): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)),
    segments,
  );
}

/** 모서리를 날카롭게 하기 위해 각 꺾임점을 복제한다. */
export function sharp(points: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  points.forEach((p, i) => {
    out.push(p);
    if (i > 0 && i < points.length - 1) out.push([p[0], p[1]]);
  });
  return out;
}

/** 서로 다른 속성 구성을 맞춰 병합(position/normal/uv만 남김) */
export function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geos.map((g) => {
    let geo = g.index ? g.toNonIndexed() : g.clone();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.attributes.uv) {
      const count = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geo.clearGroups();
    geo = geo as THREE.BufferGeometry;
    return geo;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) throw new Error('geometry merge failed');
  return merged;
}

/**
 * ExtrudeGeometry의 삼각형을 면 법선으로 분류해 3개 그룹으로 재배치한다.
 * 0 = 상/하판(cap), 1 = 측벽, 2 = 챔퍼(경사면).
 */
export function regroupByNormal(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const pos = src.attributes.position as THREE.BufferAttribute;
  const nor = src.attributes.normal as THREE.BufferAttribute;
  const uv = src.attributes.uv as THREE.BufferAttribute;
  const triCount = pos.count / 3;
  const buckets: number[][] = [[], [], []];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    a.fromBufferAttribute(pos, t * 3);
    b.fromBufferAttribute(pos, t * 3 + 1);
    c.fromBufferAttribute(pos, t * 3 + 2);
    n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    const ny = Math.abs(n.y);
    const bucket = ny > 0.98 ? 0 : ny < 0.2 ? 1 : 2;
    buckets[bucket].push(t);
  }
  const outPos = new Float32Array(pos.count * 3);
  const outNor = new Float32Array(pos.count * 3);
  const outUv = new Float32Array(pos.count * 2);
  const out = new THREE.BufferGeometry();
  let cursor = 0;
  buckets.forEach((tris, gi) => {
    const start = cursor;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const s = t * 3 + k;
        outPos[cursor * 3] = pos.getX(s);
        outPos[cursor * 3 + 1] = pos.getY(s);
        outPos[cursor * 3 + 2] = pos.getZ(s);
        outNor[cursor * 3] = nor.getX(s);
        outNor[cursor * 3 + 1] = nor.getY(s);
        outNor[cursor * 3 + 2] = nor.getZ(s);
        outUv[cursor * 2] = uv.getX(s);
        outUv[cursor * 2 + 1] = uv.getY(s);
        cursor++;
      }
    }
    out.addGroup(start, cursor - start, gi);
  });
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(outNor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  if (src !== geo) src.dispose();
  return out;
}

/** 평면 원판 상면(planar UV, 반경 R 원판이 [0,1]² 에 내접) + 옆면 띠 */
export function discWithPlanarUV(radius: number, thickness: number, segments: number, innerRadius = 0): THREE.BufferGeometry {
  const top = new THREE.RingGeometry(Math.max(innerRadius, 0.0005), radius, segments, 6);
  top.rotateX(-Math.PI / 2);
  top.translate(0, thickness, 0);
  const uv = top.attributes.uv as THREE.BufferAttribute;
  const p = top.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    // flipY = true 인 캔버스 텍스처와 맞추기 위해 v는 -z 방향이 위
    uv.setXY(i, p.getX(i) / (2 * radius) + 0.5, 0.5 - p.getZ(i) / (2 * radius));
  }
  const side = new THREE.CylinderGeometry(radius, radius, thickness, segments, 1, true);
  side.translate(0, thickness / 2, 0);
  const suv = side.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < suv.count; i++) suv.setXY(i, 0.5 + 0.49, 0.5);
  return merge([top, side]);
}
