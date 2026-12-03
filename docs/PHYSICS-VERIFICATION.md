# Physics Verification & QA — GEISLI Engine v1.0 / LUMINÉA R1.0.0-rc.2

실행: `npm test` (Vitest, Node) — **128 tests / 7 files / all passing**.
E2E: `npm run e2e` (Playwright/Chromium, GitHub Pages subpath) — **34/34 PASS**.

| 파일 | 범위 |
| --- | --- |
| `tests/phy-geometry-optics.test.ts` | PHY-01 ~ PHY-08, PHY-11, 데모 sanity |
| `tests/phy-distribution-energy.test.ts` | PHY-09, PHY-10, PHY-13 ~ PHY-15 |
| `tests/phy-detector-analysis.test.ts` | **PHY-12**, Detector 비침투성·필터·자동 위치, WO-05 KPI |
| `tests/sweep.test.ts` | WO-06 1D/2D Sweep, Ranking, 광속 정규화, 취소, CSV |
| `tests/project-geometry.test.ts` | WO-01 Geometry Kernel, P0/P3 Schema |
| `tests/rc2-physics.test.ts` | **PHY-FIX-01~06 · ADD-01~04** (RC2) |
| `tests/rc2-reference.test.ts` | **ADD-05 REF-01~05** 해석해 대조 (RC2) |

---

## Mandatory physics tests

| Test | 검증 내용 | 기준 | 측정 결과 |
| --- | --- | --- | --- |
| **PHY-01** | Ray–Plane Intersection | 해석해 | t = 4.25 mm, point z = 0.75 mm (오차 < 1e-12), 평행·bounds 밖 → null |
| **PHY-02** | Ray–Box Intersection | 최근접면 | LED → 입광면 t = 0.200 mm, 내부 ray → 상면 t = 0.750 mm, 끝단 t = 29.000 mm |
| **PHY-03** | Normal Incidence | `((n₁−n₂)/(n₁+n₂))²` | R = 0.0387251819, T = 0.9612748181 |
| **PHY-04** | Snell Refraction | `asin(sinθ/n)` | 45° → **28.331246°**, 30° 내부 → **48.159099°** |
| **PHY-05** | Fresnel Energy Split | R + T = 1 | 0–89° 전 구간 max 오차 < 1e-14, Brewster 56.3°에서 r_p = 0 |
| **PHY-06** | Critical Angle | `asin(1/1.49)` | **42.15518425°** (≈ 42.16°) |
| **PHY-07** | Total Internal Reflection | θ > θ_c → R = 1 | 45° 내부: R = 1.000000, T = 0, refracted = null / 40°: T > 0 |
| **PHY-08** | Specular Reflection | 반사각 = 입사각 | 45° → 45°, 방향벡터 단위길이 유지 |
| **PHY-09** | Lambertian Distribution | E[cosθ] = 2/3, 30° 내 25 % | 200,000 샘플: 0.6667 ± 0.002, 30° 내 0.250 ± 0.005 |
| **PHY-10** | Beer–Lambert | `exp(−αL)` | α=0.01, L=10 → 0.904837418 (1e-12) |
| **PHY-11** | Multi-bounce Propagation | \|dz\| 보존 · 2t/\|dz\| | φ=30°: \|dz\| = 0.335620, 전 구간 t/\|dz\| = 4.470000 mm 일치 |
| **PHY-12** | **Detector Crossing** | 1회 통과 1회 집계 · 비침투 · 수지 미합산 | 아래 상세 |
| **PHY-13** | Energy Conservation | 1e-6 (결정론) / 0.1 % (일반) | 결정론 **1e-12**, 10,000 rays **−1.155e-14** |
| **PHY-14** | Angular Distribution Normalization | ∫I_norm dΩ = 1 | Lambertian ∫I dΩ = π, Uniform = 2π, 정규화 오차 < 1e-3, 배광 무관 총 광속 5.000000 W |
| **PHY-15** | Random Seed Reproducibility | 동일 Seed 동일 결과 | positions 버퍼 바이트 일치, 단독 trace ≡ 배치 trace |

