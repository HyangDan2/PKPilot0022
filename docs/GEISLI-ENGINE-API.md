# GEISLI Engine v1.0 — API Specification

`src/engine`는 React · Three.js · DOM에 의존하지 않는 순수 TypeScript 모듈입니다. Web Worker,
Node(Vitest), 메인 스레드 어디서든 동일하게 동작합니다.

- 길이 단위: **mm**
- 각도 단위: API는 **radian**, Project JSON/UI는 **degree**
- 광학 파워 단위: **W (정규화 상대값)**
- 좌표계: 우수 좌표계, X = 입광 방향(입광면 X = 0), Y = LED Pitch, Z = 두께

```ts
import {
  createDefaultProject,
  createEmissionPlan,
  traceRays,
  traceSingleRay,
  createSingleRay,
  createFanRays,
  buildScene,
} from './engine';
```

---

## 1. Project

### `createDefaultProject(): ProjectFile`
§16 Default Demo Project를 반환합니다.

### `validateProject(input: unknown): { valid, errors, warnings }`
범위·필수 필드·스키마 버전을 검증합니다. 오류가 없으면 `valid === true`.

### `parseProject(json: string): { project, validation }`
JSON 파싱 + 검증. 실패 시 데모 기준값으로 안전하게 복구한 프로젝트를 함께 반환합니다.

### `activeLed(project)`, `activeReflector(project)`
배열의 첫 번째 소스/반사판을 반환하는 편의 함수.

---

## 2. Geometry Kernel

### `buildScene(project): Scene`
```ts
interface Scene {
  lgp: { min: Vec3; max: Vec3; center: Vec3 };
  surfaces: SurfaceDef[];       // 유한 사각 평면 + outward normal
  reflector: { z; xMin; xMax; yMin; yMax } | null;
  shading: { xMin; xMax; z; yMin; yMax } | null;
  topFaceStartX: number;        // Physical shading 시 상면 시작 X
  bounds: { min; max; center; radius };
}
```

### Surface ID (불변)
| ID | Surface |
| --- | --- |
| 0 | Free space |
| 1 | LGP Entrance (X = 0) |
| 2 | LGP Exit End (X = L) |
| 3 | LGP Top Face (Z = +t/2) |
| 4 | LGP Bottom Face (Z = −t/2) |
| 5 | LGP Side +Y |
| 6 | LGP Side −Y |
| 7 | Reflector |
| 8 | Shading Absorber (Physical mode) |

### `intersectSurface(...)`, `intersectScene(...)`
Analytical ray–plane intersection + 유한 사각형 bounds 검사. `t <= ε`는 무시합니다.

### `ledCenter(project, index): Vec3`
LED i의 발광면 중심 좌표 `(−(gap+offsetX), y_i, offsetZ)`.

---

## 3. Optics

```ts
fresnelReflectance(cosI, n1, n2): { reflectance, transmittance, tir, cosT }
criticalAngle(n1, n2): number | null
refract(d, nFacing, eta): Vec3 | null
dielectricInteraction(d, nOutward, n1, n2): DielectricInteraction
beerLambert(power, alpha, distanceMm): number
specularReflect(d, nOutward): Vec3
sampleLambertian(u1, u2): Vec3
```

`dielectricInteraction`은 outward normal을 받아 입사 측을 스스로 판별하고, 편광을 고려하지 않은
Fresnel 반사율(R)과 굴절 방향(전반사 시 `null`)을 반환합니다.

---

## 4. Emission

```ts
interface EmittedRay {
  origin: Vec3; direction: Vec3; power: number;
  sourceId: number; thetaDeg: number; phiDeg: number;
}

createEmissionPlan(project, { rayCount, seed }): EmittedRay[]
createSingleRay(project, { ledIndex, thetaDeg, phiDeg, power? }): EmittedRay
createFanRays(project, fanOptions): EmittedRay[]
```

- 총 입력 광속은 **배광 모델과 무관하게** `powerPerLed × count`로 고정됩니다.
- `createEmissionPlan`은 LED 별로 균등 배분하고 남는 광선을 앞쪽 LED에 분배합니다.
- 모든 난수는 (seed, LED index)에서 파생된 Mulberry32 스트림을 사용합니다.

