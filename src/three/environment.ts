import * as THREE from 'three';

/**
 * 100% 코드로 만든 스튜디오 환경광(PMREM). 외부 HDRI 0개.
 *  - studio : 고대비 건축 스튜디오. 오버헤드 소프트박스 + 45° 키 스트립 + 차가운 림 + 네거티브 필(검정)
 *  - gallery: 따뜻한 밝은 갤러리. 넓은 창 소프트박스 + 밝은 벽, 금속 대비를 위한 어두운 패널 하나
 * 두 맵은 같은 크기로 만들어 셰이더에서 섞을 수 있게 한다(materials.ts의 env-mix 패치).
 */

function emissivePanel(w: number, h: number, rgb: [number, number, number], intensity: number): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  mat.color.setRGB(rgb[0] * intensity, rgb[1] * intensity, rgb[2] * intensity, THREE.LinearSRGBColorSpace);
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
}

function aim(mesh: THREE.Object3D, x: number, y: number, z: number): THREE.Object3D {
  mesh.position.set(x, y, z);
  mesh.lookAt(0, 0, 0);
  return mesh;
}

/** 수직 그라디언트 돔(정점 색) */
function dome(bottom: [number, number, number], horizon: [number, number, number], top: [number, number, number]): THREE.Mesh {
  const geo = new THREE.SphereGeometry(40, 48, 24);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 40;
    let c: [number, number, number];
    if (y < 0) {
      const t = Math.min(1, -y * 3);
      c = [horizon[0] + (bottom[0] - horizon[0]) * t, horizon[1] + (bottom[1] - horizon[1]) * t, horizon[2] + (bottom[2] - horizon[2]) * t];
    } else {
      const t = Math.min(1, y * 1.6);
      c = [horizon[0] + (top[0] - horizon[0]) * t, horizon[1] + (top[1] - horizon[1]) * t, horizon[2] + (top[2] - horizon[2]) * t];
    }
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false });
  return new THREE.Mesh(geo, mat);
}

function buildStudioScene(): THREE.Scene {
  const s = new THREE.Scene();
  s.add(dome([0.004, 0.004, 0.005], [0.016, 0.016, 0.018], [0.006, 0.006, 0.007]));
  const warm: [number, number, number] = [1.0, 0.95, 0.88];
  const neutral: [number, number, number] = [1.0, 0.99, 0.97];
  const cool: [number, number, number] = [0.8, 0.88, 1.0];
  // 오버헤드 대형 소프트박스
  const top = emissivePanel(7.5, 4.2, neutral, 2.1);
  top.position.set(0, 7, 0.6);
  top.rotation.x = Math.PI / 2;
  s.add(top);
  // 45° 키 스트립(전면 좌측)
  s.add(aim(emissivePanel(1.6, 7, warm, 6.5), -6.2, 3.2, 5.4));
  // 전면 우측 약한 필 스트립(챔퍼 하이라이트)
  s.add(aim(emissivePanel(1.0, 5, neutral, 1.8), 6.8, 1.6, 5.2));
  // 차가운 림(후면 우측)
  s.add(aim(emissivePanel(1.4, 7.5, cool, 5.2), 6.4, 3.8, -6.2));
  // 후면 좌측 보조 림
  s.add(aim(emissivePanel(0.9, 4, cool, 1.4), -6.5, 2.4, -5.8));
  // 낮은 전면 키커(전면 패널 반사)
  const kicker = aim(emissivePanel(9, 0.7, warm, 0.9), 0, -0.6, 9);
  s.add(kicker);
  // 어두운 바닥
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshBasicMaterial({ toneMapped: false }));
  (floor.material as THREE.MeshBasicMaterial).color.setRGB(0.012, 0.012, 0.013, THREE.LinearSRGBColorSpace);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2.6;
  s.add(floor);
  return s;
}

function buildGalleryScene(): THREE.Scene {
  const s = new THREE.Scene();
  s.add(dome([0.5, 0.48, 0.45], [0.86, 0.84, 0.8], [0.74, 0.73, 0.71]));
  const warm: [number, number, number] = [1.0, 0.96, 0.9];
  const top = emissivePanel(10, 6, warm, 1.9);
  top.position.set(0, 7.5, 0);
  top.rotation.x = Math.PI / 2;
  s.add(top);
  // 큰 창(좌측)
  s.add(aim(emissivePanel(6, 6, warm, 3.6), -8, 3, 2.5));
  // 금속의 형태를 읽히게 하는 어두운 패널(우측)
  const dark = aim(emissivePanel(5, 8, [1, 1, 1], 0.09), 8, 2, -1);
  s.add(dark);
  // 뒤쪽 회색 벽 패널
  s.add(aim(emissivePanel(12, 4, [0.95, 0.93, 0.9], 0.55), 0, 1.5, -9));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshBasicMaterial({ toneMapped: false }));
  (floor.material as THREE.MeshBasicMaterial).color.setRGB(0.55, 0.53, 0.5, THREE.LinearSRGBColorSpace);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2.6;
  s.add(floor);
  return s;
}

function disposeScene(scene: THREE.Scene): void {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
}

export class StudioEnvironment {
  studio: THREE.WebGLCubeRenderTarget | null = null;
  gallery: THREE.WebGLCubeRenderTarget | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly size: number) {}

  /**
   * 초기 생성 및 컨텍스트 복구 후 재생성.
   * 복구 시에는 잃어버린 컨텍스트의 GL 객체를 지우려 하면 INVALID_OPERATION 경고가 나므로 참조만 버린다.
   */
  build(restoring = false): void {
    if (restoring) {
      this.studio = null;
      this.gallery = null;
    } else {
      this.dispose();
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const studioScene = buildStudioScene();
    const galleryScene = buildGalleryScene();
    this.studio = pmrem.fromScene(studioScene, 0.018, 0.1, 100, { size: this.size });
    this.gallery = pmrem.fromScene(galleryScene, 0.02, 0.1, 100, { size: this.size });
    disposeScene(studioScene);
    disposeScene(galleryScene);
    pmrem.dispose();
  }

  dispose(): void {
    this.studio?.dispose();
    this.gallery?.dispose();
    this.studio = null;
    this.gallery = null;
  }
}