### PHY-12 — Detector Crossing 상세

| 검증 | 테스트 | 결과 |
| --- | --- | --- |
| Forward 통과 1회 집계 | `records every forward crossing exactly once per detector cell` | X = 10 mm를 지나는 축방향 광선 forwardCount = 1, power > 0.5 W |
| Forward / Backward 분리 | `separates forward and backward crossings` | 양방향 광선에서 forward > 0, backward > 0, 각각의 count 기록 |
| 비침투성 (경로·에너지 불변) | `is non-invasive: it never changes the ray path or the energy budget` | Detector 유/무 동일: coupled, leakage, balance, segments 완전 일치 |
| 에너지 수지 미합산 | `does not add observed detector flux to the energy balance` | Detector flux > 0 이지만 `accounted = initial` (1e-9) 유지 |
| Entrance Detector | `reports the entrance-plane incident flux...` | 입사면 관측 유량 ≥ 결합 광속, Fresnel 손실(2–3 %) 범위 |
| Source / Classification Filter | `applies the source-ID and classification filters` | LED 필터 시 부분집합, 존재하지 않는 분류 필터 시 0 |
| Primary 자동 위치 | `resolves the primary detector at X = shading length automatically` | Shading 6.5 mm → Detector X = 6.5 mm |

**정책**: Detector를 통과한 광량은 **비흡수성 관측값**이므로 최종 에너지 수지에 합산하지 않습니다.
Forward/Backward는 Detector 법선(+normal) 방향 기준이며, `net = forward − backward`입니다.
Ray Classification Filter는 **광선 종료 시 결정된 최종 분류**를 기준으로 적용됩니다.

---

## WO-05 KPI 정의

| KPI | 정의 |
| --- | --- |
| Initial Optical Power | LED 배열 총 입력 광속 `powerPerLed × count` (W) |
| Coupling Efficiency | 입광면(X = 0)을 투과한 광속 / Initial |
| Direct / Reflector-assisted | 입광 시점까지 반사판 반사를 1회 이상 거쳤는지로 **상호 배타** 분할. 합 = Coupled |
| Guided Power at Detector | Detector 통과 유량 (Crossing Mode: forward/backward/net) |
| Detector Power Density | Guided Power / Detector 면적 (W/mm²) — **휘도 아님** |
| Min/Max Uniformity | ROI 끝단 X 단면의 Y 프로파일에서 min/max. 빈 bin 제외, ROI·bins·Ray Count 기록 |
| CV | 해당 분포의 표준편차 / 평균 |
| Hot Spot Ratio | 최대 / 평균 |
| Optical Mixing Distance | X-scan에서 Min/Max Uniformity가 사용자 Threshold를 `mixingConsecutive` station 연속 만족하는 최초 X. 통계적 Noise(1/√rays) 표시 |
| Top/Bottom/Side Leakage | LGP 상면·하면·측면/끝단으로 빠져나간 광속 |
| Absorbed / Residual | 매질·반사판·차폐 흡수 / Min-power 이하·종료 잔여 광속 |
| Energy Balance Error | `(Initial − Accounted) / Initial` |

- **Uniformity 기준면**: Primary Detector는 WO-04 §8.3에 따라 `X = Shading Length`에 자동 배치됩니다.
  이 지점은 광혼합이 아직 진행 중이므로, Headline Uniformity는 **ROI 끝단 X 단면의 Y 프로파일**로
  평가하고, Detector 자체의 Min/Max는 `detectorUniformity`로 별도 기록합니다.
- **Reflector-assisted Coupling 중복 방지**: `coupledDirectPower + coupledReflectorPower = coupledPower`
  를 테스트로 확인합니다.
- 모든 값은 광학 Power/Power Density이며 BLU 출광면 Luminance가 아닙니다.

---

## RC2 — Reference cases (ADD-05)

`npx vite-node scripts/rc2-report.ts`로 재생성합니다.

