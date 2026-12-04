# LUMINÉA — 3D Optical Simulation Workbench

**Where Light Finds Its Path.** · Beyond Dimensions · HD2Lab

LUMINÉA는 GitHub Pages에서 독립 실행되는 3D 기하광학 시뮬레이션 워크벤치입니다. Edge-lit BLU의
협소한 LED 차폐영역(Shading Area)에서 발생하는 입광과 광혼합을 정량적으로 해석하기 위해
**GEISLI Engine v2.1**을 사용합니다.

| Item | Value |
| --- | --- |
| Project ID | PKPilot0022 |
| Engine | GEISLI Engine v2.1 |
| Release (this branch) | **R2.1.0-poc.1** — WO-R21-EXTRACTION-QA (base `fix/r2-poc-geometry-performance` @ `de69745`) |
| Branch | `feat/r21-extraction-optics` |
| Stack | React 18 · TypeScript · Vite 5 · Three.js r169 · Web Worker · Vitest · OpenCascade WASM |
| Deployment | Static-only (GitHub Pages subpath 대응, `base: './'`, 외부 요청 0건) |

---

## R2.1.0-poc.1 — LGP Extraction Pattern & Surface Output (this branch)

| 항목 | 결과 |
| --- | --- |
| Extraction Pattern | None · Uniform · Linear · Nonlinear(γ) · Segmented · Custom CSV Map (Bottom Surface 광학 물성, Dot CAD 생성 없음) |
| Scattering | Lambertian(기본) · Directional · Mixed, Pattern Absorptance, Shading Area 제외 |
| Pattern UI | Object Tree → Bottom Surface · Extraction Pattern, Basic/Advanced, 3D 시각화 None/Dot/Heatmap |
| Output Detector | `output-xy` (LGP 상부 Air 0.1 mm, 60×60), 실제 Drag Z 이동 · Exact cache 재계측 |
| Surface Output | 6항 회계 + KPI 8종 + 차트 9종, TIR은 출광 아님 · 재입광 중복 없음 |
| Sweep | 확률·γ·Pattern X·Absorptance, Output η/U 목적, Min Output η/Power 제약, 유효성 미확보 제외 |
| 성능 (Extraction ON) | 2,000 rays **165 ms** · 10,000 **454 ms** · 100,000 **4,541 ms** (목표 500/2,000/10,000 ms) |
| 에너지 보존 | `initial + RR gained − RR killed − accounted = 0` (1e−14~1e−12) — CP5 교정 |
| 검증 | 단위 **231/231** · Browser UAT **53/53** (`/PKPilot0022/` subpath) · 외부 요청 0 · console 0 |

최종 QA: [`docs/R21-FINAL-QA.md`](docs/R21-FINAL-QA.md) ·
에너지 수지: [`docs/R21-CP5-ENERGY-BALANCE.md`](docs/R21-CP5-ENERGY-BALANCE.md) ·
CP1~CP4: [`docs/R21-CP1-CP4.md`](docs/R21-CP1-CP4.md) ·
성능: [`docs/R21-PERFORMANCE.md`](docs/R21-PERFORMANCE.md) ·
QA-02/05: [`docs/R21-QA-02-05.md`](docs/R21-QA-02-05.md)

---

## R2.0.0-poc.2 — Geometry Unification & Simulation Acceleration

| 항목 | 결과 |
| --- | --- |
| One Geometry | LGP·Reflector·6 Guards 광학면을 CAD B-Rep face에서 유도, 물리 부품은 CAD Kernel 텍셀레이션 메시로 렌더 |
| Guard Air Gap | LGP 경계 → 내측면. 두께 변경이 광학 경계를 움직이지 않음 (0.25 mm 오차 제거) |
| BLU 프리셋 | Open LGP / **Entrance Shielded BLU(Demo 기본)** / Edge Wrapped BLU |
| Fast Solver | 확률 Fresnel + Russian Roulette + 무할당 SceneIndex + LGP slab |
| Guard ON 500 rays | **107.6 ms** (기존 19.259 s ≈ 179×, 목표 ≤ 1 s) |
| 정확도 (100k) | Coupling −0.04 % · Guided −0.02 % · Escape +1.12 % · Absorbed +0.14 % (vs Deterministic) |
| Interactive Detector | Drag Preview → Commit → Exact cache 재계측 / Cache 불완전 시 Full-resolution 자동 (Auto Update 기본 ON) |
| 검증 | 단위 200/200 · 브라우저 UAT 23/23 · `tsc --noEmit` · `vite build` |

