# Optical Physics Specification — GEISLI Engine v1.0

## 1. Coordinate system

우수 좌표계. 모든 길이는 mm, 엔진 내부 각도는 radian입니다.

| 축 | 정의 |
| --- | --- |
| X | LED → LGP 내부로 향하는 입광 방향. 입광면은 **X = 0**, LED는 **X < 0** |
| Y | LED Array · Pitch 방향 |
| Z | LGP 두께 방향 (상면 +t/2, 하면 −t/2) |

수평각 θ, 수직각 φ로 방향벡터를 정의합니다.

```
dx = cos(φ) · cos(θ)
dy = cos(φ) · sin(θ)
dz = sin(φ)
```

UI는 degree, 엔진은 radian. 입사각·굴절각·반사각은 **모두 면의 법선 기준**으로 표기합니다.

---

## 2. Ray–surface intersection

유한 사각 평면 (origin **p₀**, 단위 법선 **n**, 직교 축 **u**, **v**, 범위 [u₀,u₁]×[v₀,v₁]):

```
denom = d · n
t = (p₀ − o) · n / denom
hit  ⟺  t > ε  ∧  u₀ ≤ (o + t d − p₀)·u ≤ u₁  ∧  v₀ ≤ …·v ≤ v₁
```

장면의 모든 surface 중 가장 작은 t를 선택합니다. LGP 여섯 면, Reflector 평면, Physical Shading
흡수면이 후보입니다.

---

## 3. Snell's law

입사측 법선 **n**_f (광선과 마주보도록 정렬), `cosθᵢ = −d·n_f`, `η = n₁/n₂`:

```
sin²θₜ = η² (1 − cos²θᵢ)
cosθₜ = √(1 − sin²θₜ)
t = η d + (η cosθᵢ − cosθₜ) n_f
```

`sin²θₜ ≥ 1`이면 전반사입니다.

---

## 4. Fresnel (unpolarised)

```
r_s = (n₁cosθᵢ − n₂cosθₜ) / (n₁cosθᵢ + n₂cosθₜ)
r_p = (n₂cosθᵢ − n₁cosθₜ) / (n₂cosθᵢ + n₁cosθₜ)
R = (r_s² + r_p²) / 2
T = 1 − R
```

- 수직 입사: `R = ((n₁−n₂)/(n₁+n₂))²` → PMMA/공기 3.8725 %
- 편광 해석은 R1 범위에서 제외합니다.

---

## 5. Total Internal Reflection

임계각 `θ_c = asin(n₂/n₁)` (n₁ > n₂). PMMA(n=1.49) → 공기(1.0):

```
θ_c = 42.15518°  (≈ 42.16°)
```

θᵢ ≥ θ_c 에서 R = 1, T = 0.

---

## 6. Reflection models

- **Specular**: `r = d − 2(d·n)n`
- **Lambertian**: 반사 법선 기준 cosine-weighted hemisphere 샘플
  (`u₁,u₂ ~ U[0,1)`: `r = (√u₁ cos2πu₂, √u₁ sin2πu₂, √(1−u₁))`)
- **Reflector**: `R_total = reflectance`,
  `specular = R_total × specularRatio`, `diffuse = R_total × (1 − specularRatio)`,
  `absorbed = 1 − R_total`

---

## 7. Beer–Lambert

LGP 내부 전파 거리 L에 대해

```
P(L) = P₀ · exp(−α L)
```

α는 `materials.lgp.absorptionCoefficient` [1/mm]. 흡수된 광속은 `energy.absorbed`에 집계합니다.

---

## 8. Energy conservation

모든 상호작용은 다음을 보존합니다.

```
P_in = P_reflected + P_transmitted + P_absorbed
P_final = P_initial − ΣP_absorbed − ΣP_leaked − ΣP_residual
```

branch가 Min-power Threshold 미만이면 추적하지 않고 `residual`에 기록합니다. 따라서
`initial = top + bottom + side + absorbed + terminated + residual` 항등식이 성립합니다.
측정: 결정론 테스트 1e-12, 10,000-ray Monte Carlo 1.2e-12 (요구 1e-6 / 0.1 %).

---

## 9. Numerical stability

| 위험 | 대책 |
| --- | --- |
| Self-intersection | 상호작용 후 새 진행 방향으로 `ε = 1e-7 mm` 전진 |
| Boundary sticking | 매 branch가 자신의 방향으로 오프셋 → 동일 면 재충돌 차단 |
| Infinite bounce | `maxBounces` (기본 128) + segment guard |
| Invalid normal | Surface 정의 시 단위 벡터 고정 |
| NaN / Infinity | 벡터 유틸에서 0 벡터·비유한값 방어, 파워 게이트 |
| Negative power | Fresnel/반사 계수를 [0,1]로 clamp |
| Uncontrolled branching | branch 파워 게이트 + 잔여 회계 |