| Case | 항목 | 해석해 / 기준 | GEISLI 결과 | 허용오차 | 판정 |
| --- | --- | --- | --- | --- | --- |
| REF-01 | Air 1.0 → PMMA 1.49 수직 입사 R | 0.038725182 | 0.038725182 W | rel. 1e-4 | ✅ |
| REF-01 | Transmitted T | 0.961274818 | 0.961274818 W | rel. 1e-4 | ✅ |
| REF-02 | 45° 입사 굴절각 | 28.331246° | 28.331246° | ±0.01° | ✅ |
| REF-02 | 동일 면 Fresnel R | 0.048844951 | 0.048844951 | 1e-9 | ✅ |
| REF-03 | 임계각 (n=1.49) | 42.155184° | 42.155184° | ±0.01° | ✅ |
| REF-03 | φ=40° 광선 TIR | 다중 반사 | 48 TIR segments, 최소 입사 64.44°, R = 1 | — | ✅ |
| REF-04 | 반사판 無 / 有 결합효율 | 증가 | 87.311 % → 88.400 % (2,500 rays) | > 0 | ✅ |
| REF-04 | Reflector-assisted power | > 0 | 0.0544 W (분리 집계) | — | ✅ |
| REF-05 | 기하학적 최초 중첩 거리 | 1.443 mm ((p/2)/tan60°) | — | — | 기준값 |
| REF-05 | 50 % 혼합 거리 (100k) | ≥ 1.443 mm, ≤ 12× | **9.84 mm** | 구간 | ✅ |
| REF-05 | 75 % 혼합 거리 (100k) | — | **18.28 mm** (confidence high) | — | ✅ |

REF-05의 기하학적 값은 두 LED 상이 처음 겹치는 거리이며, 실제 min/max 50 % 도달 거리는 그보다
뒤입니다(약 6.8×). 해석해가 아닌 공학적 기준값이므로 허용 구간으로 판정합니다.

---

## RC2 — Default Demo 측정값

`seed 20261202`, 기본 프로젝트(30 × 30 × 1.5 mm PMMA, 5 LED @ 5 mm, R 98 % 반사판).

| 항목 | 10,000 rays (Preview) | 100,000 rays (Standard) |
| --- | --- | --- |
| Initial / Coupled | 5.0000 / 4.3614 W | 5.0000 / 4.3747 W |
| Coupling Efficiency | 87.227 % | 87.495 % |
| Entrance Reflected / Transmitted | 0.3531 / 4.3614 W | 0.3537 / 4.3747 W |
| Guided Power @ primary | 4.0914 W | 4.1045 W |
| Uniformity (Shading edge) | 0.39 % | 0.49 % |
| Uniformity (ROI end) | 71.39 % | 90.13 % |
| Zero-hit bin ratio · ESS | 0.0 % · 39.8 | 0.0 % · 40.0 |
| Half-run Convergence Δ | −0.0565 | −0.0103 |
| Mixing Distance (U ≥ 0.75) | `insufficient-sampling` | **18.28 mm** (`achieved`) |
| Energy balance (relative) | −1.47e-14 | −9.67e-13 |
| Elapsed (Node, 1 core) | 1.45 s | 9.86 s |

### 해석 노트 (RC2)

- **ROI-end Uniformity 71 % → 90 %** 차이는 표본 수렴의 결과입니다. 10k에서는 half-run 대비 5.7 pp
  차이가 나 Confidence가 `insufficient`로 내려가고, Mixing Distance는 PASS로 확정되지 않습니다.
  Precision(100k 이상)에서 18.28 mm로 수렴합니다.
- **Shading-edge Uniformity 0.4 %**는 정상입니다. Primary Detector가 X = 2 mm(차폐 끝단)에 있어 LED
  사이가 아직 어둡고, Zero-power/저광량 bin을 제외하지 않기 때문입니다. 두 Uniformity는 서로 다른
  KPI로 분리 보고됩니다.