> **주의**: 반사판 확산 반사는 `traceRays` 내부에서 ray별 시드로 샘플링합니다.

---

## 5. Distribution

```ts
intensityAt(spec, thetaDeg, phiDeg): number          // 비정규화 상대 광도
distributionFluxIntegral(spec, stepDeg = 0.5): number // ∫ I dΩ
normalizedIntensity(spec, thetaDeg, phiDeg): number   // ∫ = 1
summarizeDistribution(spec): DistributionSummary
sampleDirection(spec, rng): SampledDirection
parseDistributionCsv(text): { samples, validation }
validateCustomSamples(samples): CustomValidation
```

- `generalized-lambertian`: `I(α) = cos^m α`, `m = ln 0.5 / ln(cos(α_half))`
- `cutoffAngleDeg`: 하드 컷오프(0 방출). 반치각과 독립입니다.
- 회전 대칭(`axis: 'both'`)은 **역 CDF**로 정확히 샘플링합니다.
- Custom CSV는 `theta_deg,phi_deg,relative_intensity` 헤더가 필수이며, 중복·범위 초과·누락 셀을
  검증합니다. 누락 각도는 0으로 방출합니다.

---

## 6. Tracer

```ts
interface TraceOptions {
  maxBounces?: number;
  minPowerAbs?: number;
  minPowerFraction?: number;
  seed?: number;
  collectPaths?: boolean;     // Ray Inspector용 전체 Segment 보관
  rayIndexOffset?: number;    // 청크 실행 시 전역 인덱스
  bufferStride?: number;      // 렌더링 버퍼에 담을 광선 간격
  onProgress?: (done, total) => void;
  shouldCancel?: () => boolean;
}

traceRays(project, rays, options, importedMeshes?): { result: TraceResult; detailRays: Map<number, RayPath> }
traceSingleRay(project, ray, options): RayPath
traceDetailed(project, rays, options): RayPath[]
```

### TraceResult
```ts
interface TraceResult {
  energy: EnergyReport;      // initial, coupledPower, reflectorPower, bucket 합계, 상대 오차
  summary: RayCountSummary;  // rays, segments, byClassification(count/power)
  stats: TraceStats;         // elapsedMs, raysPerSecond, segments
  buffer: TraceBuffer;       // Structure-of-Arrays (렌더링 전용)
}
```

`TraceBuffer` 필드: `positions(6/seg)`, `rayIndex`, `surfaceId`, `power`, `pathLength`,
`emissionAngleDeg`, `sourceId`, `interaction`, `classification`.

### Imported CAD Body (R2 CP5)

`importedMeshes`는 `Record<partId, ImportedMeshData>`로, CAD Worker가 만든 **world-space 삼각형**
(`positions`, `normals`, `faceIds`, `faceInfo`)입니다. 엔진은 Mesh를 `TriangleBvh`로 인덱싱하고 분석
Surface와 거리 비교해 가장 가까운 Impact를 씁니다. Optical Role이 없는 Body는 장면에서 제외되며, 기본
굴절률/반사율을 대신 넣지 않습니다.

```ts
import { buildHybridBodies, TriangleBvh } from './engine/cad/imported';
const scene = buildHybridBodies(project, meshes); // bodies + excluded + missingMesh
const bvh = new TriangleBvh(mesh);                // nearest triangle hit
```

### 결정론
- 각 branch는 `mixSeed(seed, globalRayIndex, bounce, branch)`로 독립 RNG를 가집니다.
- 따라서 트레이스 순서, 청크 크기, Worker 분할과 무관하게 항상 동일한 결과가 나옵니다.
- 동일 Seed에서 `positions` 버퍼가 바이트 단위로 일치합니다(PHY-15).

### 광선 분기
Fresnel 인터페이스에서 R·T 두 branch로 나눕니다. 임계 파워 미만 branch는 추적하지 않고
`energy.residual`로 집계합니다. 이는 에너지 보존을 깨지 않습니다.

---

## 7. Energy Accounting

