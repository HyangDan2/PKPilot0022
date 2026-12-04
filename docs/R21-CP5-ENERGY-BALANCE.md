# R2.1 CP5 — Energy Balance Root Cause & Fix (WO-R21-EXTRACTION-QA)

- 제품: LUMINÉA · 엔진: GEISLI Engine v2.1 · 릴리스: R2.1.0-poc.1
- 브랜치: `feat/r21-extraction-optics` (Base `fix/r2-poc-geometry-performance` @ `de69745`)
- 대상 결함: CP1~CP4 보고서 §6-1 / `docs/KNOWN-LIMITATIONS.md` 32번
  “Effective Serration + Fast MC 5 W 입력에서 상대 −1.1e−5 에너지 수지 오차 (2,000 rays)”

---

## 1. 증상

CP1~CP4의 QA-02 표에서 REF-B(Serration ON · Extraction OFF · Fast MC · 2,000 rays · 5 W)만
`Balance −1.1e−5`로 남았고, 같은 조건의 다른 Case는 `2e−14` 수준이었습니다. Base Commit
`de69745`(R2.0.0-poc.2)에서도 동일하게 재현되어 “기존 결함”으로 남아 있었습니다.

CP5에서 같은 장면을 다시 계측한 결과:

| 항목 | 값 |
| --- | --- |
| initial (LED 입력) | 5.000000000000 W |
| accounted (물리 버킷 합) | 5.000054091732 W |
| balanceError = initial − accounted | **−5.409e−5 W** |
| relativeError | **−1.082e−5** |
| Serration | ON |
| Solver | Fast Monte Carlo |
| bounces / segments | 33,315 / 38,020 (16.66 / 19.01 per ray) |

즉 광량이 **부족한 것이 아니라 5.4e−5 W 더 많이 계상**된(에너지 “생성”) 상태였습니다.

## 2. 원인 규명

Fast Solver의 **Russian Roulette**(`tracer.ts russianRoulette()`)이 유일한 원인입니다.

1. 임계 이하로 떨어진 분기는 `rrWeightFloor`(기본 5 % of ray power) 기준으로 생존 확률
   `p = max(rrMinSurvival, w / floor)`를 뽑습니다.
2. **생존하면** 가중치를 `1/p`로 나눕니다(`w → w/p`). 이것은 불편추정량(unbiased estimator)을
   유지하기 위한 표준 기법이며, 확률적으로는 `E[w/p · 1{survive}] = w`입니다.
3. **사망하면** 그 분기는 추적을 멈춥니다(에너지로 계상하지 않음).

문제는 2번의 **가중치 증가분이 물리 버킷(흡수·누설·잔여)에는 그대로 들어가지만 원장에는 별도로
기록되지 않았다**는 점입니다. 그래서 단일 실행의 `initial − accounted`는 0이 아니라
`Σ(사망 손실) − Σ(생존 증가)`가 됩니다.

계측으로 확인한 값:

| 항목 | 값 |
| --- | --- |
| RR 생존 / 사망 | **37 / 0** |
| 생존으로 증가한 가중치 합 (gained) | **5.409e−5 W** |
| 사망으로 사라진 가중치 합 (killed) | 0 W |
| gained − killed | 5.409e−5 W |
| balanceError | −5.409e−5 W |

두 값이 **정확히 일치**합니다(−5.409e−5 = −(gained − killed)).

### 2.1 반증 실험 (같은 장면, 같은 seed, RR만 OFF)

| 구성 | RR 생존 | raw ledger 차이 | 비고 |
| --- | ---: | ---: | --- |
| Serration ON · RR ON | 37 | −5.409e−5 W (−1.082e−5) | 결함 재현 |
| Serration ON · **RR OFF** (`rrStartBounce: 1e9`) | 0 | **1.066e−13 W (2.1e−14)** | 완전 소거 |
| Serration OFF · RR ON | 0 | 1.457e−13 W | RR 미발동 |
| Serration OFF · RR OFF | 0 | 1.457e−13 W | — |

RR을 끈 실행도 **bounce/segment 수가 완전히 동일**(16.66 / 19.01 per ray)합니다. 따라서 Serration
기하, Snell/Fresnel, TIR, Guard, Reflector, 흡수 어디에도 누수가 없고, 문제는 추정량 가중치뿐임이
증명됩니다. Serration ON에서만 RR이 발동한 이유는 수평 각도가 2배로 퍼지면서 5 % floor 바로 아래
분기가 37개 생겼기 때문입니다(REF-A에서는 0개).

## 3. 교정 (에너지 보존 정밀도 확보)

물리를 바꾸지 않고 **회계를 완결**했습니다.

### 3.1 엔진 (`src/engine/tracer.ts`, `types.ts`)

