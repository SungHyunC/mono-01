import * as THREE from 'three';
import type { ChladniField } from '../physics/chladni';
import type { SurfaceHit, SurfaceHitTester, SurfaceKind } from '../ui/interaction';
import { StudioEnvironment } from './environment';
import { ForceOverlay } from './forceOverlay';
import { createMaterials, envMixUniforms, FinishBlender, type FinishId, type MaterialLibrary } from './materials';
import { Mono01Model, type CalloutId, type ModelPose } from './mono01';
import { ParticleImpostor } from './particleImpostor';
import { FramingSolver, type ShotState } from './shotTimeline';
import { buildTextures, redrawCanvasTextures, type ProceduralTextures } from './textures';

const BG_DARK = new THREE.Color('#0B0C0F');
const BG_LIGHT = new THREE.Color('#F2EFE9');
const UP = new THREE.Vector3(0, 1, 0);

export interface StageStats {
  calls: number;
  triangles: number;
  dpr: number;
  programs: number;
  geometries: number;
  textures: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * 단일 공유 WebGLRenderer(컨텍스트 1개). EffectComposer·블룸·transmission 없이
 * 네이티브 MSAA로 한 번에 그린다.
 */
export class Stage implements SurfaceHitTester {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);
  model!: Mono01Model;
  particles!: ParticleImpostor;
  overlay!: ForceOverlay;
  materials!: MaterialLibrary;
  textures!: ProceduralTextures;
  finish!: FinishBlender;
  contextLost = false;
  ready = false;
  readonly bgColor = new THREE.Color().copy(BG_DARK);
  private readonly env: StudioEnvironment;
  private readonly solver = new FramingSolver();
  private readonly key = new THREE.DirectionalLight('#fff2e2', 2.2);
  private readonly rim = new THREE.DirectionalLight('#dfe8ff', 1.7);
  private readonly boxA = new THREE.Box3();
  private readonly boxB = new THREE.Box3();
  private readonly box = new THREE.Box3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly plane = new THREE.Plane();
  private readonly hitPoint = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private dpr = 1;
  private width = 1;
  private height = 1;
  private loseExt: WEBGL_lose_context | null = null;
  /** 컬링 중: 마지막으로 비운 배경색(같으면 GL 호출도 생략) */
  private clearedHex = -1;
  onRestored: (() => void) | null = null;