| 필드 | 의미 |
| --- | --- |
| `initial` | 입력 광속 Σ power |
| `coupledPower` | 입광면(X=0)을 통과해 LGP로 들어간 광속 |
| `reflectorPower` | 반사판에서 반사된 광속 (에너지 bucket 아님) |
| `topLeakage` / `bottomLeakage` / `sideLeakage` | 최종 누설 광속 |
| `absorbed` | 체적 흡수 + 반사판 흡수 + 차폐 흡수 |
| `terminated` | Max bounce / guard로 종료된 잔여 광속 |
| `residual` | Min-power Threshold로 버려진 광속 |
| `accounted` | 모든 bucket의 합 |
| `balanceError` | `initial − accounted` (Fast MC에서는 Russian Roulette 가중치를 포함한 **원장** 차이) |
| `relativeError` | `balanceError / initial` |
| `estimator` | R2.1 CP5 — `{ rrKilled, killedPower, rrSurvived, gainedPower, netAdjustment }`. Russian Roulette가 바꾼 추정량 가중치 (물리 sink 아님, 발동 시에만 존재) |
| `conservationError` | R2.1 CP5 — `initial + gainedPower − killedPower − accounted` (물리 보존 검사, ≈0) |
| `conservationRelError` | `conservationError / initial` |

회계 항등식(Deterministic): `initial = top + bottom + side + absorbed + terminated + residual`.

Fast Monte Carlo 항등식(CP5): `initial + gainedPower − killedPower = top + bottom + side + absorbed + terminated + residual`.
`balanceError`는 단일 실행의 표집 분산을 포함하므로 **Release 판정은 `conservationError`로** 합니다
(WO §11.3 — 확률 Solver 단일 실행에 결정론적 오차 기준을 그대로 적용하지 않음).

---

## 7. Virtual Detector (WO-04)

```ts
import {
  resolveDetector,
  resolveDetectors,
  createDetectionResult,
  DetectorRecorder,
  primaryGrid,
  detectorPower,
  cellCentre,
} from './engine/detector';
```

### `resolveDetector(project, config): ResolvedDetector`
저장된 Detector 설정을 현재 Geometry에 대해 해석합니다. `autoPosition`이면 다음이 자동 적용됩니다.

| type | normal | position | area |
| --- | --- | --- | --- |
| `yz-plane` | +X | `shading.length` | LGP W × T |
| `xy-surface` | +Z | `thickness / 2` | LGP L × W |
| `xz-section` | +Y | `0` | LGP L × T |
| `entrance` | +X | `0` (고정) | LGP W × T |

### `DetectorRecorder`
광선 추적 중 Segment 단위로 호출되는 누적기입니다.

```ts
const recorder = new DetectorRecorder(project);
recorder.beginRay(ray.sourceId);
recorder.segment(ax, ay, az, bx, by, bz, power, lengthMm, inLgp);
recorder.endRay(classification);      // 최종 분류 필터 적용 후 commit
const detection = recorder.result;     // DetectionResult
```

- Detector 교차는 광선별 로그(재사용 TypedArray)에 버퍼링되고, 광선 종료 시 최종 분류 기준으로
  필터링되어 커밋됩니다.
- X-scan은 전역 누적이며 즉시 커밋됩니다.
- **어떤 값도 광선 파워·경로·에너지 수지를 변경하지 않습니다.**

### `detectorPower(grid)`
```ts
{ forward: number; backward: number; net: number }   // W
```

### `primaryGrid(detection)`
`id === 'det-primary'` 또는 첫 Detector를 반환합니다.

### `DetectionResult`
```ts
interface DetectionResult {
  detectors: DetectorGrid[];
  xScan: XScanGrid;   // 32 stations × 40 Y bins (기본)
}
```

---

## 8. Optical Analysis (WO-05)

```ts
import {
  computeKpi,
  uniformityStats,
  roiUniformity,
  xScanSeries,
  mixingDistance,
  profileAlongU,
  profileAlongV,
  angularHistogram,
} from './engine/analysis';
```

### `computeKpi(result: TraceResult, project): KpiReport`
TraceResult의 `energy`, `summary`, `detection`으로부터 모든 필수 KPI를 계산합니다.

주요 필드:

```ts
interface KpiReport {
  initialPower; coupledPower; couplingEfficiency;
  directCoupledPower; reflectorCoupledPower; reflectorAssistedFraction;
  detector: { power; powerDensity; rayCount; ... } | null;
  guidedPower; guidedPowerDensity;
  uniformity: UniformityStats | null;       // ROI 끝단 Y 프로파일
  uniformityStationX; uniformityBins;
  detectorUniformity: UniformityStats | null; // Primary Detector grid
  mixing: { distanceMm; threshold; consecutive; noiseRel; achieved };
  leakage; absorbed; residual; terminated;
  energyBalanceError; energyBalanceRelError;
}
```

### `roiUniformity(detection, project)`
ROI 끝단(station X ≤ `roiEndX`)의 Y 프로파일에서 Min/Max Uniformity, CV, Hot Spot, Noise를 계산합니다.

### `uniformityStats(grid, project, minCellRays?)`
Detector grid 기반 통계. `yz-plane`/`entrance`는 Z를 적분한 Y-column, 그 외는 2D cell 기준입니다.

### `xScanSeries(detection, project)`
station별 `{ x, uniformity, guidedPower, raysPerBin, relNoise }`.

### `mixingDistance(detection, project)`
사용자 Threshold를 `mixingConsecutive` station 연속 만족하는 최초 X. 미달이면 `distanceMm = null`,
`achieved = false`.

### `profileAlongU(grid)`, `profileAlongV(grid)`
LED Pitch(Y) / Thickness(Z) 방향 Line Profile `{ values, centres }`.

---

## 9. Parameter Sweep (WO-06)

```ts
import {
  SWEEP_PARAMS,
  axisValues,
  caseCount,
  applySweepValue,
  createBeamCaseRays,
  buildSweepCase,
  executeSweepCase,
  runSweep,
  rankSweep,
  sweepCsv,
  defaultSweepConfig,
} from './engine/sweep';
```

### `SWEEP_PARAMS`
12개 파라미터 정의(θ, φ, halfH, halfV, pitch, airGap, ledZOffset, thickness, shadingLength,
reflectorAirGap, reflectorExtension, reflectance). 각 항목은 label · unit · min/max · 기본 start/end/step ·
kind(`ray-angle` | `distribution` | `geometry`)를 가집니다.

### `axisValues(spec): number[]`
Start/End/Step을 포함 범위로 확장합니다(최대 80개).

### `buildSweepCase(project, config, a, b): { project, rays }`
Case 프로젝트와 광선 계획을 만듭니다. θ/φ Case는 `createBeamCaseRays`로 고정 각도 빔을 생성합니다.

### `executeSweepCase(project, config, index, a, b): SweepCaseResult`
Case 추적 + KPI + Primary Y Profile을 반환합니다(광선 경로는 저장하지 않음).

### `runSweep(project, config, { onCase, shouldCancel })`
동기 실행(테스트/벤치마크). Worker는 동일 로직을 Case 사이 `await tick()`으로 구동합니다.

### `rankSweep(result)`
목적함수 점수와 제약조건으로 `rank`, `feasible`, `bestIndex`를 계산합니다.

- `coupling` | `uniformity` | `guided` | `mixing` | `balanced`
- `balanced = 0.35·U + 0.25·η + 0.2·(P/Pmax) + 0.2·(1 − mixing/maxMixing)`

### `sweepCsv(result): string`
Case Ranking · KPI · 제약조건 충족 여부 · Best 표시를 포함한 CSV.

---

## 10. Worker protocol (P6)

| type | direction | payload |
| --- | --- | --- |
| `distribution` | main → worker | project, rayCount, seed |
| `single` / `fan` / `ray-detail` | main → worker | project, ray / fan / rayIndex |
| `sweep` | main → worker | project, SweepConfig |
| `cancel` | main → worker | id |
| `progress` | worker → main | done, total |
| `done` | worker → main | TraceResult, paths, cancelled |
| `sweep-done` | worker → main | SweepResult, cancelled |
| `error` | worker → main | message |

`TraceResult.detection`은 `done` 응답에 포함되며, Worker는 청크별 `DetectionResult`를 합산합니다.