- `russianRoulette()`이 생존 시 증가분을 `profile.rrGainedPower`에 기록(사망은 기존 `rrKilledPower`).
- `EnergyReport`에 두 블록을 추가:
  - `estimator: { rrKilled, killedPower, rrSurvived, gainedPower, netAdjustment }`
    — “물리적 sink가 아닌 추정량 가중치”임을 명시.
  - `conservationError` / `conservationRelError` — **정확한 보존식**
    `initial + gainedPower − killedPower − accounted = 0`.
- 기존 `balanceError` / `relativeError`는 호환을 위해 그대로 두고, 의미를 “RR 가중치를 포함한
  원장 차이”로 문서화했습니다(테스트 계약 변경 없음).

### 3.2 Worker 청크 병합 (`src/worker/trace.worker.ts`)

- 청크별 `estimator` 값을 합산하고 `conservationError`를 다시 계산합니다. 청크 실행과 단일 실행이
  동일한 원장을 만들어냅니다(EST-07에서 가산성 검증).

### 3.3 소비자

| 위치 | 변경 |
| --- | --- |
| `src/engine/analysis.ts` | KPI에 `energyConservationError`, `energyConservationRelError`, `estimatorAdjustmentPower` 추가 (`computeKpi`, `computeOutputKpi` 양쪽) |
| `src/engine/sweep.ts` | **`caseValidity()`가 `energyConservationRelError`로 판정**. 기존에는 RR 잡음(−1e−5) 때문에 정상 Case가 “energy balance error exceeds 1e−6”로 Sweep에서 탈락할 수 있었음 (P1) |
| `src/engine/sweep.ts` (CSV) | `energy_conservation_rel` 열 추가 |
| `src/workspaces/AnalysisWorkspace.tsx` | “Energy balance error” → **“Energy conservation error”**(기준 1e−9), RR 가중치가 있으면 “MC estimator weight (RR)” 행·각주 표시, Energy Budget 각주도 동일 |
| `src/state/exports.ts` | KPI CSV에 `estimator_adjustment_W`, `energy_conservation_error_W`, `energy_conservation_rel` 추가 |

### 3.4 검증 (신규 테스트 8종, `tests/energy-estimator.test.ts`)

| ID | 검증 | 결과 |
| --- | --- | --- |
| EST-01 | demo 잔차가 정확히 RR 가중치와 일치 | PASS |
| EST-02 | RR OFF 시 같은 장면 1e−12 보존 | PASS |
| EST-03 | 세 가지 Fast 시나리오에서 `initial + gained − killed − accounted ≈ 0` (1e−12 이내) | PASS |
| EST-04 | Deterministic Solver는 estimator 원장이 없고 1e−12 보존 | PASS |
| EST-05 | 생존 시 가중치가 `rrWeightFloor × ray power`를 넘지 않음 (유계) | PASS |
| EST-06 | 8개 seed 평균이 입력 전력으로 복귀(불편성), 개별 실행은 산포 | PASS |
| EST-07 | 2개 청크 실행의 원장 합 = 단일 실행의 원장 | PASS |
| EST-08 | 정상 보존 Fast Case가 Sweep 유효성에서 탈락하지 않음 | PASS |

## 4. 교정 후 수치

| Case | RR (killed/survived) | RR adj (W) | Conservation (rel) |
| --- | --- | --- | --- |
| REF-B Serration ON · Extraction OFF | 0 / 37 | 5.4e−5 | **2.1e−14** |
| C · Propagation Only · 10k | 3 / 28 | −3.8e−5 | −8.5e−14 |
| C · Uniform Extraction · 10k | 1 / 28 | −1.3e−5 | −4.7e−14 |
| C · Gradient Extraction · 10k | 0 / 11 | 4.9e−6 | −2.0e−14 |
| C · Serration + Gradient · 10k | 0 / 0 | 0 | −5.0e−14 |
| C · Serration + Gradient · 100k | 0 / 0 | 0 | −8.7e−13 |
| Best Case sweep (10k × 4) | — | — | −1.6e−14 ~ −5.7e−14 |

QA-02/05 전체 표는 [`R21-QA-02-05.md`](R21-QA-02-05.md), 성능은
[`R21-PERFORMANCE.md`](R21-PERFORMANCE.md)를 참조하세요.

## 5. 남는 특성 (결함 아님, 보고 사항)

- Fast Monte Carlo의 **단일 실행** 원장 차이는 Russian Roulette의 표집 분산입니다. 교정 후에는
  “물리 보존(conservation) = 1e−13 수준”과 “추정량 조정(estimator) = 수 e−5 W”로 분리되어
  화면·CSV·보고서에 함께 표시됩니다.
- Deterministic Solver는 RR을 사용하지 않으므로 `estimator`가 없고 `balanceError == conservationError`입니다.
- 확률 Solver의 단일 실행 결과에 결정론적 오차 기준(예: 1e−9)을 그대로 적용하지 않는다는
  WO §11.3 정책을 그대로 따르며, Gate는 conservation으로 판정합니다.
