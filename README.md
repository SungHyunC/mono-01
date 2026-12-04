# MONO-01 · 소리는 공기를 민다.

**Parallax 제1회 해커톤: 랜딩톤** 출품작입니다. 차세대 공간 음향 턴테이블이자 어쿠스틱 시스템인 가상의 제품 「MONO-01」을 소개하는 시네마틱 3D 런칭 페이지입니다.

- 배포 주소: <https://sunghyunc.github.io/mono-01/>
- 스택: Vite 8 + TypeScript 7 + three.js r187 (단일 `WebGLRenderer`, 후처리 없음)
- 3D 형상, 텍스처, 환경광, 입자, 소리는 모두 코드로 만듭니다. 외부 이미지·모델·HDRI·음원 파일은 0개입니다.

## 한 장 규칙

- 빌드 결과물은 `dist/index.html` 한 장입니다. SPA 라우터도, 다른 주소로 가는 하위 페이지도 없습니다.
- 페이지 안 이동은 같은 문서의 앵커(`#s1` ~ `#s5`)와 스크롤뿐입니다.
- `vite.config.ts`의 `base: './'` 덕분에 모든 자산 경로가 상대 경로(`./assets/...`)로 나옵니다. 그래서 GitHub Pages 하위 경로(`/mono-01/`)에서도 경로가 깨지지 않습니다.

## 섹션 구성