---

## 10. Ray classification

경로 이력(tags)과 최종 상태(classification)를 구분해 기록합니다.

| 분류 | 정의 |
| --- | --- |
| Direct Coupling | 입광면에서 직접 결합했고 반사판을 거치지 않음 |
| Reflector-assisted Coupling | 반사판 반사를 거쳐 LGP에 결합 |
| Internal Reflection | LGP 내부 Fresnel 반사를 가진 경로 |
| Total Internal Reflection | TIR이 발생한 경로 |
| Top Leakage | 상면으로 누설 |
| Bottom Leakage | 하면으로 누설 |
| Side Leakage | 측면·단면·입광면 역방향 누설 |
| Absorbed | 차폐면·반사판·체적 흡수로 소멸 |
| Terminated | Max bounce / 파워 임계로 종료 |

**R1 해석의 핵심**: 이상적인 평면 LGP에서 입광면으로 결합된 광은 내부 각도가 최대 42.16°로
제한되므로 상·하면 법선 기준 입사각이 항상 47.8° 이상이 되어 **전반사**합니다. 따라서 추출 패턴이
없는 R1 데모에서는 Top/Bottom 누설이 거의 0이고 대부분이 단면(Side)으로 빠져나갑니다. 이는 결함이
아니라 R1 범위의 물리적 귀결이며, 실제 BLU 휘도 균일도로 과대 해석해서는 안 됩니다.

---

## 11. Detector (P3 예정)

Detector는 P3(WO-04)에서 구현합니다. 스키마에는 `detectors: []` 슬롯만 예약되어 있으며, 통과 광량은
비흡수성 관측값이므로 최종 에너지 수지에 중복 합산하지 않는 정책을 사용할 예정입니다.

---

## 12. Virtual Detector (P3)

Detector는 장면의 Surface 목록에 포함되지 않는 **관측 전용 사각 평면**입니다. 따라서 교차 계산은
광선 전파에 영향을 주지 않고, 흡수·반사 에너지도 발생시키지 않습니다.

```
법선 축 a, 위치 p, in-plane 축 u/v, 범위 [u0,u1]×[v0,v1]

segment A → B:
  if A[a] < p ≤ B[a]  → forward crossing (+normal)
  if A[a] > p ≥ B[a]  → backward crossing (−normal)
  t = (p − A[a]) / (B[a] − A[a])
  u = A[u] + t(B[u] − A[u]),  v = A[v] + t(B[v] − A[v])
  hit ⟺ u0 ≤ u ≤ u1 ∧ v0 ≤ v ≤ v1
```

- 교차 파워는 Segment 시작 파워에 Beer–Lambert 감쇠 `exp(−α·L·t)`를 적용합니다.
- Cell index는 `iv·nu + iu`이며, 격자 경계는 마지막 셀로 클램프합니다.
- 광선별 교차는 최종 분류가 결정된 뒤 Classification/Source Filter를 적용해 커밋합니다.
- **관측 유량은 에너지 수지에 포함하지 않습니다.** `initial = Σ(leakage + absorbed + terminated + residual)`
  는 Detector 유무와 무관하게 성립합니다.

### X-scan
`xScanStations`개의 가상 평면을 X 방향으로 배치하고, 각 평면의 Y bin에 forward/backward 유량을
누적합니다. `GuidedPower(X) = Σ forward − Σ backward`, `Uniformity(X) = min/max(forward bins)`입니다.
X-scan은 Mixing Distance·X-profile의 원천입니다.

**RC2 (PHY-FIX-02)** — X-scan은 **LGP 내부 전파 Segment만** 계측합니다. 매질이 `lgp`이고 교차점이
`|Y| ≤ W/2, |Z| ≤ T/2` 안에 있을 때만 guided flux로 기록하며, 그 밖의 X 방향 진행은
`externalForward / externalBackward`에 따로 누적되어 Guided Power·Mixing Distance에 영향을 주지
않습니다. Forward / Backward / Net은 각각 보존됩니다.

---

## 13. KPI 정의 (P3)