  /** WebGL2 컨텍스트를 직접 만들어 본다. 실패하면 null(콘솔 오류 없이 폴백). */
  static createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: true,
        depth: true,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      return gl;
    } catch {
      return null;
    }
  }

  constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, mobile: boolean) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setClearColor(this.bgColor, 1);
    this.renderer.info.autoReset = true;
    this.loseExt = context.getExtension('WEBGL_lose_context');
    this.env = new StudioEnvironment(this.renderer, mobile ? 256 : 512);
    this.key.position.set(-6, 9, 7);
    this.rim.position.set(7, 6, -8);
    this.scene.add(this.key, this.rim);
    canvas.addEventListener('webglcontextlost', this.handleLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleRestored, false);
  }

  async init(initialFinish: FinishId, field: ChladniField): Promise<void> {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = await buildTextures(Math.min(8, maxAniso));
    this.materials = createMaterials(this.textures);
    this.finish = new FinishBlender(this.materials, initialFinish);
    this.model = new Mono01Model(this.materials);
    this.scene.add(this.model.root);
    this.particles = new ParticleImpostor(field.capacity, field.radius);
    this.model.particleAnchor.add(this.particles.mesh);
    this.overlay = new ForceOverlay(field.capacity);
    this.model.particleAnchor.add(this.overlay.vectors);
    this.model.platterAnchor.add(this.overlay.torque);
    this.particles.setViewport(this.renderer.domElement.height, this.dpr);
    if (this.contextLost) return;
    this.buildEnvironment(false);
    // 모든 셰이더를 미리 컴파일(분해 시 처음 보이는 우퍼, 물리 보기 벡터에서 끊김 방지)
    this.model.wooferLayer.visible = true;
    this.overlay.setVisible(true);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      if (!this.contextLost) this.renderer.compile(this.scene, this.camera);
    }
    this.overlay.setVisible(false);
    this.model.wooferLayer.visible = false;
    this.ready = true;
  }

  private buildEnvironment(restoring: boolean): void {
    this.env.build(restoring);
    if (this.env.studio && this.env.gallery) {
      this.scene.environment = this.env.studio.texture;
      envMixUniforms.envMap2.value = this.env.gallery.texture;
    }
  }

  private readonly handleLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
  };

  private readonly handleRestored = (): void => {
    // three.js가 GL 상태를 다시 초기화한 뒤: PMREM은 렌더 타깃이라 내용이 사라졌으므로 다시 굽고,
    // 절차적 PBR 텍스처는 CPU에 남은 원본으로 다시 업로드한다.
    this.contextLost = false;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);
    if (!this.ready && !this.materials) return;
    this.buildEnvironment(true);
    for (const t of this.textures.all()) t.needsUpdate = true;
    for (const m of this.materials.all()) m.needsUpdate = true;
    this.particles.material.needsUpdate = true;
    this.particles.setViewport(this.renderer.domElement.height, this.dpr);
    if (!this.ready) this.ready = true;
    this.onRestored?.();
  };

  /** 검증용: WEBGL_lose_context로 손실/복구를 일으킨다. */
  simulateContextLoss(restoreAfterMs = 700): boolean {
    const ext = this.loseExt;
    if (!ext || this.contextLost) return false;
    ext.loseContext();
    window.setTimeout(() => ext.restoreContext(), restoreAfterMs);
    return true;
  }

  /** 글꼴이 늦게 도착하면 레코드 레이블·각인 텍스처를 다시 그린다. */
  refreshCanvasTextures(): void {
    if (this.textures) redrawCanvasTextures(this.textures);
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.dpr = dpr;
    // 손실 중에는 GL 호출을 하지 않는다(복구 시 같은 크기로 다시 적용)
    if (this.contextLost) return;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
    if (this.particles) this.particles.setViewport(this.renderer.domElement.height, dpr);
  }

  setPixelRatio(dpr: number): void {
    if (Math.abs(dpr - this.dpr) < 0.01) return;
    this.resize(this.width, this.height, dpr);
  }

  getPixelRatio(): number {
    return this.dpr;
  }

  setFinish(id: FinishId, instant: boolean): void {
    this.finish?.set(id, instant);
  }

  /** 한 프레임 갱신 + 렌더. render = false 면 상태만 갱신(화면 밖 컬링). */
  frame(shot: ShotState, pose: ModelPose, field: ChladniField, time: number, dt: number, hop: number, particlesOn: boolean, render: boolean): void {
    if (!this.ready) return;
    this.finish.update(dt);
    this.model.update(pose);

    // 배경·환경광·조명: 다크 스튜디오 ↔ 라이트 갤러리
    const bg = shot.spec.bg;
    this.bgColor.copy(BG_DARK).lerp(BG_LIGHT, bg);
    envMixUniforms.uEnvMix.value = bg;
    this.key.intensity = 2.2 + bg * 0.9;
    this.rim.intensity = 1.7 - bg * 1.0;
    this.scene.environmentIntensity = 1 + bg * 0.15;

    // 피사체 AABB(전체 ↔ 덱) 보간 후 프레이밍
    const deck = shot.spec.deck;
    if (deck < 0.999) this.model.bounds('all', this.boxA);
    if (deck > 0.001) this.model.bounds('deck', this.boxB);
    if (deck <= 0.001) this.box.copy(this.boxA);
    else if (deck >= 0.999) this.box.copy(this.boxB);
    else {
      this.box.min.lerpVectors(this.boxA.min, this.boxB.min, deck);
      this.box.max.lerpVectors(this.boxA.max, this.boxB.max, deck);
    }
    this.solver.solve(this.camera, this.box, shot.spec, shot.region, this.width, this.height);

    this.particles.mesh.visible = particlesOn;
    if (particlesOn) this.particles.update(field, time, hop);

    if (this.contextLost) return;
    if (render) {
      this.renderer.setClearColor(this.bgColor, 1);
      this.renderer.render(this.scene, this.camera);
      this.clearedHex = -1;
    } else {
      // 화면 밖 컬링: 장면은 그리지 않되, 지난 프레임의 모델이 남지 않도록 현재 배경색으로 한 번만 비운다
      const hex = this.bgColor.getHex();
      if (hex !== this.clearedHex) {
        this.renderer.setClearColor(this.bgColor, 1);
        this.renderer.clear(true, true, false);
        this.clearedHex = hex;
      }
    }
  }

  updateOverlay(field: ChladniField, torque: number): void {
    if (this.overlay?.vectors.visible) this.overlay.update(field, torque);
  }

  setOverlayVisible(v: boolean): void {
    this.overlay?.setVisible(v);
  }

  /** 월드 좌표 → 화면(CSS px) */
  project(v: THREE.Vector3, out: ScreenPoint): void {
    const p = this.tmp.copy(v).project(this.camera);
    out.x = (p.x * 0.5 + 0.5) * this.width;
    out.y = (-p.y * 0.5 + 0.5) * this.height;
    out.visible = p.z > -1 && p.z < 1;
  }

  /** 콜아웃 앵커를 화면 좌표로 */
  projectCallout(id: CalloutId, out: ScreenPoint): void {
    if (!this.ready) {
      out.visible = false;
      return;
    }
    this.model.calloutAnchor(id, this.hitPoint);
    this.project(this.hitPoint, out);
  }

  /** 검증용: 플래터/공명판 상면 위 한 점(중심 + 반경 비율 offset)의 화면 좌표 */
  projectSurface(kind: SurfaceKind, u: number, v: number, out: ScreenPoint): void {
    if (!this.ready) {
      out.visible = false;
      return;
    }
    const h = kind === 'platter' ? this.model.platterHit() : this.model.plateHit();
    this.hitPoint.set(h.cx + u * h.r, h.y, h.cz + v * h.r);
    this.project(this.hitPoint, out);
  }

  /** 포인터 광선 ↔ 플래터/공명판 상면 평면 교차(해석적, 메시 레이캐스트 없음) */
  hit(clientX: number, clientY: number, only?: SurfaceKind): SurfaceHit | null {
    if (!this.ready) return null;
    this.ndc.set((clientX / this.width) * 2 - 1, -(clientY / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const test = (kind: SurfaceKind): SurfaceHit | null => {
      const h = kind === 'platter' ? this.model.platterHit() : this.model.plateHit();
      this.plane.set(UP, -h.y);
      const p = this.raycaster.ray.intersectPlane(this.plane, this.hitPoint);
      if (!p) return null;
      const dx = p.x - h.cx;
      const dz = p.z - h.cz;
      const d = Math.hypot(dx, dz);
      if (kind === 'platter') return { kind, angle: Math.atan2(dz, dx), u: 0, v: 0, inside: d <= h.r * 1.02 };
      return { kind, angle: 0, u: dx / h.r, v: dz / h.r, inside: d <= h.r * 1.04 };
    };
    if (only) return test(only);
    const a = test('platter');
    if (a && a.inside) return a;
    const b = test('plate');
    if (b && b.inside) return b;
    return null;
  }

  stats(): StageStats {
    const info = this.renderer.info;
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      dpr: this.dpr,
      programs: info.programs?.length ?? 0,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    };
  }
}