- 결합 효율 87.2 %는 LED가 반구로 방출하는 광 중 1.5 mm 입광면에 도달하는 비율과 Fresnel 반사
  (수직 3.87 %, 경사에서 증가)를 반영합니다. `re-entry`는 Coupling에 중복 합산되지 않습니다.
- Top/Bottom 누설이 0에 가까운 것은 정상입니다(내부 각도 ≤ 42.16° → 상·하면 TIR). R1은 광추출
  패턴을 제외하므로 결합된 광은 단면(Side)으로 빠져나갑니다.

---

## 수치 안정성 시나리오

| 시나리오 | 결과 |
| --- | --- |
| TIR 경계 고착 (동일 면 무한 재충돌) | branch별 방향 오프셋으로 0건 (최초 구현에서 발견·수정) |
| Max bounce 도달 | `terminated`로 집계, 예산 폐쇄 |
| Min power 이하 branch | `residual`로 집계, 예산 폐쇄 |
| Reflector 흡수 (R = 0.5) | `absorbed` 증가, 상대 오차 < 1e-9 |
| Physical Shading 흡수 (absorbing) | `absorbed` 증가, 투과 0, 상대 오차 < 1e-9 |
| Shading 반사 (reflecting, R = 0.9) | `absorbed` = 1 − R, 상대 오차 < 1e-9 |
| Bulk absorption OFF | 항등식 유지 |
| Detector 4종 활성 | 경로·에너지 불변, Detector 유량은 수지 미합산 |

---

## Acceptance criteria (WO-10 §14.2)

| 기준 | 결과 |
| --- | --- |
| 단순 결정론적 에너지 수지 상대 오차 ≤ 1e-6 | ✅ 1e-12 |
| 일반 시뮬레이션 에너지 수지 상대 오차 ≤ 0.1 % | ✅ 1e-14 (10k), 4.7e-12 (100k) |
| 종료·미추적 잔여 광속 포함 | ✅ terminated + residual 집계 |
| 동일 Seed 재현성 | ✅ 바이트 단위 일치 |
| Simulation Cancel 정상 동작 | ✅ E2E: 100k 취소 후 UI idle 복귀 |
| 반복 Simulation 메모리 증가 없음 | ✅ Worker 결과 교체·Transferable, E2E 반복 실행 |
| 외부 API Request 없음 | ✅ E2E 외부 호스트 요청 0 |
| GitHub Pages Subpath 정상 동작 | ✅ `/PKPilot0022/` 34/34 |
| 실제 GitHub Pages 환경 필수 E2E | ✅ Chromium(SwiftShader) subpath 재현 |

---

## E2E 결과 (요약)

`docs/e2e-results.txt` 참조 — **34/34 PASS**

- App boots from `/PKPilot0022/` · 3D canvas · Default project
- 4 Workspaces · Property Drawer open/close · stale marking on geometry change
- Detector heatmap draw · Mixing Distance · Uniformity split (edge / ROI end) · Sampling confidence
- Entrance Fresnel accounting · Energy balance
- Detector selector · Detector visibility · Section/clipping slider
- Light/Dark theme
- 1D Sweep ranking (3 cases) · per-case confidence · Sweep CSV (validity columns) · 2D heatmap (9 cases)
- Project JSON export/import (detectors + analysis preserved)
- Local snapshot save/restore
- Repeated 10k simulations: heap growth 0.0 MB (bounded)
- Simulation cancel returns to idle
- No external host requests · No HTTP errors · No console errors

---

## Reproducibility

- `mixSeed(seed, globalRayIndex, bounce, branch)` 구조로 **트레이스 순서·청크 크기·Worker 분할과
  무관**하게 동일 결과를 냅니다.
- Ray Inspector는 선택된 광선을 동일 Seed로 재추적하므로, 분포 시뮬레이션 결과와 정확히 일치합니다.
- Sweep은 모든 Case에 동일 Seed·동일 Ray Count·동일 총 입력 광속을 적용합니다.
- UI `Random seed`를 바꾸면 배광 샘플링과 확산 반사가 모두 달라집니다.
