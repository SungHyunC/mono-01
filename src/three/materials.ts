import * as THREE from 'three';
import type { ProceduralTextures } from './textures';

export type FinishId = 'silver' | 'obsidian' | 'titanium';

export interface FinishSpec {
  id: FinishId;
  name: string;
  note: string;
  color: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  anisotropy: number;
  marking: string;
  /** 2D 폴백·스펙 카드용 평면 색 */
  flat: [string, string];
}

export const FINISHES: Record<FinishId, FinishSpec> = {
  silver: {
    id: 'silver',
    name: 'Anodized Silver',
    note: '비드 블라스트 후 투명 아노다이징',
    color: '#c9ccd0',
    roughness: 0.4,
    metalness: 1,
    clearcoat: 0,
    anisotropy: 0.6,
    marking: '#34373b',
    flat: ['#d9dbde', '#9fa3a8'],
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian Black',
    note: '깊은 흑색 하드 아노다이징과 새틴 클리어코트',
    color: '#1d1e22',
    roughness: 0.36,
    metalness: 0.78,
    clearcoat: 0.6,
    anisotropy: 0.4,
    marking: '#a7aaaf',
    flat: ['#3a3c42', '#16171a'],
  },
  titanium: {
    id: 'titanium',
    name: 'Warm Titanium',
    note: 'PVD 티타늄 코팅, 따뜻한 회갈색',
    color: '#b8a690',
    roughness: 0.42,
    metalness: 1,
    clearcoat: 0,
    anisotropy: 0.5,
    marking: '#3b342c',
    flat: ['#cdbca6', '#8d7c68'],
  },
};

/** 두 PMREM(스튜디오/갤러리)을 셰이더에서 섞기 위한 공유 유니폼 */
export const envMixUniforms = {
  envMap2: { value: null as THREE.Texture | null },
  uEnvMix: { value: 0 },
};

const ENV_MIX_PARS = /* glsl */ `
#ifdef USE_ENVMAP
	uniform samplerCube envMap2;
	uniform float uEnvMix;
	vec4 envMixLod( vec3 dir, float lod ) {
		vec4 a = textureLod( envMap, dir, lod );
		vec4 b = textureLod( envMap2, dir, lod );
		return mix( a, b, uEnvMix );
	}
#endif
`;

function envMixChunk(): string {
  const src = THREE.ShaderChunk.envmap_physical_pars_fragment;
  return ENV_MIX_PARS + src.replace(/textureLod\(\s*envMap\s*,/g, 'envMixLod(');
}

export interface FresnelOptions {
  rimColor: THREE.Color;
  rimStrength: number;
  power: number;
  alphaBoost: number;
}

/**
 * 표준/물리 재질에 env-mix(스튜디오↔갤러리 환경광 크로스페이드)를 패치하고,
 * 선택적으로 단일 패스 프레넬 엣지(아크릴)를 더한다. transmission은 쓰지 않는다.
 */
export function patchMaterial(material: THREE.MeshStandardMaterial, fresnel?: FresnelOptions): void {
  const fres = fresnel
    ? {
        uRimColor: { value: fresnel.rimColor },
        uRimStrength: { value: fresnel.rimStrength },
        uFresPower: { value: fresnel.power },
        uFresAlpha: { value: fresnel.alphaBoost },
      }
    : null;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.envMap2 = envMixUniforms.envMap2;
    shader.uniforms.uEnvMix = envMixUniforms.uEnvMix;
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', envMixChunk());
    if (fres) {
      Object.assign(shader.uniforms, fres);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          /* glsl */ `uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uFresPower;
uniform float uFresAlpha;
void main() {`,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `{
	float nv = saturate( abs( dot( geometryNormal, geometryViewDir ) ) );
	float fres = pow( 1.0 - nv, uFresPower );
	outgoingLight += uRimColor * fres * uRimStrength;
	diffuseColor.a = clamp( diffuseColor.a + fres * uFresAlpha, 0.0, 1.0 );
}
#include <opaque_fragment>`,
        );
    }
  };
  material.customProgramCacheKey = () => (fres ? 'mono-envmix-fresnel' : 'mono-envmix');
}

export interface MaterialLibrary {
  chassisTop: THREE.MeshPhysicalMaterial;
  chassisSide: THREE.MeshPhysicalMaterial;
  platter: THREE.MeshPhysicalMaterial;
  arm: THREE.MeshPhysicalMaterial;
  dial: THREE.MeshStandardMaterial;
  base: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  vinyl: THREE.MeshPhysicalMaterial;
  graphite: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  strobe: THREE.MeshStandardMaterial;
  acrylicBack: THREE.MeshPhysicalMaterial;
  acrylicFront: THREE.MeshPhysicalMaterial;
  carbon: THREE.MeshPhysicalMaterial;
  rubber: THREE.MeshStandardMaterial;
  nickel: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  spider: THREE.MeshStandardMaterial;
  coil: THREE.MeshStandardMaterial;
  decal: THREE.MeshStandardMaterial;
  floorShadow: THREE.MeshBasicMaterial;
  softShadow: THREE.MeshBasicMaterial;
  finishTargets: (THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial)[];
  all(): THREE.Material[];
}