| KPI | 수식 |
| --- | --- |
| Coupling Efficiency | `Σ T_entrance / Σ P_input` |
| Direct Coupling | 입광 시점까지 반사판 반사가 없는 결합 광속 |
| Reflector-assisted | 입광 시점까지 반사판 반사를 ≥1회 거친 결합 광속 (Direct와 배타) |
| Guided Power | `Detector.forward − Detector.backward` (crossing mode에 따름) |
| Power Density | `Guided Power / Detector Area` [W/mm²] |
| Uniformity (min/max) | ROI **전체** bin forward 유량 `min / max` (Zero-power Bin 포함, RC2) |
| CV | `σ / μ` of 그 분포 |
| Hot Spot Ratio | `max / μ` |
| Mixing Distance | `min{ X : U(X') ≥ threshold for N consecutive stations }` |
| Energy Balance Error | `(Initial − Accounted) / Initial` |

- Uniformity는 **광학 Power Density 분포**이며, BLU 출광면 Luminance가 아닙니다.
- Primary Detector는 `X = Shading Length`에 자동 배치됩니다(WO-04 §8.3). 이 위치의 Uniformity는
  광혼합이 진행 중인 값이며, Headline Uniformity는 ROI 끝단 단면에서 평가합니다.
- 통계적 Noise는 `1/√(rays per cell)`로 표시하며, Mixing Distance 판정에 미치는 영향을 함께 보여줍니다.
- **RC2**: Zero-power Bin은 평가에서 제외하지 않습니다(§15.2). Sampling 부족은 Uniformity와 별도로
  Confidence로 보고하며, Confidence가 확보되지 않으면 Mixing Distance는 PASS로 확정되지 않습니다(§15.3).

---

## 14. Parameter Sweep (WO-06)

- 모든 Case는 **동일한 총 입력 광속**(`powerPerLed × LED count`)과 **동일 Ray Count / Seed**를 사용합니다.
- `θ`/`φ` Case는 지정 각도로 고정하고 수직 방향을 균일 fan으로 펼친 단일 광선 빔입니다.
- `halfH`/`halfV` Case는 Generalized Lambertian 반치각을 바꾸며, 총 광속은 배광과 무관하게 유지됩니다.
- Case Ranking은 사용자 목적함수와 제약조건으로 결정됩니다.
  `balanced = 0.35·U + 0.25·η + 0.2·(P/Pmax) + 0.2·(1 − mixing/maxMixing)`.


---

## 15. RC2 교정 (WO-R1-RC2 §6 · ADDENDUM Rev.1)

### 15.1 배광 모델 — 독립 H/V (PHY-FIX-04 / ADD-04)

RC1의 단일 반치각 + 축 선택 모델을 **수평·수직 독립** 모델로 확장했습니다.

```
f_H(θ) = cos^m_H(θ)   (|θ| < cutoff_H, 그 밖은 0)
f_V(φ) = cos^m_V(φ)   (|φ| < cutoff_V, 그 밖은 0)

m = 1                                   (Lambertian)
m = ln(0.5) / ln(cos(half-angle))       (Generalized Lambertian)
m = 0                                   (Uniform)

I(θ, φ) = f_H(θ) · f_V(φ)               [W/sr, 정규화 전]
∫∫ I(θ, φ) cosφ dφ dθ = Z                (반구 입체각 적분)
I_norm(θ, φ) = I(θ, φ) / Z
```

- 광원의 총 광속은 `powerPerLed × count`로 고정이며 배광 형상과 무관합니다. 즉 H ±60°/V ±30°와
  H ±30°/V ±60°는 **같은 입력 광속**으로 서로 다른 3D 분포를 만듭니다.
- Sampling은 축별 inverse-CDF로 분리합니다: `θ ~ f_H(θ)`, `φ ~ f_V(φ)·cosφ` (CDF 0.25° 격자).
- RC1 파일은 §PROJECT-SCHEMA 마이그레이션에 따라 `axis` → H/V로 변환됩니다. RC1 단일축 의미를
  보존하기 위해 `axis: horizontal/vertical`은 반대 축에 90° 컷오프를 부여합니다.
- 1D Sweep(`halfH`)은 `horizontalHalfAngleDeg`만, `halfV`는 `verticalHalfAngleDeg`만 수정합니다.
  2D Sweep에서 두 축을 동시에 돌려도 서로의 값을 덮어쓰지 않습니다.

### 15.2 Uniformity 평가 (PHY-FIX-01 / ADD-02)

평가 ROI를 먼저 확정한 뒤, ROI **안의 모든 bin**을 사용합니다.

```
U = min(P_b) / max(P_b),   b ∈ ROI의 모든 bin (Zero-power Bin 포함)
```

