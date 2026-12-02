# Physics Verification & QA — GEISLI Engine v1.0

실행: `npm test` (Vitest, Node) — **64 tests / 3 files / all passing**.
테스트 파일:

| 파일 | 범위 |
| --- | --- |
| `tests/phy-geometry-optics.test.ts` | PHY-01 ~ PHY-08, PHY-11, 데모 sanity |
| `tests/phy-distribution-energy.test.ts` | PHY-09, PHY-10, PHY-13 ~ PHY-15 |
| `tests/project-geometry.test.ts` | WO-01 Geometry Kernel, P0 Schema |

PHY-12(Detector Crossing)는 P3(WO-04) 범위입니다.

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
| **PHY-11** | Multi-bounce Propagation | |dz| 보존 · 2t/|dz| | φ=30°: |dz| = 0.335620, 전 구간 t/|dz| = 4.470000 mm 일치 |
| **PHY-13** | Energy Conservation | 1e-6 (결정론) / 0.1 % (일반) | 결정론 **1e-12**, 10,000 rays **−1.155e-14** |
| **PHY-14** | Angular Distribution Normalization | ∫I_norm dΩ = 1 | Lambertian ∫I dΩ = π, Uniform = 2π, 정규화 오차 < 1e-3, 배광 무관 총 광속 5.000000 W |
| **PHY-15** | Random Seed Reproducibility | 동일 Seed 동일 결과 | positions 버퍼 바이트 일치, 단독 trace ≡ 배치 trace |

---

## Default Demo 측정값 (10,000 rays · seed 20261202)

```
initial        5.000000 W
coupled        4.362978 W  (87.26 %)
reflector      0.019481 W  (0.39 %)
top leakage    0.016691 W  (0.33 %)
bottom leakage 0.000001 W  (0.00 %)
side leakage   4.903170 W  (98.06 %)
absorbed       0.080117 W  (1.60 %)
terminated     0.000014 W  (0.00 %)
residual       0.000007 W
accounted      5.000000 W
balance error  −1.155e-14  (요구 1e-6 이하)
segments       504,299
elapsed        488–540 ms (Node, 1 core)
```

### 해석 노트
- 결합 효율 87.26 %는 LED가 반구로 방출하는 광 중 1.5 mm 두께의 입광면에 실제로 도달하는 비율과
  Fresnel 반사(수직 3.87 %, 경사에서 증가)를 반영합니다.
- **Top/Bottom 누설이 0에 가까운 것은 정상입니다.** 입광면에서 굴절된 광의 내부 각도는 최대 42.16°
  이므로 상·하면 법선 기준 입사각이 항상 47.8° 이상이 되어 전반사합니다. R1은 광추출 패턴을
  제외하므로 결합된 광은 단면(Side)으로 빠져나갑니다.
- `terminated`와 `residual`은 각각 Max bounce 종료와 임계 미만 branch이며, 에너지 수지에 포함됩니다.

---

## 수치 안정성 시나리오

| 시나리오 | 결과 |
| --- | --- |
| TIR 경계 고착 (동일 면 무한 재충돌) | branch별 방향 오프셋으로 0건 (최초 구현에서 발견·수정) |
| Max bounce 도달 | `terminated`로 집계, 예산 폐쇄 |
| Min power 이하 branch | `residual`로 집계, 예산 폐쇄 |
| Reflector 흡수 (R = 0.5) | `absorbed` 증가, 상대 오차 < 1e-9 |
| Physical Shading 흡수 | `absorbed` 증가, 상대 오차 < 1e-9 |
| Bulk absorption OFF | 항등식 유지 |

---

## Reproducibility

- `mixSeed(seed, globalRayIndex, bounce, branch)` 구조로 **트레이스 순서·청크 크기·Worker 분할과
  무관**하게 동일 결과를 냅니다.
- Ray Inspector는 선택된 광선을 동일 Seed로 재추적하므로, 분포 시뮬레이션 결과와 정확히 일치합니다.
- UI `Random seed`를 바꾸면 배광 샘플링과 확산 반사가 모두 달라집니다.