최종 보고서: [`docs/FINAL-REPORT-WO-R2-POC-CORRECTION.md`](docs/FINAL-REPORT-WO-R2-POC-CORRECTION.md) ·
라이선스: [`docs/THIRD-PARTY-LICENSES.md`](docs/THIRD-PARTY-LICENSES.md) ·
성능: [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)

---

## R2 CAD PoC — CP1~CP3 (this branch)

- **Part-based CAD model** — LGP · LED Array(+개별 LED instance) · Reflector · 6 Optical Guard ·
  Imported CAD Part가 독립 Part(`parts[]`, Schema 1.2.0)이며, CAD B-Rep · Rendering Mesh ·
  Optical Intersection이 하나의 Geometry Revision을 참조합니다. 치수/Transform 변경만 revision을 올리고,
  광학 속성 변경은 Tessellation을 다시 하지 않습니다.
- **Native Part B-Rep** — OpenCascade WASM은 CAD 패널을 열 때 Worker에서 지연 로드되고, B-Rep은 커널에
  유지됩니다(STEP 재생성/재파싱 없음, `STEP write 0`).
- **Optical Guard** — 6면 Guard ON/OFF, 반사율·확산반사·흡수. Guard ON에서 총 광유출 −45.9 %(2,000 rays 실측),
  에너지 수지 1e-12 수준. Guard는 기본 OFF.
- **Impact Position Clipping** — 렌더 Segment는 실제 Impact에서 끝나고 무한 연장은 표시하지 않습니다.
  Detector 관측·물리 종료는 렌더 클리핑과 분리됩니다.
- **Interactive Detector** — Viewport Drag/Gizmo/Snap/숫자 입력, Drag 중에는 Trace Cache 재계측으로
  Heatmap·Profile 즉시 갱신(재추적 없음, 4.9 ms/위치).
- **Effective Serration** — 평면 입광부 수평각 ×2(60°→120°), 수직각 유지, 광파워 보존. Physical serration
  CAD Surface와는 동시 적용하지 않습니다.

자세한 실측·제약: [`docs/CAD-CP1-CP3.md`](docs/CAD-CP1-CP3.md) · CP0: [`docs/CAD-CP0-STEP-POC.md`](docs/CAD-CP0-STEP-POC.md)

## R2 CAD PoC — CP4~CP6 (this branch)

- **STEP Part / Assembly Import** — 신규 Part, 기존 Part 교체(ID·Optical Role 유지, Face Mapping 불가 시
  재지정 요구), Body 단위 Assembly 분리(Solid/Shell). 이름·단위·조립 구조는 STEP 교환문에서 best-effort 복원.
- **STEP Export** — Selected / 표시 중인 복수 Part / Complete Assembly, AP242 named assembly, B-Rep 기반,
  Virtual Detector·LED instance template 제외.
- **Optical Object Assignment** — Body/Face Optical Role, Imported LED Emitter Face(방향·파워), 광학 미할당
  Body는 임의 n/R 없이 시뮬레이션 제외.
- **GEISLI Hybrid Intersection** — 분석 Surface + Mesh/BVH 최근접 Impact, Fresnel/TIR/확산반사/흡수/재입사/
  Detector crossing, Imported LGP 입광면 자동 식별, Physical Surface와 Effective Serration 이중 적용 금지.
- **`.luminea.zip`** — `project.json` + `assembly.step` + `manifest.json`(Part ID ↔ CAD Body) + custom
  distributions. STEP 단독 Import와 archive Import 모두 지원.
- 실측: Native ↔ STEP 왕복 치수 오차 **0 mm**, 결합광 **Δ0 W**, 누설 **Δ1e-5 W**, Guard ON **−59.27 %**,
  Mixing **22.03 → 4.22 mm**, Detector **4.6 ms/위치**, 브라우저 10k rays Guided **4.092 W**.