export function createMaterials(tex: ProceduralTextures): MaterialLibrary {
  const brushedTop = tex.brushedNormal.clone();
  brushedTop.repeat.set(1.6, 1.6);
  brushedTop.needsUpdate = true;
  const brushedTopRough = tex.brushedRough.clone();
  brushedTopRough.repeat.set(1.6, 1.6);
  brushedTopRough.needsUpdate = true;

  const chassisTop = new THREE.MeshPhysicalMaterial({
    normalMap: brushedTop,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: brushedTopRough,
    anisotropy: 0.6,
    anisotropyRotation: 0,
    envMapIntensity: 1,
  });
  const chassisSide = new THREE.MeshPhysicalMaterial({
    normalMap: tex.beadNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: tex.beadRough,
    envMapIntensity: 1,
  });
  const platter = new THREE.MeshPhysicalMaterial({
    normalMap: tex.brushedNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughnessMap: tex.brushedRough,
    anisotropy: 0.75,
    envMapIntensity: 1,
  });
  const arm = new THREE.MeshPhysicalMaterial({ envMapIntensity: 1.1 });
  const dial = new THREE.MeshStandardMaterial({
    normalMap: tex.knurlNormal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    envMapIntensity: 1.1,
  });
  const base = new THREE.MeshStandardMaterial({ envMapIntensity: 1 });
  const brass = new THREE.MeshStandardMaterial({ color: '#c39a5c', metalness: 1, roughness: 0.27, envMapIntensity: 1.15 });
  const copper = new THREE.MeshStandardMaterial({ color: '#d98250', metalness: 1, roughness: 0.3, envMapIntensity: 1.1 });
  const vinyl = new THREE.MeshPhysicalMaterial({
    map: tex.recordColor,
    normalMap: tex.recordNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: tex.recordRough,
    roughness: 1,
    metalness: 0,
    anisotropy: 0.85,
    anisotropyMap: tex.recordAniso,
    clearcoat: 0.25,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.2,
  });
  const graphite = new THREE.MeshStandardMaterial({ color: '#1b1c1f', metalness: 0.35, roughness: 0.48 });
  const plate = new THREE.MeshStandardMaterial({
    color: '#16171a',
    metalness: 0.55,
    roughness: 0.62,
    normalMap: tex.beadNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    envMapIntensity: 0.9,
  });
  const strobe = new THREE.MeshStandardMaterial({ color: '#efe8da', metalness: 0.2, roughness: 0.32 });

  const acrylicCommon = {
    color: new THREE.Color('#14161a'),
    metalness: 0,
    roughness: 0.04,
    transmission: 0,
    transparent: true,
    opacity: 0.26,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    ior: 1.49,
    specularIntensity: 1,
    envMapIntensity: 1.5,
    depthWrite: false,
  } as const;
  const acrylicBack = new THREE.MeshPhysicalMaterial({ ...acrylicCommon, side: THREE.BackSide });
  const acrylicFront = new THREE.MeshPhysicalMaterial({ ...acrylicCommon, side: THREE.FrontSide });

  const carbon = new THREE.MeshPhysicalMaterial({
    map: tex.carbonColor,
    normalMap: tex.carbonNormal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: tex.carbonRough,
    roughness: 1,
    metalness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    side: THREE.DoubleSide,
    envMapIntensity: 1.1,
  });
  const rubber = new THREE.MeshStandardMaterial({ color: '#141416', metalness: 0, roughness: 0.82, side: THREE.DoubleSide });
  const nickel = new THREE.MeshStandardMaterial({ color: '#c9cbcf', metalness: 1, roughness: 0.2, envMapIntensity: 1.1 });
  const steel = new THREE.MeshStandardMaterial({ color: '#3d4046', metalness: 1, roughness: 0.42 });
  const spider = new THREE.MeshStandardMaterial({
    color: '#cdb98e',
    metalness: 0,
    roughness: 0.9,
    normalMap: tex.carbonNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    side: THREE.DoubleSide,
  });
  const coil = new THREE.MeshStandardMaterial({
    map: tex.coilColor,
    normalMap: tex.coilNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    metalness: 1,
    roughness: 0.3,
    envMapIntensity: 1.2,
  });
  const decal = new THREE.MeshStandardMaterial({
    color: '#34373b',
    alphaMap: tex.decal,
    transparent: true,
    metalness: 0.4,
    roughness: 0.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const floorShadow = new THREE.MeshBasicMaterial({ map: tex.floorShadow, transparent: true, depthWrite: false, toneMapped: false });
  const softShadow = new THREE.MeshBasicMaterial({
    map: tex.softDisc,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    opacity: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const lit: THREE.MeshStandardMaterial[] = [
    chassisTop,
    chassisSide,
    platter,
    arm,
    dial,
    base,
    brass,
    copper,
    vinyl,
    graphite,
    plate,
    strobe,
    carbon,
    rubber,
    nickel,
    steel,
    spider,
    coil,
    decal,
  ];
  for (const m of lit) patchMaterial(m);
  // 스모크 아크릴 윤곽: 비스듬한 면(히어로의 왼쪽 벽, 분해 샷의 윗면)이 어두운 배경에서도 읽히도록
  // 프레넬 지수를 낮추고 림을 키운다. 단일 패스·transmission 0 유지.
  const rim = { rimColor: new THREE.Color(0.58, 0.63, 0.72), rimStrength: 0.38, power: 3.1, alphaBoost: 0.6 };
  patchMaterial(acrylicBack, rim);
  patchMaterial(acrylicFront, rim);

  return {
    chassisTop,
    chassisSide,
    platter,
    arm,
    dial,
    base,
    brass,
    copper,
    vinyl,
    graphite,
    plate,
    strobe,
    acrylicBack,
    acrylicFront,
    carbon,
    rubber,
    nickel,
    steel,
    spider,
    coil,
    decal,
    floorShadow,
    softShadow,
    finishTargets: [chassisTop, chassisSide, platter, arm, dial, base],
    all() {
      return [...lit, acrylicBack, acrylicFront, floorShadow, softShadow];
    },
  };
}

/** 마감 전환: 색·거칠기·금속성·클리어코트·이방성을 짧게 보간한다. */
export class FinishBlender {
  private from = { color: new THREE.Color(), roughness: 0, metalness: 0, clearcoat: 0, anisotropy: 0, marking: new THREE.Color() };
  private to = { color: new THREE.Color(), roughness: 0, metalness: 0, clearcoat: 0, anisotropy: 0, marking: new THREE.Color() };
  private t = 1;
  current: FinishId;

  constructor(private readonly lib: MaterialLibrary, initial: FinishId) {
    this.current = initial;
    this.load(this.to, FINISHES[initial]);
    this.apply(1);
  }

  private load(dst: FinishBlender['to'], spec: FinishSpec): void {
    dst.color.set(spec.color);
    dst.roughness = spec.roughness;
    dst.metalness = spec.metalness;
    dst.clearcoat = spec.clearcoat;
    dst.anisotropy = spec.anisotropy;
    dst.marking.set(spec.marking);
  }

  set(id: FinishId, instant: boolean): void {
    if (id === this.current && this.t >= 1) return;
    // 현재 보간 상태를 출발점으로
    this.from.color.copy(this.lib.chassisTop.color);
    this.from.roughness = this.lib.chassisTop.roughness;
    this.from.metalness = this.lib.chassisTop.metalness;
    this.from.clearcoat = this.lib.chassisTop.clearcoat;
    this.from.anisotropy = this.lib.chassisTop.anisotropy;
    this.from.marking.copy(this.lib.decal.color);
    this.load(this.to, FINISHES[id]);
    this.current = id;
    this.t = instant ? 1 : 0;
    if (instant) this.apply(1);
  }

  update(dt: number): void {
    if (this.t >= 1) return;
    this.t = Math.min(1, this.t + dt / 0.32);
    const e = 1 - Math.pow(1 - this.t, 3);
    this.apply(e);
  }

  private readonly col = new THREE.Color();

  private apply(e: number): void {
    const { from, to, col } = this;
    col.copy(from.color).lerp(to.color, e);
    if (e >= 1) col.copy(to.color);
    const rough = from.roughness + (to.roughness - from.roughness) * e;
    const metal = from.metalness + (to.metalness - from.metalness) * e;
    const coat = from.clearcoat + (to.clearcoat - from.clearcoat) * e;
    const aniso = from.anisotropy + (to.anisotropy - from.anisotropy) * e;
    for (const m of this.lib.finishTargets) {
      m.color.copy(col);
      m.roughness = rough;
      m.metalness = metal;
      if ((m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        const p = m as THREE.MeshPhysicalMaterial;
        // 0을 건너면 USE_CLEARCOAT 정의가 바뀌어 셰이더가 다시 컴파일되므로 하한을 둔다
        p.clearcoat = Math.max(0.001, coat);
        p.clearcoatRoughness = 0.12;
      }
    }
    // 각 부품별 미세 조정
    this.lib.chassisSide.roughness = Math.min(1, rough + 0.12);
    this.lib.dial.roughness = Math.max(0.12, rough - 0.08);
    this.lib.arm.roughness = Math.max(0.1, rough - 0.16);
    this.lib.chassisTop.anisotropy = Math.max(0.01, aniso);
    this.lib.platter.anisotropy = Math.max(0.01, Math.min(1, aniso + 0.2));
    this.lib.decal.color.copy(from.marking).lerp(to.marking, e);
  }
}
