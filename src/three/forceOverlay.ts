import * as THREE from 'three';
import type { ChladniField } from '../physics/chladni';
import { PLATE_RADIUS, PLATTER_RADIUS, PLATTER_HEIGHT } from './dimensions';

/**
 * [물리 보기] HUD의 3D 오버레이: 입자 힘 벡터(일부 표본), 접촉 쌍 표시는 생략하고 개수만 HUD에,
 * 플래터 토크는 원주 호(arc) 길이로 그린다. 기본 꺼짐, 켜졌을 때만 2 드로우콜.
 */
export class ForceOverlay {
  readonly vectors: THREE.LineSegments;
  readonly torque: THREE.LineSegments;
  private readonly vecPos: Float32Array;
  private readonly arcPos: Float32Array;
  private readonly stride = 6;
  private readonly arcSegments = 64;

  constructor(capacity: number) {
    const samples = Math.ceil(capacity / this.stride);
    this.vecPos = new Float32Array(samples * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.vecPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.vectors = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ color: new THREE.Color('#e2894c'), transparent: true, opacity: 0.85, depthTest: false, toneMapped: false }),
    );
    this.vectors.frustumCulled = false;
    this.vectors.renderOrder = 10;
    this.vectors.visible = false;

    this.arcPos = new Float32Array(this.arcSegments * 2 * 3 + 4 * 3);
    const ga = new THREE.BufferGeometry();
    ga.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.torque = new THREE.LineSegments(
      ga,
      new THREE.LineBasicMaterial({ color: new THREE.Color('#f4f1ea'), transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    );
    this.torque.frustumCulled = false;
    this.torque.renderOrder = 10;
    this.torque.visible = false;
  }

  setVisible(v: boolean): void {
    this.vectors.visible = v;
    this.torque.visible = v;
  }

  update(field: ChladniField, torqueNm: number): void {
    if (!this.vectors.visible) return;
    const R = PLATE_RADIUS;
    let k = 0;
    const scale = 0.06;
    for (let i = 0; i < field.count; i += this.stride) {
      const x = field.px[i] * R;
      const z = field.py[i] * R;
      const fx = field.fx[i];
      const fz = field.fy[i];
      const mag = Math.hypot(fx, fz);
      const s = mag > 0 ? Math.min(0.16, mag * scale) / mag : 0;
      this.vecPos[k++] = x;
      this.vecPos[k++] = 0.012;
      this.vecPos[k++] = z;
      this.vecPos[k++] = x + fx * s;
      this.vecPos[k++] = 0.012;
      this.vecPos[k++] = z + fz * s;
    }
    const vg = this.vectors.geometry;
    vg.setDrawRange(0, k / 3);
    (vg.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 토크 호: 길이 ∝ |τ|, 방향 = 부호
    const r = PLATTER_RADIUS + 0.12;
    const y = PLATTER_HEIGHT + 0.03;
    const span = Math.max(-Math.PI * 1.6, Math.min(Math.PI * 1.6, torqueNm * 9));
    let j = 0;
    const start = -Math.PI / 2;
    for (let s = 0; s < this.arcSegments; s++) {
      const a0 = start + (span * s) / this.arcSegments;
      const a1 = start + (span * (s + 1)) / this.arcSegments;
      this.arcPos[j++] = Math.cos(a0) * r;
      this.arcPos[j++] = y;
      this.arcPos[j++] = Math.sin(a0) * r;
      this.arcPos[j++] = Math.cos(a1) * r;
      this.arcPos[j++] = y;
      this.arcPos[j++] = Math.sin(a1) * r;
    }
    // 화살촉
    const end = start + span;
    const dir = Math.sign(span) || 1;
    const tipX = Math.cos(end) * r;
    const tipZ = Math.sin(end) * r;
    const back = end - dir * 0.08;
    for (const off of [-0.07, 0.07]) {
      this.arcPos[j++] = tipX;
      this.arcPos[j++] = y;
      this.arcPos[j++] = tipZ;
      this.arcPos[j++] = Math.cos(back) * (r + off);
      this.arcPos[j++] = y;
      this.arcPos[j++] = Math.sin(back) * (r + off);
    }
    const ag = this.torque.geometry;
    ag.setDrawRange(0, Math.abs(span) > 0.01 ? j / 3 : 0);
    (ag.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.vectors.geometry.dispose();
    (this.vectors.material as THREE.Material).dispose();
    this.torque.geometry.dispose();
    (this.torque.material as THREE.Material).dispose();
  }
}
