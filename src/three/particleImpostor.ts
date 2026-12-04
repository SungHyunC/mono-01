import * as THREE from 'three';
import type { ChladniField } from '../physics/chladni';
import { PLATE_RADIUS } from './dimensions';

/**
 * GLSL 둥근 타원 임포스터.
 * 카메라 정렬 InstancedBufferGeometry 쿼드 1장(정점 4개)을 입자마다 인스턴싱하고,
 * 프래그먼트에서 타원 SDF를 fwidth(d)로 안티앨리어싱한다:
 *   d = length(p) − 1,  aa = fwidth(d),  coverage = 1 − smoothstep(−aa, aa, d)
 * 구면 노멀로 사광(斜光)을 계산해 구리·아이보리 가루처럼 보이게 한다. 무발광, 가산 블렌딩 없음.
 */

const vertexShader = /* glsl */ `
attribute vec4 iOffset;
uniform float uSize;
uniform float uViewportH;
uniform float uMinPx;
varying vec2 vP;
varying float vSeed;
varying float vAng;

void main() {
	vec4 mv = modelViewMatrix * vec4( iOffset.xyz, 1.0 );
	float seed = iOffset.w;
	float aspect = 1.0 + 0.62 * fract( seed * 13.731 );
	float ang = 6.2831853 * fract( seed * 7.137 );
	float size = uSize * ( 0.7 + 0.6 * fract( seed * 3.917 ) );
	float pxPerUnit = projectionMatrix[ 1 ][ 1 ] * 0.5 * uViewportH / max( 1e-3, -mv.z );
	size = max( size, uMinPx / pxPerUnit );
	// 타원 + AA 여유(1.35배)를 모두 담는 쿼드
	vec2 c = position.xy * 1.35;
	vec2 e = c * vec2( aspect, 1.0 );
	float cs = cos( ang );
	float sn = sin( ang );
	mv.xy += vec2( e.x * cs - e.y * sn, e.x * sn + e.y * cs ) * size;
	vP = c;
	vSeed = seed;
	vAng = ang;
	gl_Position = projectionMatrix * mv;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uIvory;
uniform vec3 uCopper;
uniform vec3 uLightDir;
uniform float uOpacity;
uniform float uCopperShare;
varying vec2 vP;
varying float vSeed;
varying float vAng;

void main() {
	float r = length( vP );
	float d = r - 1.0;
	float aa = fwidth( d );
	float coverage = 1.0 - smoothstep( -aa, aa, d );
	if ( coverage < 0.002 ) discard;
	vec2 q = vP / max( r, 1.0 );
	float z = sqrt( max( 0.0, 1.0 - dot( q, q ) ) );
	float cs = cos( vAng );
	float sn = sin( vAng );
	vec3 n = normalize( vec3( q.x * cs - q.y * sn, q.x * sn + q.y * cs, z ) );
	float diff = max( dot( n, uLightDir ), 0.0 );
	vec3 h = normalize( uLightDir + vec3( 0.0, 0.0, 1.0 ) );
	float spec = pow( max( dot( n, h ), 0.0 ), 26.0 );
	float isCopper = step( 1.0 - uCopperShare, fract( vSeed * 91.7 ) );
	vec3 base = mix( uIvory, uCopper, isCopper );
	vec3 col = base * ( 0.2 + 0.92 * diff ) + spec * mix( vec3( 0.42 ), base, isCopper ) * 0.9;
	gl_FragColor = vec4( col, coverage * uOpacity );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

export class ParticleImpostor {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly offsets: THREE.InstancedBufferAttribute;

  constructor(capacity: number, particleRadius: number) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.offsets = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.offsets.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iOffset', this.offsets);
    geo.instanceCount = capacity;
    this.geometry = geo;
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      uniforms: {
        uSize: { value: particleRadius * PLATE_RADIUS * 1.08 },
        uViewportH: { value: 900 },
        uMinPx: { value: 1.3 },
        uIvory: { value: new THREE.Color('#efe7d5').convertSRGBToLinear() },
        uCopper: { value: new THREE.Color('#d0844d').convertSRGBToLinear() },
        uLightDir: { value: new THREE.Vector3(-0.42, 0.62, 0.66).normalize() },
        uOpacity: { value: 1 },
        uCopperShare: { value: 0.3 },
      },
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'chladni-particles';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  setViewport(drawingBufferHeight: number, pixelRatio: number): void {
    this.material.uniforms.uViewportH.value = drawingBufferHeight;
    this.material.uniforms.uMinPx.value = 0.95 * Math.max(1, pixelRatio);
  }

  update(field: ChladniField, time: number, hop: number): void {
    const R = PLATE_RADIUS;
    const arr = this.offsets.array as Float32Array;
    const n = field.count;
    const base = field.radius * R * 0.9;
    const { px, py, wAbs, seed } = field;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const s = seed[i];
      arr[o] = px[i] * R;
      arr[o + 2] = py[i] * R;
      let y = base;
      if (hop > 0) y += hop * wAbs[i] * Math.abs(Math.sin(s * 40 + time * (13 + s * 9)));
      arr[o + 1] = y;
      arr[o + 3] = s;
    }
    this.offsets.clearUpdateRanges();
    this.offsets.addUpdateRange(0, n * 4);
    this.offsets.needsUpdate = true;
    this.geometry.instanceCount = n;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