| 입력 Y-profile | RC1 (제외 정책) | RC2 |
| --- | --- | --- |
| `[100, 100, 0, 0, 100, 100, 0, 0]` | 100 % (오답) | **0 %** |
| `[0, 0, 0, 0]` | — | Uniformity `null` (유효 수치 없음) |

- Zero-power는 **물리적 결과**이며 Sampling 부족과 구분합니다. Sampling 상태는 Confidence로만
  보고합니다.
- Shading-edge Uniformity(Primary Detector, X = Shading Length)와 ROI-end Uniformity는 서로 다른
  KPI로 분리 표기하며 하나의 값으로 혼용하지 않습니다.

### 15.3 Sampling Confidence (ADD-02)

동일 ROI에서 다음을 계산합니다.

```
zero-hit ratio      = zeroBins / bins
유효표본수 (Kish)    = (Σw)² / Σw²           (w = bin 파워)
상대 Noise          = 1 / √(rays per bin)
수렴성 (Convergence) = U(교차 half-sample) − U(full run)
```

| 조건 | Confidence |
| --- | --- |
| ROI 전체 파워 0 | `no-power` (Uniformity 없음) |
| 유효표본수 < `minEffectiveSamples`, 또는 zero-hit > `maxZeroHitRatio`, 또는 Noise > `maxRelNoise`, 또는 \|Convergence\| > `maxConvergenceDelta` | `insufficient` |
| 위 조건 모두 통과 | `high` |

- Convergence는 연속 chunk가 아니라 **교차(interleaved) half-sample**로 계산합니다. Emission plan이
  LED별로 광선을 묶기 때문에 단순 절반 분할은 서로 다른 LED를 비교하게 됩니다.
- `insufficient`이면 Mixing Distance는 `achieved`가 될 수 없고(`insufficient-sampling`), Sweep의
  Best Case·Ranking에서도 제외됩니다.

### 15.4 Detector Filter 격리 (PHY-FIX-03 / ADD-01)

- Source ID · Ray Classification · Crossing Direction 필터는 **Detector마다 독립**으로 적용됩니다.
  한 Detector의 필터가 다른 Detector의 누적을 막지 않습니다 (RC1의 전역 `sourceAllowed` 제거).
- Classification 필터는 **최초 발사 광선의 최종 분류**만 사용합니다. Branch별 중간 분류를 최종 분류로
  혼용하지 않습니다.
- Crossing Direction은 저장된 forward/backward 누적에서 재계산되므로 재해석 없이 전환할 수 있습니다.
  Source/Classification 필터는 누적 시점에 적용되므로 변경 시 Project Config Hash가 달라져 결과가
  `STALE`이 되고 재해석이 필요합니다.
- 전체 Ray Path는 `collectPaths`(Ray Inspector) 요청 시에만 보관하며, 일반 시뮬레이션은 경로를
  무제한 저장하지 않습니다.

### 15.5 Entrance Fresnel Accounting (PHY-FIX-05)

입광면 X = 0에서 다음을 분리 기록합니다.

| 항목 | 의미 |
| --- | --- |
| `entrance.incident` | 입광면에 도달한 광량 (Fresnel 이전) |
| `entrance.reflected` | Fresnel 반사로 되돌아간 광량 |
| `entrance.transmitted` | 계면을 실제로 통과한 광량 |
| `entrance.firstEntry` | 광선이 **처음** LGP로 들어온 광량 — Coupling Efficiency 기준 |
| `entrance.reEntry` | LGP를 떠난 뒤 재입광한 광량 (Coupling에 중복 합산하지 않음) |

```
Coupling Efficiency = Σ entrance.firstEntry / Σ P_input
entrance.reflected + entrance.transmitted = entrance.incident
```

Entrance Detector는 입사 광량이 아니라 **Fresnel Transmitted Power**를 계측합니다.

**REF-01 검증** — Air n=1.0 → PMMA n=1.49, 수직 입사, 1.0 W:

| 항목 | 해석해 | GEISLI |
| --- | --- | --- |
| Reflected | 0.038725 W | 0.038725 W |
| Transmitted | 0.961275 W | 0.961275 W |

### 15.6 Shading 경계의 광학적 의미 (PHY-FIX-06)

| Mode | Absorptance | Reflectance | Transmittance | 동작 |
| --- | --- | --- | --- | --- |
| `reference` | – | – | – | 광학 상호작용 없음 (장면에 흡수면을 만들지 않음) |
| `absorbing` | A | 1 − A | **0** | A 흡수, 나머지는 내부로 정반사 |
| `reflecting` | 1 − R | R | **0** | R 반사, 나머지는 흡수 |

