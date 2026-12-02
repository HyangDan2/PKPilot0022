# Release Notes — LUMINÉA R1.0.0-rc.1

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
