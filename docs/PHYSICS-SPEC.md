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

---

## 13. KPI 정의 (P3)

| KPI | 수식 |
| --- | --- |
| Coupling Efficiency | `Σ T_entrance / Σ P_input` |
| Direct Coupling | 입광 시점까지 반사판 반사가 없는 결합 광속 |
| Reflector-assisted | 입광 시점까지 반사판 반사를 ≥1회 거친 결합 광속 (Direct와 배타) |
| Guided Power | `Detector.forward − Detector.backward` (crossing mode에 따름) |
| Power Density | `Guided Power / Detector Area` [W/mm²] |
| Uniformity (min/max) | ROI 끝단 station의 Y bin forward 유량 `min / max` |
| CV | `σ / μ` of 그 분포 |
| Hot Spot Ratio | `max / μ` |
| Mixing Distance | `min{ X : U(X') ≥ threshold for N consecutive stations }` |
| Energy Balance Error | `(Initial − Accounted) / Initial` |

- Uniformity는 **광학 Power Density 분포**이며, BLU 출광면 Luminance가 아닙니다.
- Primary Detector는 `X = Shading Length`에 자동 배치됩니다(WO-04 §8.3). 이 위치의 Uniformity는
  광혼합이 진행 중인 값이며, Headline Uniformity는 ROI 끝단 단면에서 평가합니다.
- 통계적 Noise는 `1/√(rays per cell)`로 표시하며, Mixing Distance 판정에 미치는 영향을 함께 보여줍니다.

---

## 14. Parameter Sweep (WO-06)

- 모든 Case는 **동일한 총 입력 광속**(`powerPerLed × LED count`)과 **동일 Ray Count / Seed**를 사용합니다.
- `θ`/`φ` Case는 지정 각도로 고정하고 수직 방향을 균일 fan으로 펼친 단일 광선 빔입니다.
- `halfH`/`halfV` Case는 Generalized Lambertian 반치각을 바꾸며, 총 광속은 배광과 무관하게 유지됩니다.
- Case Ranking은 사용자 목적함수와 제약조건으로 결정됩니다.
  `balanced = 0.35·U + 0.25·η + 0.2·(P/Pmax) + 0.2·(1 − mixing/maxMixing)`.