- 불투명 경계에서 잔여 광량이 기존 진행 방향으로 임의 투과하지 않습니다.
- 항상 `A + R = 1`이므로 Energy Conservation이 성립합니다.
- RC1의 `physical` 모드는 `absorbing`으로 마이그레이션됩니다.

### 15.7 Result Lifecycle (ADD-03)

모든 결과는 `Project Revision + Configuration Hash + Run ID + Result Status`로 식별합니다.

- Configuration Hash는 물리 입력(Geometry · Material · Source · Distribution · Reflector · Shading ·
  Detector 구성/필터 · Simulation · Analysis)의 정규화 JSON에 대한 FNV-1a 해시입니다. 프로젝트 이름
  변경은 해시를 바꾸지 않습니다.
- 결과 상태: `current` · `stale`(해시 또는 Revision 불일치) · `cancelled` · `failed`.
- Trace / Distribution Simulation / Sweep 결과는 각각 독립 보관하며 서로 덮어쓰지 않습니다.
- Worker는 요청의 Run ID를 응답에 그대로 에코하고, 메인 스레드는 현재 Run ID와 다른 응답을 폐기합니다.
  Cancel 이후 도착한 지연 메시지가 최신 결과를 덮어쓸 수 없습니다.

---

## 16. Effective Extraction Pattern (R2.1 / GEISLI v2.1)

### 16.1 정의

LGP 하부면의 Dot/Printed/Laser Pattern을 등가 광학 물성으로 다룹니다. 실제 Dot Geometry를 생성하지
않습니다(§20 Scope Exclusion).

```
P_ext(x, y) ∈ [0, 1]        LGP Local Coordinate (X 입광면 0 → L, Y 중심 0 ± W/2)
Incident = Scattered + Absorbed
```

- Pattern Surface: LGP Bottom Surface. STEP-imported LGP는 하향 법선 Face를 자동 식별합니다.
- P_ext는 **유효 산란 상호작용 확률**이며 최종 출광 효율과 같지 않습니다.
- Pattern Absorptance 기본값 0 (Advanced에서 조절).

### 16.2 확률과 가중치

| Solver | 처리 |
| --- | --- |
| Fast Monte Carlo | `rng < P_ext` 로 상호작용을 한 번 샘플링, Ray는 Power 유지 |
| Deterministic | 동일하게 Lobe를 샘플링하고 Fresnel 분기만 전부 추적 |

확률 선택과 Power Weight를 동시에 적용하지 않습니다. Pattern 상호작용으로 광량이 생성되지 않으며,
산란된 광선은 내부로 진행해 Snell/Fresnel/TIR/Reflector/Guard 연산을 그대로 받습니다.

### 16.3 산란 모델

- Lambertian (기본): 내부 법선 기준 Cosine-weighted 반구. E[cosθ] = 2/3.
- Directional: 내부 법선에서 정해진 각도·방위의 Cone.
- Mixed: (1 − diffuse) Specular + diffuse Cosine. 단일 방향 샘플로 분기 폭증을 막습니다.

### 16.4 Pattern 종류

`None` · `Uniform` · `Linear Gradient` · `Nonlinear Gradient(u^γ)` · `Segmented` · `Custom Map(CSV,
Bilinear, Normalization)`. Shading Area는 기본 제외(`x < shadingLength ⇒ P_ext = 0`)이며 해제할 수
있습니다. Pattern Start는 Shading Length에 자동 연동하거나 수동 지정합니다.

### 16.5 Output Surface Accounting

```
Incident(Top) = Fresnel Reflected(TIR 포함) + Transmitted          (결정론)
Net Surface Output = Transmitted − Re-entered
Final Escaped = 상부로 최종 이탈한 광량
Output Efficiency = Net Surface Output / LED Input Power
Extraction Efficiency = Net Surface Output / First-entry Coupled Power
```

TIR은 출광량이 아니며, 재입광 광량은 최종 출광량에 중복 산입하지 않습니다. 모든 지표는 Radiometric
(W, W/mm², %) 이며 Photometric Calibration 없이 cd/m²로 표기하지 않습니다.

### 16.6 Physical CAD Pattern

`Pattern Mode = Physical CAD` 이면 해당 Surface에서 Effective Extraction을 적용하지 않습니다(중복
적용 금지). Effective Pattern은 CAD Geometry를 변경하지 않으므로 STEP Export에는 기본 LGP 형상만
포함되고 확률 Map과 광학 속성은 Project JSON / `.luminea.zip` 에 저장됩니다.
