# LUMINÉA R2.1 — CP1~CP4 구현 문서 (WO-R21-EXTRACTION-QA)

- 제품: LUMINÉA · 엔진: GEISLI Engine v2.1 · 릴리스: R2.1.0-poc.1
- Base: `fix/r2-poc-geometry-performance` @ `de69745a431b06ecd97b451a67b02f27812ac5bf` (PR #3)
- Target: `feat/r21-extraction-optics`
- 범위: CP1 Extraction Physics/Schema · CP2 Pattern Generator/UI · CP3 Output Detector/Analysis · CP4 Sweep/Integrated Demo

---

## 1. CP1 — Extraction Physics / Schema (WP-01, QA-01)

### 1.1 Effective Extraction Model

실제 Dot/Printed/Laser Pattern을 CAD 조각으로 만들지 않고 LGP 하부면의 광학 물성으로 다룹니다.

```
P_ext = extractionProbability(x, y)          0 ≤ P_ext ≤ 1
Incident = Scattered + Absorbed              (Pattern Absorptance 기본 0)
```

- `src/engine/extraction.ts` 가 유일한 확률 함수 `evaluatePattern()` 을 제공합니다. Tracer, 2D Preview,
  Sweep, QA 스크립트가 모두 이 함수를 호출하므로 화면과 물리가 갈라질 수 없습니다.
- 좌표계: LGP Local Coordinate — X = 입광면(0) → 끝단(L), Y = LED Pitch 축(중심 0, −W/2…+W/2),
  Z = 두께 축. LGP Part가 이동/회전하면 `extractionFrame()` 이 Frame을 함께 회전시켜 Pattern이
  표면을 따라갑니다.
- Pattern Surface: LGP Bottom Surface (Native). STEP-imported LGP는 하향 법선(`n.z < −0.5`)을
  자동 식별해 같은 모델을 적용합니다.

### 1.2 Pattern Types

| Type | 식 |
| --- | --- |
| None | P = 0 |
| Uniform | P = P₀ |
| Linear Gradient | P = P_start + (P_end − P_start)·u, u = (x − x_start)/(x_end − x_start) |
| Nonlinear Gradient | P = P_start + (P_end − P_start)·u^γ |
| Segmented | X 구간별 독립 확률 (중복/역전 구간 검증) |
| Custom Map | CSV 2D Map · Bilinear Interpolation · Normalization |

### 1.3 Scattering Models

| Model | 동작 |
| --- | --- |
| Lambertian (기본) | 내부 법선 기준 Cosine-weighted 반구 샘플 |
| Directional | 내부 법선에서 `directionalAngleDeg` 만큼 기운 Cone (Azimuth 설정) |
| Mixed | (1 − diffuse) Specular + diffuse Cosine 혼합 |

산란 후 방향은 정규화되고 기존 GEISLI Tracer로 계속 추적됩니다. Pattern 충돌이 곧 출광을 의미하지
않습니다 — 상부 TIR, Reflector, Guard, 재입광 경로가 그대로 유지됩니다.

### 1.4 Power / Probability Policy

- Fast Monte Carlo: `rng < P_ext` 로 상호작용을 **한 번만** 샘플링하고 Ray는 Power를 유지합니다
  (확률 × 가중치 중복 금지).
- Deterministic Solver도 동일한 Lobe를 샘플링하며, Fresnel 분기만 전부 추적한다는 점이 다릅니다.
  두 Solver의 광학 KPI는 2,000~20,000 ray에서 2 % 이내로 일치합니다(기존 회귀 테스트 유지).
- Pattern Absorptance A: 상호작용 시 `Incident·A` 를 `absorbed`/`patternAbsorbed` 로 계상,
  나머지 `Incident·(1−A)` 가 산란됩니다.

### 1.5 Schema (append-only)

`ProjectFile.extraction: ExtractionConfig` 추가 (기존 필드/버전 유지, 미존재 시 비활성 기본값으로 마이그레이션):

```ts
enabled, mode('none'|'effective'|'physical-cad'), patternType,
uniformProbability, startProbability, endProbability, startX, endX, autoStart,
gamma, segments[], map{columns,rows,values,xMin..yMax,flipX,flipY,rotationDeg,normalized},
scattering, directionalAngleDeg, directionalAzimuthDeg, mixedDiffuseRatio,
absorptance, excludeShading, targetSurface, targetFaceId
```

`DetectorType` 에 `output-xy` 추가. `EnergyReport` 에 `output`(6항 회계)·`extraction`(패턴 회계)·
`endFaceLeakage` 추가.

### 1.6 EXT-PHY-01 … 18

`tests/extraction-physics.test.ts` — 18 테스트 (아래 표는 실제 검증 내용).

| ID | 검증 |
| --- | --- |
| 01 | Extraction OFF == 기존 엔진 (에너지/세그먼트 동일) |
| 02 | P_ext = 0 → 상호작용 0, 기준 결과 동일 |
| 03 | P_ext = 1 → 모든 유효 Hit에서 산란 |
| 04 | Lambertian Cosine 법칙 (E[cosθ]=2/3, θ<30° 비율, 단위벡터) |
| 05 | Surface Local Coordinate (이동/회전 LGP에서도 동일 P) |
| 06 | Pattern Absorption 회계 (scattered/absorbed = (1−A)/A) |
| 07 | Energy Conservation (Incident = Scattered + Absorbed, 전체 수지) |
| 08 | Shading Area 제외 / 해제 옵션 |
| 09 | Linear Gradient 계산 |
| 10 | Nonlinear Gradient (γ) 계산 |
| 11 | Custom Map Bilinear Interpolation + Normalization |
| 12 | Serration / Extraction 독립 적용 |
| 13 | Physical CAD Pattern 중복 방지 |
| 14 | Top Surface TIR은 출광으로 계상하지 않음 |
| 15 | Output Fresnel Transmission Accounting (R + T = I) |
| 16 | Re-entry 중복 계측 방지 (net = T − re-entry) |
| 17 | Output Uniformity / Zero-bin / Sampling Confidence |
| 18 | Seed 재현성 (동일 Seed 동일 결과, 다른 Seed 상이) |

---

## 2. CP2 — Pattern Generator / UI (WP-02, WP-03, WP-04)

- Object Tree: `LGP → Bottom Surface · Extraction Pattern` 선택 시 Property Drawer.
- Basic: Extraction ON/OFF · Pattern Type · Start/End(또는 Uniform) 확률 · Pattern Region(X) ·
  Shading 자동 연동 · P_ext 미리보기 32×8.
- Advanced: γ · Scattering Model · Pattern Absorptance · Directional Angle/Azimuth · Mixed 비율 ·
  Segmented 구간 CRUD(+검증) · Custom Map CSV Import(정규화/플립/회전 옵션) · Shading 제외 · Pattern Mode.
- Presets: Propagation Only / Serration Only / Uniform Extraction / Gradient Extraction /
  Serration + Gradient Extraction (동일 LED Power·Ray·Seed).
- Pattern Visualization: `None` / `Dot Preview`(InstancedMesh) / `Probability Heatmap`(DataTexture).
  전용 Group에만 존재하며 `userData.object` 가 없어 Pick/광학 Intersection/STEP Export에 참여하지 않습니다.
- STEP Export는 기본 LGP 형상만 내보내고 Pattern/광학 속성은 Project JSON·`.luminea.zip` 에 보존됩니다
  (기존 아카이브가 `project.json` 을 그대로 저장).

---

## 3. CP3 — Output Detector / Analysis (WP-05, WP-06)

### 3.1 Output Surface Accounting (6항)

```
Incident at Top        상부면 내부 입사
Fresnel Reflected      TIR 포함 반사 (출광 아님)
Transmitted            실제 투과 (Fresnel T)
Re-entered             외부 → LGP 재입광 (출광 아님)
Net Surface Output     Transmitted − Re-entered
Final Escaped          최종적으로 상부로 빠져나간 광량
```

Fast Solver는 경계 결과를 샘플링하므로 가중치 기준으로 계상합니다(R+T=I 항등 유지).

### 3.2 KPI

| KPI | 정의 |
| --- | --- |
| Output Efficiency | Net Surface Output / LED Input Power |
| Extraction Efficiency | Net Surface Output / First-entry Coupled Power |
| Output Uniformity | ROI 2D Min/Max (Zero-bin 포함, 전량 0이면 N/A) |
| Output Uniformity (Y column) | ROI를 X로 적분한 LED Pitch 프로파일 Min/Max — BLU 설계 지표 |
| Mean Power Density | ROI Output Power / ROI Area (W/mm²) |
| Output CV / Hot Spot Ratio | σ/μ · max/mean |
| End-face Leakage | LGP 끝단으로 최종 누설된 광량 |
| Pattern Absorption | Pattern에서 흡수된 광량 |

Analysis Workspace 상단 `[Internal Propagation] [Surface Output]` 탭으로 분리했고, Surface Output에는
2D Heatmap · X Profile · Y Profile · Angular H/V · Extraction Probability Map · Guided Power vs X ·
Output Power per X-region · Optical Energy Budget · Thickness Profile 9종 차트를 제공합니다.

### 3.3 Output XY Detector

`output-xy` 타입: LGP 상부면 + 0.1 mm Air, 자동 크기(L × W), 60×60 기본 Grid, Forward Flux 기본.
기존 Interactive Detector(Z Drag · Cache Preview · Auto Update)를 그대로 사용합니다.

---

## 4. CP4 — Sweep / Integrated Demo (WP-07, WP-08, QA-02, QA-05)

- Sweep 변수: Start/End/Uniform Probability, γ, Pattern Start/End X, Pattern Absorptance.
- Objective: Output Uniformity / Output Efficiency 추가.
- Constraint: Min Output Efficiency · Min Output Power — 균일도만 높고 광량이 극단적으로 낮은 Case를
  Best Case에서 제외. Insufficient Sampling Case는 기존대로 제외.
- Integrated BLU Demo 기본값: 30×30×1.5 mm · n 1.49 · LED 5 @ 5 mm · Shading 2 mm · Reflector 98 %
  · Entrance Shielded BLU · Linear Gradient 5 %→35 % · Fast Monte Carlo · Internal(YZ, Shading edge) +
  Output(XY, top air) Detector.
- QA-02/QA-05 실행: `npx vite-node scripts/r21-qa.ts` → `docs/R21-QA-02-05.md`, `docs/r21-qa.json`.

---

## 5. 검증 결과 (로컬)

| 항목 | 결과 |
| --- | --- |
| `npx tsc --noEmit` | 통과 |
| `vitest run` | 17 files / **218 tests** (기존 200 + EXT-PHY 18) |
| `npm run build` | 통과 (dist 940 kB JS / 54 kB CSS) |
| Browser smoke (Chromium, dist) | Console/Page Error 0, Surface Output KPI·Accounting 렌더 확인 |

---

## 6. 알려진 한계 / 후속 (CP5~CP7)

1. ~~**Effective Serration + Fast MC 에너지 수지**: 5 W 입력에서 상대 오차 −1.1e−5 (2,000 rays)~~ —
   **CP5에서 교정 완료.** 원인은 Russian Roulette 가중치(생존 시 1/p)가 원장에 기록되지 않은 회계
   누락이었고, 물리 보존은 정확했습니다(교정 후 2.1e−14). 상세: `docs/R21-CP5-ENERGY-BALANCE.md`.
2. **Output 2D Uniformity**: 60×60 Grid에서 Zero-bin 정책상 2,000~100,000 rays에서도 0 %로 표시되고
   Sampling Confidence가 `insufficient`로 나옵니다. 계약상 올바른 표시이며, 설계 비교에는
   Y-column Uniformity를 함께 사용합니다(별도 지표로 명시).
3. **Angular Filter**: Output Detector의 각도 필터는 이번 범위에서 미구현(기존 Detector 공통).
4. **Microstructure 정확도**: Dot Depth/BSDF/파장/편광/회절은 모델링하지 않습니다(§20 Scope Exclusion).
5. **STEP Imported LGP의 상부 Output Accounting**: 현재 Analytic LGP 상부면 이벤트만 6항으로
   계상하며, Imported LGP의 상부 이벤트는 `Final Escaped`(topLeakage)로 보고됩니다.
6. **기존 테스트 계약 변경 1건**: Demo가 Extraction Pattern을 포함하면서 STEP Round-trip KPI 비교
   (`r2poc2-geometry-solver.test.ts`)의 400 rays가 Monte Carlo 분산(약 7 %)에 지배되어, 동일한 5 %
   Gate를 유지한 채 Ray 수만 2,000으로 올렸습니다(기대값 완화 없음, 주석에 사유 명시).
