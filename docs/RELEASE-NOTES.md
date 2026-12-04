# Release Notes — LUMINÉA R2.1.0-poc.1

**Release date**: 2026-12-04
**Branch**: `feat/r21-extraction-optics`
**Base**: `fix/r2-poc-geometry-performance` @ `de69745a431b06ecd97b451a67b02f27812ac5bf` (PR #3)
**Work Order**: WO-R21-EXTRACTION-QA
**Engine**: GEISLI Engine v2.1
**Status**: PoC — PO UAT 대기. `main` 머지·정식 배포 금지(License Gate HOLD)

## Highlights

- **Extraction Pattern** — LGP 하부면의 Dot/Printed/Laser 패턴을 등가 광학 물성으로 모델링.
  None · Uniform · Linear · Nonlinear(γ) · Segmented · Custom CSV Map, Scattering Lambertian/Directional/Mixed,
  확률 1회 샘플링(가중치 중복 없음), Absorptance 회계, Shading Area 제외, Surface-local 좌표.
- **Output Optical Detector & Surface Output Analysis** — 상부면 6항 회계(Incident · Fresnel Reflected ·
  Transmitted · Re-entered · Net Output · Final Escaped), KPI 8종(Output η, Extraction η, Uniformity,
  Mean Power Density, CV, Hot Spot, End-face Leakage, Pattern Absorption), Heatmap · X/Y · Angular ·
  Pattern Map · Guided Power · X-region · Energy Budget 차트.
- **Interactive Output Detector** — LGP 상부 Air 영역의 `output-xy` Detector, 실제 Drag로 Z 이동,
  Preview → Exact cache 재계측(2,000/2,000 rays) / Full-resolution 자동.
- **Pattern Sweep** — 확률·γ·Pattern X·Absorptance 변수, Output η/U 목적, Min Output η/Power 제약,
  1D/2D, 유효성 미확보 Case Ranking 제외, CSV.
- **CP5 에너지 수지 교정** — Fast MC Russian Roulette 가중치를 원장에 기록해
  `initial + gained − killed − accounted = 0`(1e−14~1e−12) 항등식 확보. Sweep 유효성 오판(정상 Case 탈락)도 교정.
- **성능** — Extraction ON 2,000 **165 ms** / 10,000 **454 ms** / 100,000 **4,541 ms** (목표 500/2,000/10,000 ms).
  Detector preview 0.9~2.1 ms, Pattern preview 7.6~14 ms.
- **검증** — 단위 **231/231**, Browser UAT **53/53**(`/PKPilot0022/` subpath, Chromium), 외부 요청 0, console 0.
- 문서: [`R21-FINAL-QA.md`](R21-FINAL-QA.md) · [`R21-CP5-ENERGY-BALANCE.md`](R21-CP5-ENERGY-BALANCE.md) ·
  [`R21-CP1-CP4.md`](R21-CP1-CP4.md) · [`R21-PERFORMANCE.md`](R21-PERFORMANCE.md) · [`R21-QA-02-05.md`](R21-QA-02-05.md)

---

# Release Notes — LUMINÉA R2.0.0-poc.2

**Release date**: 2026-12-04
**Branch**: `fix/r2-poc-geometry-performance`
**Base**: `feat/r2-poc-cad` @ `0a4eab29e5f1224208831ca69073b8481de7b9e2`
**Work Order**: WO-R2-POC-CORRECTION
**Engine**: GEISLI Engine v2.0
**Status**: PoC — PO 승인 전 `main` 머지·정식 배포 금지

## Highlights

- **One Geometry** — LGP/Reflector/6 Guards의 광학면을 CAD B-Rep face에서 유도. 물리 부품은 CAD Kernel
  텍셀레이션 메시로 렌더(`data-mesh-source=kernel`), Box/Plane 렌더 경로 제거(Virtual Detector·Gizmo·
  Shading Reference 제외). Guard 내측면 = Solid Centre − 두께/2, Air Gap 두께 독립.
- **Realistic BLU** — 3개 프리셋(Open LGP / Entrance Shielded BLU / Edge Wrapped BLU). Demo 기본은
  Entrance Shielded BLU. Lower Guard↔Reflector 광학면 중복 없음. Optical Accounting 7항목 분리.
- **Fast Simulation** — `solver: deterministic | fast | auto`. 확률 Fresnel + Russian Roulette +
  무할당 SceneIndex + LGP slab. Guard ON 500 rays 19.259 s → **107.6 ms**.
- **Interactive Detector** — Drag Preview(60 ms throttle) → Commit → Exact cache 재계측, Cache 불완전 시
  Auto Update(기본 ON)로 Full-resolution 자동 재해석(Latest Request Wins). Coverage/Validity 표시.
- **Tessellation Quality** — Fast 0.2 / Standard 0.05 / Fine 0.01 mm + Advanced deflection. Part별
  Visibility와 Optical Enable 독립.
- **License** — `docs/THIRD-PARTY-LICENSES.md` (LGPL-2.1 WASM 교체 조건·고지, 대응 소스 UNVERIFIED).
- 검증: 단위 200/200, 브라우저 UAT 23/23, 외부 요청 0건, `docs/FINAL-REPORT-WO-R2-POC-CORRECTION.md`.

---

## R1.0.0-rc.2 record

**Release date**: 2026-12-03
**Branch**: `fix/r1-rc2-qualification`
**Base**: `feat/r1-optical-workbench` @ `0e2cf3f` (RC1)
**Work Order**: WO-R1-RC2 + ADDENDUM (Rev.1) ADD-01~05
**Engine**: GEISLI Engine v1.0
**Status**: Release Candidate — PO 승인 전 `main` 머지·정식 배포 금지

---

## R2 CAD PoC (CP1~CP6) — `feat/r2-poc-cad`

- **CP4** STEP Part/Assembly Import(신규 Part · 기존 Part 교체 · Body 분리)와 Selected/Visible/Complete
  Assembly Export(AP242, named assembly, Virtual Detector 제외).
- **CP5** Body/Face Optical Role, Imported LED Emitter Face, Mesh/BVH Hybrid Intersection
  (Fresnel · TIR · 확산반사 · 흡수 · 재입사 · Detector crossing), 미할당 Body 제외, Physical Surface와
  Effective Serration 이중 적용 금지.
- **CP6** `.luminea.zip`(project.json + assembly.step + manifest + custom distributions)과 §15 12단계 실증.
- 스키마 1.3.0 (`cadSources`, `cad.faceMapping`, `faceRoles`, `emitters`), 1.0.0~1.2.0 자동 마이그레이션.
- 실측: Native ↔ STEP 왕복 치수 오차 0 mm · 결합광 Δ0 W · 누설 Δ1e-5 W · Guard ON −59.27 % ·
  Serration ×2 · Mixing 22.03→4.22 mm · Detector 4.6 ms/위치 · 브라우저 10k rays Guided 4.092 W.
- 상세: `docs/CAD-CP4-CP6.md`, 원본 수치 `docs/r2-cp4-cp6-acceptance.json`.

---

## Highlights (RC2)

- **4 Workspaces** — Design · Trace · Analysis · Sweep, with one global toolbar (Run / Cancel / Export /
  Theme). Workspace switching never resets the project or re-runs the solver.
- **Design Master–Detail** — Model Tree (232 px) + maximised 3D Viewport + Property Drawer that opens only
  for the selected object (tree ↔ viewport ↔ drawer selection sync, Esc closes and restores the viewport).
- **Trace Context Controls** — Single / Fan / Distribution controls are mutually exclusive; Ray Inspector
  appears only when a ray or segment is selected; view controls moved inside the viewport.
- **Analysis KPI band** — Coupling Efficiency · Shading-edge Uniformity · Mixing Distance · Guided Power.
  The former 13-KPI block moved to a collapsible detail area; shading-edge and ROI-end uniformity are
  separate quantities.
- **Sweep Workspace** — 1D/2D, per-case sampling confidence, Best Case/Ranking restricted to valid physics.
- **물리 교정 PHY-FIX-01~06 + ADD-01~05** — 아래 상세. 회귀 PHY-01~15 유지, 신규 128 tests 전부 통과.
- **정적 배포** — subpath E2E 34/34, 외부 요청 0, 콘솔 에러 0. 성능 10k 1.40 s / 100k 9.24 s /
  1M 71.8 s (RC1 대비 +10~15 %, 원인은 §Performance).

---

## Physics corrections (Release Blocker)

| 항목 | 내용 |
| --- | --- |
| PHY-FIX-01 / ADD-02 | ROI **전체** bin으로 Uniformity 평가. Zero-power Bin 제외 금지 → `[100,100,0,0,100,100,0,0]` = **0 %**. 전 구간 0이면 유효 수치 없음. Uniformity와 Sampling Confidence(Zero-hit ratio · ESS · Noise · Convergence) 분리 |
| PHY-FIX-02 | LGP Internal X-scan — LGP 내부 전파 Segment만 Guided Power로 계측, 외부 Air Path는 `externalForward/Backward`로 분리. Forward/Backward/Net 각각 보존 |
| PHY-FIX-03 / ADD-01 | Detector별 Source · Classification · Crossing Direction 필터 독립 적용(RC1 전역 필터 버그 제거). 최종 광선 분류만 사용. 전체 Ray Path는 요청 시에만 보관 |
| PHY-FIX-04 / ADD-04 | `horizontalHalfAngleDeg` · `verticalHalfAngleDeg` · `horizontalCutoffDeg` · `verticalCutoffDeg` 독립 정의, 3D 입체각 정규화. 1D/2D Sweep 상호 덮어쓰기 방지. RC1 Schema 마이그레이션 + 경고 |
| PHY-FIX-05 | Entrance Fresnel Accounting — Incident / Reflected / Transmitted / First-entry / Re-entry 분리. Coupling은 최초 입광 기준. Air 1.0 → PMMA 1.49 수직입사 R 0.038725 W / T 0.961275 W |
| PHY-FIX-06 | Shading 경계 `reference` / `absorbing` / `reflecting` — 불투명 경계 투과 0, A + R = 1, 에너지 보존 |
| ADD-03 | Result Lifecycle — Project Revision + Config Hash + Run ID + Status, Trace/Sweep 독립 보관, 지연·이전 Run 메시지 폐기 |
| ADD-05 | REF-01~05 해석해 대조 (docs/PHYSICS-VERIFICATION.md §RC2) |

---

# Appendix — RC1 release notes (LUMINÉA R1.0.0-rc.1)

**Release date**: 2026-12-02
**Branch**: `feat/r1-optical-workbench`
**Scope**: P0 Foundation · P1 WO-01–02 · P2 WO-03 · **P3 WO-04–05 · P4 WO-06 · P5 WO-07–09 · P6 WO-10**
**Engine**: GEISLI Engine v1.0
**Status**: Release Candidate (Main merge / formal release는 PO 승인 이후)

---

## Highlights

- 브라우저에서 실제 광선 전파를 즉시 확인하는 **3D Engineering Workbench**.
- **Non-invasive Virtual Detector 4종 + Optical Analysis Workbench** — Heatmap, 8종 차트, 13개 필수 KPI.
- **1D/2D Parameter Sweep** — Case Ranking, KPI 비교표, Parameter Heatmap, Best Case, CSV.
- **정적 배포 RC** — GitHub Pages subpath E2E 25/25, 외부 호스트 요청 0, 콘솔 에러 0.
- **PHY-01 ~ PHY-15 전체 통과** — Detector 통과 광량을 에너지 수지에 중복 합산하지 않음을 검증.
- 실측 성능: 10k **1.27 s**, 100k **8.03 s**, 1M **65.4 s** (Detector 계측 포함, CPU).

---

## P3 — WO-04 · WO-05

### Added
- **Virtual Detector 4종**: YZ Plane, XY Surface, XZ Section, Entrance. 모두 Non-invasive.
- Detector 파라미터: Position · Area · Grid(2…256) · Crossing Direction(Forward/Backward/Net) ·
  Ray Classification Filter · Source ID Filter · 고정 Colorbar 범위.
- **Primary Detector**: `X = Shading Length` 자동 연동 + 수동 이동. Power/Power Density만 표기.
- **KPI**: Initial/Coupling/Guided Power, Detector Power Density, Min/Max Uniformity(ROI·Grid·Ray Count),
  Hot Spot Ratio, CV, Optical Mixing Distance(Threshold·연속 구간·Noise), Reflector-assisted Coupling,
  Top/Bottom/Side Leakage, Absorbed/Residual, Energy Balance Error.
- **X-scan**: 32 station × 40 Y bin 가상 단면으로 Mixing Distance와 X-profile 계산.
- **시각화 8종**: 2D Heatmap(고정 범위) · LED Pitch Profile · Thickness Profile · Angular Distribution ·
  X-Uniformity · X-Guided Power · Energy Budget · Ray Classification.
- Detector Map CSV · Line Profile CSV · KPI CSV · Heatmap PNG · 차트 PNG Export.

### Fixed (P3 개발 중)
- X-scan station index 계산에서 `ceil` 경계 오류로 첫 station(x = 0.25 mm)의 forward 유량이 누락되던
  문제 수정 → station 중심 기준 half-open 구간으로 변경.
- Detector 계측 시 Segment마다 배열을 할당해 100k에서 2.3× 느려지던 문제를 TypedArray/스칼라 접근으로
  최적화(2.1× → 1.7×).
- Uniformity가 빈 셀/역방향 유량 때문에 0으로 고정되던 문제 수정 → YZ 단면은 Y-column forward flux로
  평가하고, Headline Uniformity는 ROI 끝단 X 단면에서 계산.

## P4 — WO-06

### Added
- **Angular Sweep**: θ · φ(단일 광선 빔 방향), Distribution Half-angle H/V.
- **Geometry Sweep**: Pitch · Air Gap · LED Z Offset · Thickness · Shading Length ·
  Reflector Air Gap/Extension · Reflectance.
- **Analysis**: 1D/2D · Case Ranking · Multi-case Line Profile Overlay · KPI Comparison Table ·
  Parameter Heatmap · Best Case(목적함수·제약조건·Trade-off) · 동일 입력 광속 정규화 ·
  Progress/Cancel · Sweep CSV.
- `balanced` 목적함수: Uniformity 35 % · Efficiency 25 % · Guided Power 20 % · Mixing 20 %.

## P5 — WO-07~09

### Added
- 좌측 패널 폭 Resize / Collapse, 하단 패널 높이 Resize / Collapse.
- 3D Viewport **Section/Clipping View**(X 슬라이더), LGP · Reflector · Detector · Ray 가시성.
- Detector · Analysis 섹션: 모든 파라미터 단위·유효범위·Tooltip.
- Simulation Preset 4종 + 실측 처리량/시간 표기.
- Project JSON Import/Export(Schema Validation) + LocalStorage 자동 저장·Snapshot 저장/복원.
- LED Distribution CSV · Detector Map CSV · Line Profile CSV · Sweep CSV · 분석 차트 PNG · Viewport PNG.

### Fixed (P5)
- 하단 패널이 접힐 때 Grid row가 고정 높이로 남던 문제 → `--bottom-h`를 38 px로 전환.
- 좌측 패널 폭이 미디어 쿼리에 덮이던 문제 → `--left-w` 변수 기반으로 통일.
- Sweep 결과 테이블이 flex 축소로 사라지던 문제 → `flex: 0 0 auto`.

## P6 — WO-10

### Added
- **PHY-12 Detector Crossing** 포함 PHY-01~15 테스트(총 95 tests / 5 files).
- `scripts/benchmark.ts`: 10k/100k/1M + JSON/표 출력, Detector 계측 포함.
- `scripts/e2e.py`: GitHub Pages subpath, Light/Dark, Heatmap, Mixing, 1D/2D Sweep, Export/Import,
  Local Snapshot, Cancel, 외부 요청/콘솔 에러 — 25 checks.
- Docs: README · PERFORMANCE · PHYSICS-VERIFICATION · RELEASE-NOTES · KNOWN-LIMITATIONS ·
  GEISLI-ENGINE-API · PROJECT-SCHEMA · USER-GUIDE.

---

## Verification

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` | 통과 |
| `npm test` | **95 / 95 통과** (5 files) |
| `npm run build` | 성공 (JS ~799 kB / gzip ~222 kB, worker ~44 kB) |
| GitHub Pages subpath E2E | **24 / 24 PASS**, 외부 요청 0, 콘솔 에러 0 |
| 10,000-ray 에너지 수지 | 상대 오차 −1.155e-14 |
| 100,000-ray 에너지 수지 | 상대 오차 −4.688e-12 |
| Benchmark | 10k 1.27 s / 100k 8.03 s / 1M 65.40 s (Detector 포함) |
| 스크린샷 | Light/Dark Analysis, Section, 1D/2D Sweep, Rays Dark |

---

## Known Limitations

[docs/KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) 참조. 요약:

- R1은 광추출 패턴·Diffuser·Prism Sheet가 없는 이상적 평면 LGP → Top/Bottom 누설 ≈ 0, 단면 누설 지배.
- Headline Uniformity는 ROI 끝단 X 단면 기준이며, Primary Detector(Shading Length) 값과 다릅니다.
- 편광·분광·회절·표면 산란(BSDF) 없음.
- Precision 1M은 CPU에서 약 65초.
- 실제 GPU/Safari/Firefox/iOS 실기기 E2E는 미수행(Chromium SwiftShader).

## Upgrade Notes

- Schema `1.0.0` 유지. P3에서 `detectors`, `analysis` 확장 필드, `savedCases` 타입이 추가되었으며
  기존 파일은 기본값으로 보정됩니다(append-only).
- LocalStorage 키: `luminea.autosave.v1`, `luminea.library.v1`, `luminea.left-width`,
  `luminea.bottom-tab`, `luminea.bottom-height`, `luminea.left-panel`.

## Next (PO 승인 후)

- Main merge 및 정식 R1.0.0 Release, GitHub Pages 배포.
- R2: Entry Microstructure / Serration / Lens.
