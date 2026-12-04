# AGENTS.md — 「MONO-01」 Team Rules

이 저장소는 **Parallax 제1회 해커톤: 랜딩톤** 출품작 **「MONO-01」** (차세대 공간 음향 턴테이블/어쿠스틱 시스템 시네마틱 3D 런칭 페이지)을 제작하기 위한 멀티 에이전트 협업 공간입니다.

## 팀 역할 (Staffing)
- **Planner / Coordinator (Orchestrator / Gemini 4 Neon)**: 심사 기준 분석, 아키텍처·규칙 수립, 최종 통합 및 배포 판단
- **Executor (Claude)**: 3D 조형물(CNC 알루미늄·플래터·톤암·우퍼·스모크 아크릴)·물리 엔진 3종·GLSL 클라드니 입자 임포스터·반응형·접근성·빌드 구현
- **Verifier (Codex)**: 독립 교차 검수(실제 WebGL 렌더링, 60fps 성능, 데스크톱/모바일 레이아웃, 물리 동작, Impeccable 0건, 한 장 규칙, 라이선스 검증)

---

## 절대 지켜야 할 대회 규칙 (Hard Constraints)
1. **한 장 규칙 (Strict Single-Page Rule)**:
   - 다른 URL 경로로 이동하는 서브 페이지가 **단 하나도 없어야 함** (1장 초과당 -1점 감점).
   - 단일 `index.html` 빌드 산출물, SPA 라우터 금지. 앵커 이동(`#s1`~`#s5`)과 스크롤만 허용.
2. **저작권 & 라이선스 100% 청정성**:
   - 외부 이미지, 외부 3D 모델(`.glb`/`.obj`), 외부 HDRI(`.hdr`), 외부 음원 파일 사용 **전면 금지**. 모든 3D 지오메트리, 1024px PBR 텍스처, 스튜디오 소프트박스 `PMREM` 환경맵, 클라드니 입자, Web Audio 신스(기본 음소거)는 **100% 코드로 절차적 생성**.
   - 라이브러리: `three` (MIT), `@types/three` (MIT), `vite` (MIT), `typescript` (Apache-2.0), `@types/node` (MIT).
   - 프로덕션 `dist/assets/three-*.js` 번들 상단에 설치된 `node_modules/three/LICENSE` **MIT 저작권·허가 고지 원문을 그대로 보존**할 것.
   - 글꼴 라이선스 정확 고지:
     - 디스플레이 영문: `Clash Display` (Indian Type Foundry · ITF Free Font License — Fontshare 공식 CDN 상업/개인 무료 임베딩 허용, 폰트 파일 재배포·수정 금지)
     - 서브/UI 보조 영문: `General Sans` (Indian Type Foundry · ITF Free Font License — Fontshare 공식 CDN)
     - 한글 본문·제목: `Pretendard Variable` (SIL OFL 1.1)
     - 계측·주파수 수치: `JetBrains Mono` (SIL OFL 1.1, `tabular-nums`)
   - 사용하는 모든 라이브러리·글꼴·버전·라이선스를 페이지 푸터와 `README.md`에 실제 설치/로드 버전과 100% 일치시켜 표기.
3. **데이터 프라이버시**:
   - 서버 전송, 쿠키, 외부 트래킹 스크립트 0건.
   - 데모 청음 예약 폼 제출 및 어쿠스틱 스펙/공명 패턴 PNG 카드 저장은 **100% 브라우저 로컬 처리** (데모 안내 명시).
4. **배포 규칙**:
   - GitHub Pages (`https://sunghyunc.github.io/mono-01/`)에서 `base: './'` 상대 경로로 깨짐 없이 동작해야 함.
   - 이 Mac에서 GitHub HTTPS push 시 1MB 초과 HTTP 400 방지를 위해 push 시 `git -c http.postBuffer=1048576000 push` 사용(전역 git config 변경 금지).

---

## 디자인·기술·성능 기준 (Engineering & Impeccable Standards)
1. **Impeccable v4.13.2 안티패턴 0건**:
   - `/Users/gimseonghyeon/.orca/bots/orca/skills/impeccable/scripts/impeccable detect --json .` 실행 결과 **0건(`[]`)** 필수.
   - 제목 위 영문 eyebrow/kicker 금지, `border-left` side-tab 강조선 금지, 본문 em-dash(`—`) 남발 금지, 명확한 타이포 위계(`Clash Display` 대형 디스플레이 vs 본문).
   - 과도한 네온/보라 AI 그라데이션/글래스모피즘 블러 남발 금지.
2. **네이티브 MSAA 60fps 렌더링 예산**:
   - 단일 공유 `WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })` 사용 (컨텍스트 1개).
   - **`EffectComposer`, `UnrealBloomPass`, `transmission > 0` 전면 금지** (단일 패스 물리 아크릴/유리 + 프레넬 림 + 고대비 스튜디오 소프트박스 `PMREM`으로 렉 없이 칼같이 선명한 렌더 유지).
   - 시작 DPR 상한: 데스크톱 `1.5`, 모바일 `1.25` (+ 연속 프레임 지연 시 적응형 가드).
   - 화면 밖 섹션 물리·렌더 컬링 및 `mergeGeometries`로 드로우콜 15~45 수준 유지.
   - 고정 타임스텝 + `dt` 클램핑으로 탭 전환·스파이크 시 NaN/폭발 방지.
3. **반응형 & 터치·접근성**:
   - `1440×900` 데스크톱과 `390×844` 모바일 모두 겹침·잘림·가로 오버플로(`scrollWidth <= innerWidth`) 0px.
   - **터치 스크롤 보호**: 일반 배경 위 세로 스와이프는 브라우저 기본 스크롤 100% 동작; 플래터 회전/클라드니 공명판 직접 드래그 히트 영역에서만 `preventDefault` 적용 및 `pointercancel` 안전 복구.
   - `prefers-reduced-motion: reduce` 자동 감지 + 수동 토글 지원(정적·단계 전환, 장식 애니메이션 정지).
   - 사운드 기본 **음소거(OFF)**, 사용자가 직접 켤 때만 `AudioContext` 생성.
   - WebGL 비활성(`--disable-webgl`) 폴백 및 `WEBGL_lose_context` 손실/복구(GL 경고 0건) 지원.
   - 키보드만으로 모든 핵심 조작 가능.

---

## Verifier 검수 원칙
- Verifier는 읽기 전용으로 직접 빌드·실행·Chrome WebGL(1440×900 & 390×844)·동적 리사이즈·터치·폴백·컨텍스트 복구·`impeccable detect`를 검증한다.
- 확인하지 않은 동작을 통과로 보고하지 않으며, 결함 발견 시 정확한 재현 절차와 파일·라인을 보고한다.