| 앵커 | 섹션 | 내용 |
| --- | --- | --- |
| `#s1` | 히어로 | 대형 `MONO-01` 디스플레이 타이포와 슬로건. 화면 속 플래터를 직접 잡아 돌리거나 [플래터 돌리기]로 충격량을 줍니다. |
| `#s2` | 다섯 겹, 하나의 축 | 스크롤에 맞춰 더스트 커버, 플래터, 공명판, 섀시, 보이스코일이 수직 축을 따라 분해됩니다. 지시선 01~03으로 핵심 부품을 설명합니다. |
| `#s3` | 공명 실험실 | 프리셋 64 / 144 / 256 / 432 Hz, 주파수·진폭 노브, 33⅓ / 45 RPM / 정지, 계측값, [공명판 쓸기]. 공명판을 직접 쓸어 입자를 흩을 수 있습니다. |
| `#s4` | 스튜디오 피니시 & 청음 예약 | 라이트 갤러리(#F2EFE9) 톤. 마감 3종(Anodized Silver, Obsidian Black, Warm Titanium) 전환, 데모 청음 예약, 어쿠스틱 스펙 카드 PNG 저장. |
| `#s5` | 푸터 | 대형 워드마크, [처음으로 돌아가기], [물리 보기] HUD, 한 장 규칙·접근성·라이선스 고지. |

## 물리 엔진 3종과 소리

모든 시뮬레이션은 고정 타임스텝으로 적분합니다. 프레임 `dt`는 0.1초로 클램프해서 탭 전환이나 프레임 스파이크가 와도 NaN이나 폭발이 생기지 않습니다.

1. **플래터 회전 관성** (`src/physics/platter.ts`, 240 Hz)
   - `I · dω/dt = τ_motor + τ_hand + τ_friction`, 관성 `I = 0.032 kg·m²`.
   - 다이렉트 드라이브 모터는 목표 속도(33⅓ 또는 45 RPM)와의 차이에 비례하는 토크를 내며, 최대 0.16 N·m로 제한됩니다.
   - 손으로 잡으면 스프링-댐퍼 토크가 걸리고 미끄러짐 한계가 있습니다. 놓으면 튕긴 속도가 그대로 이어집니다.
   - 베어링 마찰은 점성 마찰(`−cω`)과 쿨롱 마찰(`−μ·sgn ω`)로 모델링했습니다. 톤암은 플래터 회전량에 맞춰 홈을 따라 안쪽으로 이동합니다.
2. **2D 클라드니 정상파 입자** (`src/physics/chladni.ts`, 120 Hz, 입자 2,400개)
   - `W(x, y) = a·cos(nπx)·cos(mπy) + b·cos(mπx)·cos(nπy)`.
   - 기울기 복원력 `F = −k·∇(W²)/2`가 입자를 마디선(W = 0)으로 모읍니다. 배(antinode)에서는 |W|에 비례하는 진동 킥이 걸립니다.
   - 그 밖에 점성 감쇠, Spatial-Hash 입자 반발, 원형 경계 반발, 포인터 쓸기 힘이 작용합니다.
   - 프리셋 모드: 64 Hz (1, 2) · 144 Hz (2, 3) · 256 Hz (3, 5) · 432 Hz (4, 7). 사이 주파수에서는 로그 축으로 모드를 보간합니다.
   - 공명도는 각 프리셋 주변의 로렌츠 공진 피크를 합한 값입니다.
3. **우퍼 콘 스프링-댐퍼** (`src/physics/woofer.ts`, 480 Hz)
   - `z̈ = F_drive·sin(φ) − k·z − c·ż`.
   - 실제 수백 Hz 진동은 60 fps에서 에일리어싱되므로 눈으로 읽을 수 있는 표시 주파수로 옮깁니다. 변위는 `1/f^0.75`에 비례합니다.
   - 구동력 진폭은 정상 상태 응답 `|H(ω)|`의 역수로 보정합니다.
4. **Web Audio 신스** (`src/audio/monoAudio.ts`)
   - 소리는 기본 음소거입니다. `AudioContext`는 사용자가 [소리 켬]을 누른 순간에만 만들어집니다.
   - 기본음과 2·3배음, 로우패스, 소프트 새츄레이션에 코드로 만든 노이즈 버퍼(바이닐 크래클)와 럼블을 더합니다. 회전 주기에 맞춘 와우·트레몰로 변조가 들어갑니다.

## 렌더링 원칙 (단일 패스 · 네이티브 MSAA)

- 공유 렌더러는 `WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })` 하나이고, WebGL 컨텍스트도 1개입니다. `NeutralToneMapping`을 씁니다.
- `EffectComposer`, `UnrealBloomPass`, `transmission > 0`은 쓰지 않습니다.
  - 스모크 아크릴 더스트 커버는 단일 패스 물리 재질과 프레넬 림으로 표현합니다.
  - 환경광은 코드로 만든 스튜디오 소프트박스 장면을 `PMREMGenerator`로 구운 것입니다. 스튜디오와 갤러리 두 장을 셰이더에서 섞습니다.
- 1024px PBR 텍스처(헤어라인 브러시드 알루미늄, 바이닐 홈, 라벨, 카본 우퍼 등)는 모두 런타임에 캔버스로 생성합니다.
- 클라드니 입자는 GLSL 임포스터입니다. 카메라 정렬 쿼드 1장을 인스턴싱하고, 타원 SDF를 `fwidth`로 안티앨리어싱합니다. 발광이나 가산 블렌딩은 쓰지 않습니다.
- 정적 부품은 `mergeGeometries`로 재질별로 묶습니다. 측정한 드로우콜은 25(S2 완전 분해 29)이고, [물리 보기] 오버레이를 켜면 27입니다(목표 15~45).
- 시작 DPR 상한은 데스크톱 1.5, 모바일 1.25입니다. 적응형 가드가 프레임 시간 EMA를 봅니다.
  - 19.5 ms를 1.5초 넘게 초과하면 DPR을 한 단계 낮춥니다. 더 낮출 수 없으면 모바일에서는 입자를 200개씩, 최소 1,600개까지 줄입니다.
  - 12.5 ms 미만이 6초 이어지면 다시 올립니다.
- 캔버스는 투명(`alpha: true`, 프리멀티플라이드 알파)이라 섹션 배경은 CSS가 그립니다. 3D 프레임이 화면 밖에 있으면 장면 렌더를 건너뛰고 캔버스를 한 번만 지웁니다. S4 스펙 카드 미리보기에 패턴이 필요할 때를 빼면 클라드니 입자 계산도 멈춥니다.
- 카메라는 섹션마다 지정한 프레임 DOM 영역에 맞춰 구도를 잡습니다. 렌즈 시프트와 거리 이진 탐색으로 모델 AABB가 그 영역에 꼭 맞게 들어갑니다.
- `webglcontextlost`/`restored`를 처리합니다. 복구 시 PMREM 환경맵을 다시 굽고 텍스처·재질을 다시 올립니다.
- WebGL을 쓸 수 없는 환경(`--disable-webgl`)에서는 같은 물리 엔진을 2D 정밀 도면으로 그리는 폴백으로 전환합니다. 이때도 모든 조작이 그대로 동작합니다.

## 반응형 · 터치 · 접근성

- 1440×900 데스크톱과 390×844 모바일 모두 겹침, 잘림, 가로 오버플로가 없습니다(`scrollWidth <= innerWidth`).
- **터치 스크롤 보호**
  - 일반 배경 위 세로 스와이프는 브라우저 기본 스크롤 그대로입니다.
  - 플래터와 공명판의 실제 3D 히트 영역(광선과 평면의 교차로 판정)에서 시작한 드래그만 `preventDefault`합니다.
  - `pointercancel`/`lostpointercapture` 때는 잡기를 안전하게 해제합니다.
- `prefers-reduced-motion: reduce`를 자동 감지하고, 상단 [모션 줄이기]로 수동 전환도 됩니다. 켜면 장식 회전을 멈추고 카메라 전환을 단계형으로 바꾸며, 스크롤도 즉시 이동합니다.
- **키보드만으로 모든 핵심 조작이 가능합니다.**
  - 노브(`role="slider"`): 방향키, PageUp/PageDown, Home/End.
  - 프리셋, RPM, 마감 버튼: Enter/Space.
  - 예약 폼과 PNG 저장도 키보드로 됩니다. 예약이 끝나면 폼은 완전히 사라지고(`[hidden]` 전역 `display: none`), [다시 예약하기]를 누르기 전에는 번호가 새로 발급되지 않습니다.
  - [물리 보기] HUD는 포커스가 어디에 있든 Escape로 닫히고, 포커스는 [물리 보기] 토글로 돌아갑니다.
  - 상태 변화는 `aria-live` 영역으로 읽어 줍니다.
- 명암 전환: 섹션 배경이 CSS로 칼같이 나뉩니다(S1~S3·S5 다크 #0B0C0F, S4 라이트 #F2EFE9). 중간 회색 구간이 없어 본문 대비가 늘 유지됩니다.
  - 상단 바는 자체 면(다크 `rgba(11,12,15,0.94)`, 라이트 `rgba(242,239,233,0.95)`, `blur(12px)`, 아래 헤어라인)을 가집니다.
  - 상단 바 뒤 영역의 절반 이상(`lightFactor >= 0.5`)이 S4일 때 라이트 톤으로 바뀝니다. 전환 중에도 브랜드·링크·토글 대비는 4.5:1 이상, 비활성 링크는 6:1 이상입니다.
- [물리 보기] HUD는 조작부를 가리지 않는 자리에 놓입니다. 카드와 띠는 읽기 전용 계측이라 `pointer-events: none`이고, 입력을 받는 것은 [닫기]뿐입니다. HUD 밑에 걸친 조작부도 그대로 누를 수 있습니다.
  - 1024px 이상: 상단 바 아래 작은 카드(폭 320px). 기본은 왼쪽 위입니다. 스크롤할 때마다 왼쪽·오른쪽 후보 자리에 겹치는 버튼·입력칸·노브와 지금 조작할 수 있는 플래터·공명판 표면을 실제 화면 좌표로 재서, 조작부를 하나도 가리지 않는 쪽에 둡니다.
  - 1024px 미만: 3열 띠(높이 127px). 스크롤할 때마다 위(상단 바 아래)·아래(화면 아래 10px) 두 자리와 [닫기]의 네 모서리를 함께 재서, [닫기]가 어떤 조작부 중심도 덮지 않고 띠가 조작부를 덜 가리는 배치를 고릅니다. 포커스된 조작부는 띠가 덮지 않습니다.
  - 띠가 열려 있는 동안에는 조작부의 `scroll-margin-top`이 띠 높이만큼 늘어나, Shift+Tab으로 옮긴 포커스가 위쪽 띠 아래에 도착합니다(WCAG 2.4.11). 섹션 앵커는 그대로 섹션 맨 위에 도착합니다.
- 창 크기가 크게 바뀌면(폭 40px 이상, 또는 데스크톱↔모바일 전환) 보고 있던 섹션과 그 안의 상대 위치로 스크롤을 즉시 맞추고 카메라를 다시 잡습니다.
- `prefers-reduced-motion`이 켜지거나 [모션 줄이기]를 누르면 진행 중인 공명판 쓸기, 플래터·노브·공명판 드래그와 포인터 힘을 그 자리에서 모두 해제합니다.

## 데이터 프라이버시

- 서버 전송, 쿠키, `localStorage`/`sessionStorage`, 외부 트래킹 스크립트를 하나도 쓰지 않습니다.
- 외부 요청은 아래 글꼴 CDN(Fontshare, jsDelivr)의 GET 요청뿐입니다.
- **데모 청음 예약**은 입력값을 브라우저 안에서만 검증합니다. 예약 번호(`M01-MMDD-XXXX`)도 `crypto.getRandomValues`로 그 자리에서 만들 뿐, 어디로도 보내지 않습니다.
- **어쿠스틱 스펙 카드 PNG**는 현재 마감, 주파수, 공명 패턴을 캔버스에 그려 브라우저에서 바로 내려받습니다.

## 저작권 · 라이선스

모든 3D 지오메트리, 1024px PBR 텍스처, 스튜디오 소프트박스 PMREM 환경맵, 클라드니 입자, Web Audio 소리는 이 저장소의 코드로 절차적으로 생성합니다.

### 라이브러리 (실제 설치 버전)

| 패키지 | 버전 | 라이선스 | 용도 |
| --- | --- | --- | --- |
| three | 0.187.0 | MIT | 3D 렌더링 |
| Vite | 8.4.1 | MIT | 개발 서버·빌드 |
| TypeScript | 7.0.2 | Apache-2.0 | 타입 검사 |
| @types/three | 0.187.0 | MIT | 타입 정의 |
| @types/node | 20.19.43 | MIT | 타입 정의(빌드 설정) |

프로덕션 번들 `dist/assets/three-*.js` 맨 위에는 설치된 `node_modules/three/LICENSE`의 MIT 저작권·허가 고지 원문 전체가 `/*! ... */` 배너로 붙습니다(`vite.config.ts`의 `threeLicenseBanner` 플러그인).

### 글꼴 (실제 로드 버전)

| 글꼴 | 용도 | 제작·라이선스 | 제공 |
| --- | --- | --- | --- |
| Clash Display | 영문 디스플레이 | 1.001 · Indian Type Foundry · ITF Free Font License | Fontshare API v2 CDN |
| General Sans | 영문 서브·UI 보조 | 2.000 · Indian Type Foundry · ITF Free Font License | Fontshare API v2 CDN |
| Pretendard Variable | 한글 본문·제목 | v1.3.9 · SIL OFL 1.1 | jsDelivr |
| JetBrains Mono | 계측·주파수 수치(`tabular-nums`) | 5.2.8 (@fontsource) · SIL OFL 1.1 | jsDelivr |

- Clash Display와 General Sans는 ITF Free Font License에 따라 Fontshare 공식 CDN으로 임베딩만 합니다. 이 저장소에는 폰트 파일을 넣거나 수정·재배포하지 않습니다.
- Fontshare 공식 API v2 CSS는 버전 고정 URL 없이 최신 WOFF2를 내려 줍니다. 위 버전은 실제로 로드된 WOFF2의 OpenType 버전 이름(`nameID 5`)입니다: Clash Display `Version 1.001`, General Sans `Version 2.000`.
- 위 버전과 라이선스는 페이지 푸터의 「라이브러리와 글꼴」 표기와 같습니다.

## 개발 · 검증

```bash
npm ci                     # lockfile 기준 설치
npm run dev                # 개발 서버
npx tsc --noEmit           # 타입 검사
npm run build              # dist/ 생성 (index.html 1장 + assets)
npx vite preview --base /mono-01/   # GitHub Pages와 같은 하위 경로로 미리 보기
git diff --check           # 공백 오류 검사
```

디자인 안티패턴 검사(Impeccable v4.13.2) 결과는 `[]`(0건)이어야 합니다.

```bash
/Users/gimseonghyeon/.orca/bots/orca/skills/impeccable/scripts/impeccable detect --json .
```

### 검수용 디버그 훅

브라우저 콘솔의 `window.__MONO01__`로 상태를 읽을 수 있습니다. 데이터를 저장하거나 외부로 보내지 않습니다.

| 호출 | 내용 |
| --- | --- |
| `stats()` | 렌더러 종류, fps, 프레임 시간, 드로우콜, 삼각형 수, DPR, 입자 수, 모션 줄이기, AudioContext 수, 컨텍스트 손실 여부, 현재 샷의 카메라 거리(`camDist`) |
| `loseContext(ms)` | `WEBGL_lose_context`로 컨텍스트 손실을 일으키고 `ms` 뒤 복구 |
| `platter()` | 플래터 θ, ω, RPM, 모드, 토크(모터·손·마찰), 잡기 상태 |
| `chladni()` | 현재 모드 (n, m), 공명 강도(0~1), 경계 접촉 수, 입자 수 |
| `state()` | 주파수, 진폭, 마감, 모션 줄이기, 물리 보기, 예약 번호, 공명판 포인터 활성 여부 |
| `surfacePoint(kind, u, v)` | 플래터·공명판 위 지점의 화면 좌표(터치 검증용) |
| `audioContexts()` | 지금까지 만든 `AudioContext` 수 |

## 배포

- `.github/workflows/deploy-pages.yml`이 `main` 브랜치 push 때 `npm ci`, 타입 검사, 빌드를 돌리고 `dist/`를 GitHub Pages에 배포합니다.
- 이 Mac에서 HTTPS로 push할 때는 1MB 초과 HTTP 400을 막기 위해 `git -c http.postBuffer=1048576000 push`를 씁니다. 전역 git 설정은 바꾸지 않습니다.

## 디렉터리

```
index.html                단일 페이지(S1~S5, 푸터 라이선스 고지)
vite.config.ts            base './', three 청크 분리 + MIT 고지 배너
src/main.ts               스크롤 타임라인, 상호작용, 프레임 루프, 적응형 품질
src/styles.css            토큰, 레이어, 반응형, 명암 전환, 모션 줄이기
src/three/                장면: 치수, 지오메트리, 텍스처, 재질, PMREM 환경, 카메라 샷, 입자 임포스터, 힘 오버레이
src/physics/              플래터 관성, 클라드니 입자, 우퍼 스프링-댐퍼
src/audio/monoAudio.ts    Web Audio 신스(기본 음소거)
src/card/specCard.ts      어쿠스틱 스펙 카드 PNG(로컬 생성)
src/ui/                   노브, 포인터 상호작용, 예약 데모, HUD, 2D 폴백
```