자세한 실측·제약: [`docs/CAD-CP4-CP6.md`](docs/CAD-CP4-CP6.md) · 원본 수치
[`docs/r2-cp4-cp6-acceptance.json`](docs/r2-cp4-cp6-acceptance.json)

## RC2 highlights

- **4 Workspaces** — Design · Trace · Analysis · Sweep (하나의 Global Toolbar: Run/Cancel · Export · Theme).
  Workspace 전환은 프로젝트·결과를 초기화하거나 재실행하지 않습니다.
- **Design** Model Tree + 최대화 Viewport + 선택 시에만 열리는 Property Drawer.
- **Trace** Single/Fan/Distribution Context Controls, 광선 선택 시에만 Ray Inspector.
- **Analysis** 판단 KPI 4종(Coupling · Shading-edge Uniformity · Mixing Distance · Guided Power) +
  Detector Heatmap/Profile/Y-Profile/X-Charts, 상세 KPI는 접이식 영역.
- **Sweep** 1D/2D, Case별 Sampling Confidence, 유효 Case만 Ranking·Best Case.
- **물리 교정** PHY-FIX-01~06 + ADD-01~05 — Zero-power Bin 포함 Uniformity, LGP 내부 X-scan,
  Detector별 필터 격리, 독립 H/V 배광(Schema 1.1.0 + RC1 Migration), Entrance Fresnel Accounting,
  불투명 Shading 경계, 결과 수명주기(Revision + Config Hash + Run ID + Status).

검증: `npm test` 128 tests · `npm run e2e` 34/34 · `docs/PHYSICS-VERIFICATION.md`, `docs/RELEASE-NOTES.md`.

## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 95 physics / detector / sweep / schema tests
npm run build     # tsc --noEmit + vite build  →  dist/
npm run preview   # 정적 빌드 미리보기
npm run bench     # 10k / 100k / 1M 헤드리스 벤치마크 (vite-node)
npm run e2e       # Playwright/Chromium E2E (GitHub Pages subpath)
```

`npm run build` 산출물은 서버 없이 동작합니다. 외부 CDN·외부 API·COOP/COEP 헤더에 의존하지 않으며,
모든 라이브러리가 번들에 포함됩니다. 최초 로딩 이후 네트워크 연결이 필요 없습니다.

---

## 구현 범위 (P0 – P6)

### P0 — Foundation
- Vite + React + TypeScript + Three.js + Vitest 구성, `npm run build` / `npm test` 동작.
- Versioned Project JSON Schema (`schemaVersion` 1.0.0) — **§16 Default Demo Project** 값 그대로 반영
  (LGP 30×30×1.5 mm, n = 1.49, LED 5개, Pitch 5 mm, 발광 2×1 mm, Gap 0.2 mm, Shading 2 mm,
  Reflector Gap 0.05 mm, Reflectance 98 %, 10,000 rays, Lambertian).
- HD2Lab LUMINÉA 브랜딩: About 모달(`GEISLI Engine v1.0` · `Where Light Finds Its Path.` ·
  `Beyond Dimensions`), Soft Iris 라이트 / Navy & Lavender 다크 토큰, 순수 투명 파비콘 SVG/PNG,
  `og-image.png` 1200×630.

### P1 — WO-01 · WO-02
- **Geometry Kernel**: 직육면체 LGP(6개 고유 Surface ID) · LED Array(Point / Rectangular Area,
  Pitch · Offset · Tilt · Power) · Reflector(Length/Width/AirGap/Extension/Reflectance/Specular+Diffuse)
  · Shading Area(Reference / Physical).
- **Physics Core**: Non-sequential 3D ray tracing, Analytical plane intersection, Snell, 비편광 Fresnel,
  TIR(PMMA 42.16°), Specular/Lambertian reflection, Beer–Lambert, 결정론적 에너지 회계.
- **수치 안정성**: Self-intersection ε, 경계 고착(boundary sticking) 방지, Max Bounce,
  Min Power Threshold, 잔여 광속 집계, NaN/음수 파워 차단.
- **Ray Classification 9종** + 경로 태그(Direct / Reflector-assisted / Internal / TIR).

### P2 — WO-03 + 실행 가능한 3D Viewer
- **Single Ray Mode**: LED·θ·φ 선택 → 광선 경로, 구간 선택 시 Start/End · Surface ID ·
  입사/굴절/반사각 · Fresnel R/T · 입사/반사/투과/흡수 파워 · 상호작용 표시.
- **Fan Ray Mode**: Horizontal / Vertical / Combined 3D Fan, 각도별 색상.
- **LED Distribution Mode**: Lambertian · Generalized Lambertian(반치각·Cut-off 분리) · Uniform ·
  Custom CSV(`theta_deg,phi_deg,relative_intensity`) 임포트, 입체각 가중치·검증, 총 입력 광속 정규화.
- **3D Engineering Workbench Viewer**: Perspective/Orthographic, Top/Side/Front, Orbit·Pan·Zoom,
  LGP 투명도, Reflector·Ray 가시성, 6가지 광선 색상 모드, 광선 클릭 픽킹.

### P3 — WO-04 Virtual Detector · WO-05 Optical Analysis Workbench
- **Non-invasive Virtual Detector 4종**: YZ Plane(입광 거리별 단면) · XY Surface(상부 광유출) ·
  XZ Section(두께 방향) · Entrance(입광면). Detector는 광선 경로·에너지 수지에 영향을 주지 않습니다.
- **Detector Parameters**: Position · Detection Area · Grid Resolution(2…256 × 2…256) ·
  Crossing Direction(Forward / Backward / Net) · Ray Classification Filter · Source ID Filter ·
  고정 Heatmap 색상 범위.
- **Primary Detector**: `X = Shading Length` 자동 연동(차폐 길이 변경 시 함께 이동) + 수동 위치 변경.
  광량은 **Power(W) / Power Density(W/mm²)** 로만 표시하며 출광면 휘도(Luminance)로 표기하지 않습니다.
- **필수 KPI 전체**: Initial / Coupling / Guided Power, Detector Power Density,
  Min/Max Uniformity(ROI · Grid · Ray Count 기록), Hot Spot Ratio, CV,
  Optical Mixing Distance(사용자 Threshold · 연속 구간 조건 · 통계적 Noise 표시),
  Reflector-assisted Coupling(Direct와 중복 집계 없음), Top/Bottom/Side Leakage,
  Absorbed/Residual, Energy Balance Error.
- **시각화 8종**: 2D Detector Heatmap(고정 Colorbar 범위) · LED Pitch Line Profile ·
  Thickness Line Profile · Angular Distribution · X-position vs Uniformity ·
  X-position vs Guided Power · Optical Energy Budget · Ray Classification Distribution.

### P4 — WO-06 Parameter Sweep
- **Angular Sweep**: Horizontal θ · Vertical φ(단일 광선 빔 방향), Horizontal/Vertical Distribution
  Half-angle(LED 배광 반치각) — Start/End/Step.
- **Geometry Sweep**: LED Pitch · LED–LGP Air Gap · LED Z Offset · LGP Thickness · Shading Length ·
  Reflector Air Gap · Reflector Extension · Reflectance.
- **Sweep Analysis**: 1D/2D Sweep · Case Ranking · Multi-case Line Profile Overlay ·
  KPI Comparison Table · Parameter Heatmap · Best Case(목적함수 + 제약조건, 광효율/균일도 Trade-off) ·
  동일 입력 광속 정규화 · Sweep Progress/Cancel · CSV Export.

### P5 — WO-07~09 Workbench · Performance · Persistence
- **Layout**: 좌측 패널 폭 Resize / Collapse, 하단 패널 높이 Resize / Collapse.
- **Parameters**: 모든 신규 파라미터에 단위 · 유효 범위 · Tooltip 제공.
- **3D Viewport**: Section / Clipping View(X 평면 슬라이더), LGP · Reflector · Detector · Ray 가시성,
  Perspective/Orthographic, Top/Side/Front.
- **Simulation Preset**: Interactive 100–1,000 · Preview 10,000 · Standard 100,000 · Precision 1,000,000.
  실제 벤치마크로 지원 범위·처리량·취소·메모리·Seed 재현성을 확인했습니다.
- **Persistence**: Project JSON Import/Export(Schema Validation) + 브라우저 LocalStorage
  자동 저장/명시적 Snapshot 저장/복원.
- **Export**: Project JSON · LED Distribution CSV · Detector Map CSV · Line Profile CSV ·
  Sweep CSV · Analysis Chart PNG · 3D Viewport PNG.

### P6 — WO-10 Physics Verification & Release Candidate
- **PHY-01 ~ PHY-15 전체 Vitest 통과**(PHY-12 Detector Crossing 포함). Detector 관측값은 비흡수
  관측이므로 최종 에너지 수지에 중복 합산되지 않습니다.
- **Benchmark**: 10k / 100k / 1M 실측 시간·처리량·Heap.
- **GitHub Pages Subpath Build**: `npm run build` 산출물을 `/PKPilot0022/`에 서빙해 검증.
- **Playwright/Chromium E2E**: Light/Dark, Detector Heatmap, Mixing Distance, 1D/2D Sweep,
  Project Export/Import, Local Snapshot, Cancel, 콘솔 에러 0, 외부 호스트 요청 0 — **25/25 PASS**.
- **Docs**: `README.md`, `docs/PERFORMANCE.md`, `PHYSICS-VERIFICATION.md`, `RELEASE-NOTES.md`,
  `KNOWN-LIMITATIONS.md`, `GEISLI-ENGINE-API.md`, `PROJECT-SCHEMA.md`, `USER-GUIDE.md` 최신 실측치 반영.

---

## Architecture

```
src/
├── engine/            # GEISLI Engine v1.0 — React/Three.js 비의존 순수 TS
│   ├── types.ts       # Ray / Segment / Energy / TraceBuffer 계약
│   ├── vec3.ts        # 벡터·각도 유틸 (deg ↔ rad)
│   ├── constants.ts   # Surface ID, 재질, 수치 한계
│   ├── optics.ts      # Snell · Fresnel · TIR · Beer–Lambert · Lambertian
│   ├── geometry.ts    # Scene 빌더 + Analytical intersection
│   ├── project.ts     # Versioned Project JSON + Detector/Analysis 스키마 + 검증
│   ├── detector.ts    # Non-invasive Detector 누적기 + 가상 X-scan
│   ├── analysis.ts    # KPI · Uniformity · Mixing Distance · Line/Angular Profile
│   ├── sweep.ts       # 1D/2D Parameter Sweep · Ranking · CSV
│   ├── distribution.ts# 배광 모델 · 정규화 · CSV
│   ├── emission.ts    # 결정론적 방출 계획 · 팬 · PRNG
│   └── tracer.ts      # Non-sequential branching tracer + 에너지 회계
├── worker/            # trace.worker.ts — 대규모 연산/진행률/취소/Sweep
├── viewport/          # Workbench(Three.js) + React 래퍼
├── render/colors.ts   # 광선 색상 모드 · 범례
├── components/        # Header · Panels · AnalysisPanel · SweepPanel · charts · About
├── state/             # 상태 · Worker 클라이언트 · storage · exports
└── styles/            # HD2Lab 토큰 · 워크벤치 레이아웃
```

**의존성 규칙**: `src/engine/*`는 React · Three.js · DOM API를 import하지 않습니다(Vitest/Node에서 그대로
실행). 시각화 Geometry와 물리 Geometry는 동일한 `buildScene(project)` 결과를 공유합니다.

---

## Physics verification (요약)

`npm test` — **95 tests / 5 files**, 전체 통과. 상세 수치는
[docs/PHYSICS-VERIFICATION.md](docs/PHYSICS-VERIFICATION.md).

| Test | Result |
| --- | --- |
| PHY-01 Ray–Plane | 해석해 대비 오차 < 1e-12 |
| PHY-02 Ray–Box | 입광면 t = 0.2 mm, 최근접면 선택 확인 |
| PHY-03 Normal incidence | R = ((1−1.49)/(1+1.49))² = 0.038725 |
| PHY-04 Snell | 45° → 28.13° (asin(sin45/1.49)) 일치 |
| PHY-05 Fresnel split | R + T = 1 (0–89° 전 구간, 1e-14) |
| PHY-06 Critical angle | 42.15518° |
| PHY-07 TIR | 45° 내부 입사 → R = 1, T = 0 |
| PHY-08 Specular | 반사각 = 입사각 |
| PHY-09 Lambertian | E[cosθ] = 0.6667 ± (N=200k) |
| PHY-10 Beer–Lambert | exp(−αL) 일치 |
| PHY-11 Multi-bounce | \|dz\| 보존, 2t/\|dz\| 경로 일치 |
| PHY-12 Detector crossing | 단일 통과 1회 집계, 비침투(경로·에너지 불변), 수지 미합산, 필터·자동 위치 |
| PHY-13 Energy | 결정론 1e-12, 10k rays 1e-14 (요구 0.1 %) |
| PHY-14 Distribution | ∫I dΩ 정규화 = 1, 배광 무관 총 광속 5.000 W |
| PHY-15 Reproducibility | 동일 Seed → 바이트 단위 동일 버퍼 |

---

## Performance (실측)

환경: Linux x64, Node v20.18.1, 단일 코어, `vite-node`(JIT 워밍업 포함), Detector 계측 포함.
상세·재현 방법은 [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

| Preset | Rays | Elapsed | Throughput | Segments | Heap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Interactive | 1,000 | < 0.2 s | ~8k–15k/s | ~50k | < 20 MB |
| Preview | 10,000 | 1.3–1.4 s | 7.0k–7.9k rays/s | 504,299 | 19–35 MB |
| Standard | 100,000 | 8.03 s | 12,458 rays/s | 4,210,667 | 48 MB |
| Precision | 1,000,000 | 65.40 s | 15,289 rays/s | 33,331,897 | 332 MB |

- 렌더 버퍼는 연산 광선과 분리되어 10,000 ray 분량으로 샘플링됩니다(1M에서 stride 100).
- 취소는 Worker 청크(1,000–1,500 rays) 사이에서 처리되며, Sweep은 Case 사이에서 처리됩니다.

---

## Deployment

`vite.config.ts`의 `base: './'`로 GitHub Pages 하위 경로(`/<repo>/`)에서 그대로 동작합니다.
워크플로는 `docs/ci.yml.example`에 보관합니다. (조직 권한상 `.github/workflows/`는 저장소 생성 직후
푸시하지 않고, Pages 활성화 후 사용자가 등록합니다.)

E2E는 `scripts/e2e.py`가 `dist/`를 `test-site/PKPilot0022/`로 복사해 실제 GitHub Pages 하위 경로를
재현하고 Chromium으로 검증합니다(결과: `docs/e2e-results.txt`).

---

## Known limitations (요약)

- R1은 광추출 패턴·Diffuser·Prism Sheet가 없는 **이상적 평면 LGP**를 해석합니다. Top/Bottom 누설이
  거의 0이고 단면 누설이 큰 것은 정상이며, 이 결과를 실제 BLU 출광면 휘도 균일도로 해석하면 안 됩니다.
- Headline Uniformity는 **ROI 끝단 X 단면의 Y 프로파일**로 평가합니다. Primary Detector는 WO-04 §8.3에
  따라 Shading Length에 놓이므로 그 지점의 Min/Max는 광혼합이 덜 된 낮은 값입니다(별도 기록).
- 편광·분광·회절·표면 산란(BSDF)·광추출 패턴은 R1 제외 범위입니다.
- 1,000,000-ray Precision은 CPU에서 약 65초가 걸립니다(진행률·취소 지원).

전체 목록은 [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md).

---

## License / Credit

© 2026 HD2Lab. LUMINÉA / GEISLI Engine v2.0. Synthetic demo geometry는 개발 검증용이며 실제 제품
사양이 아닙니다. 제3자 구성요소(OpenCascade WASM LGPL-2.1-only · three/React MIT)의 고지와 교체 조건은
[`docs/THIRD-PARTY-LICENSES.md`](docs/THIRD-PARTY-LICENSES.md)를 참조하십시오.
