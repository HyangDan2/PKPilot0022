/**
 * GEISLI Engine v2.0 — Parameter Sweep (WO-06).
 *
 * Angular sweep
 *   theta / phi  : individual-ray beam direction. Each case traces a fan of
 *                  rays at the chosen emission angle across the perpendicular
 *                  axis (a θ-sweep fixes θ and spans φ, and vice versa).
 *   halfH/halfV  : LED distribution half-intensity angle (Generalized
 *                  Lambertian) along the horizontal / vertical axis.
 *
 * Geometry sweep
 *   pitch, LED–LGP gap, LED Z offset, LGP thickness, shading length,
 *   reflector air gap, reflector extension and reflectance.
 *
 * Every case carries the same total input flux (`powerPerLed × count`), the same
 * ray count and the same seed, so KPI differences come only from the swept
 * parameter (WO-06 §10.3).
 */
import { computeKpi, computeOutputKpi, profileAlongU } from './analysis';
import type { KpiReport, OutputKpiReport } from './analysis';
import { createEmissionPlan } from './emission';
import type { EmittedRay } from './emission';
import { activeLed, activeReflector, cloneProject } from './project';
import type { ProjectFile } from './project';
import { traceRays } from './tracer';
import { DEG, normalize } from './vec3';

export type SweepParamId =
  | 'theta'
  | 'phi'
  | 'halfH'
  | 'halfV'
  | 'pitch'
  | 'airGap'
  | 'ledZOffset'
  | 'thickness'
  | 'shadingLength'
  | 'reflectorAirGap'
  | 'reflectorExtension'
  | 'reflectance'
  /** R2.1 CP4 — extraction pattern variables (WP-07). */
  | 'startProb'
  | 'endProb'
  | 'uniformProb'
  | 'gamma'
  | 'patternStartX'
  | 'patternEndX'
  | 'patternAbsorptance';

export type SweepGroup = 'angular' | 'geometry' | 'extraction';
export type SweepAxisKind = 'ray-angle' | 'distribution' | 'geometry';

export interface SweepParamDef {
  id: SweepParamId;
  label: string;
  group: SweepGroup;
  kind: SweepAxisKind;
  unit: string;
  min: number;
  max: number;
  digits: number;
  start: number;
  end: number;
  step: number;
  hint: string;
}

export const SWEEP_PARAMS: SweepParamDef[] = [
  {
    id: 'theta',
    label: 'Horizontal θ',
    group: 'angular',
    kind: 'ray-angle',
    unit: 'deg',
    min: -85,
    max: 85,
    digits: 1,
    start: 0,
    end: 40,
    step: 5,
    hint: '단일 광선 수평 발사각입니다. 각 Case는 지정 θ로 고정하고 φ를 −90…90°로 펼쳐 추적합니다.',
  },
  {
    id: 'phi',
    label: 'Vertical φ',
    group: 'angular',
    kind: 'ray-angle',
    unit: 'deg',
    min: -85,
    max: 85,
    digits: 1,
    start: -40,
    end: 40,
    step: 10,
    hint: '단일 광선 수직 발사각입니다. 각 Case는 지정 φ로 고정하고 θ를 −90…90°로 펼쳐 추적합니다.',
  },
  {
    id: 'halfH',
    label: 'Distribution half-angle H',
    group: 'angular',
    kind: 'distribution',
    unit: 'deg',
    min: 5,
    max: 85,
    digits: 1,
    start: 30,
    end: 80,
    step: 10,
    hint: 'LED 수평 배광의 반치각입니다. Generalized Lambertian · H축으로 적용됩니다.',
  },
  {
    id: 'halfV',
    label: 'Distribution half-angle V',
    group: 'angular',
    kind: 'distribution',
    unit: 'deg',
    min: 5,
    max: 85,
    digits: 1,
    start: 30,
    end: 80,
    step: 10,
    hint: 'LED 수직 배광의 반치각입니다. Generalized Lambertian · V축으로 적용됩니다.',
  },
  {
    id: 'pitch',
    label: 'LED Pitch',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0.5,
    max: 60,
    digits: 2,
    start: 3,
    end: 8,
    step: 0.5,
    hint: 'LED 중심 간격입니다.',
  },
  {
    id: 'airGap',
    label: 'LED–LGP Air Gap',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0,
    max: 5,
    digits: 3,
    start: 0,
    end: 0.6,
    step: 0.1,
    hint: '발광면과 입광면 사이의 공기 간격입니다.',
  },
  {
    id: 'ledZOffset',
    label: 'LED Z Offset',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: -10,
    max: 10,
    digits: 2,
    start: -0.5,
    end: 0.5,
    step: 0.25,
    hint: 'LED 배열의 두께 방향 정렬 오프셋입니다.',
  },
  {
    id: 'thickness',
    label: 'LGP Thickness',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0.3,
    max: 10,
    digits: 2,
    start: 1,
    end: 3,
    step: 0.25,
    hint: 'LGP 두께입니다. TIR 임계각과 누설 특성이 함께 변합니다.',
  },
  {
    id: 'shadingLength',
    label: 'Shading Length',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0,
    max: 20,
    digits: 2,
    start: 0,
    end: 6,
    step: 1,
    hint: '입광면 차폐 길이입니다. Primary Detector(X = Shading Length)도 함께 이동합니다.',
  },
  {
    id: 'reflectorAirGap',
    label: 'Reflector Air Gap',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0,
    max: 5,
    digits: 3,
    start: 0.02,
    end: 0.5,
    step: 0.08,
    hint: 'LGP 하부면과 반사판 사이의 공기 간격입니다.',
  },
  {
    id: 'reflectorExtension',
    label: 'Reflector Extension',
    group: 'geometry',
    kind: 'geometry',
    unit: 'mm',
    min: 0,
    max: 20,
    digits: 2,
    start: 0,
    end: 5,
    step: 1,
    hint: 'LED 방향(−X)으로 연장한 반사판 길이입니다.',
  },
  {
    id: 'reflectance',
    label: 'Reflectance',
    group: 'geometry',
    kind: 'geometry',
    unit: '%',
    min: 0,
    max: 100,
    digits: 1,
    start: 80,
    end: 99,
    step: 5,
    hint: '반사판 총 반사율입니다.',
  },
  {
    id: 'startProb',
    label: 'Extraction Start Probability',
    group: 'extraction',
    kind: 'geometry',
    unit: '%',
    min: 0,
    max: 100,
    digits: 2,
    start: 2,
    end: 20,
    step: 2,
    hint: 'Gradient/Uniform 패턴의 시작 추출 확률입니다. Extraction을 자동으로 켜고 Linear Gradient로 설정합니다.',
  },
  {
    id: 'endProb',
    label: 'Extraction End Probability',
    group: 'extraction',
    kind: 'geometry',
    unit: '%',
    min: 0,
    max: 100,
    digits: 2,
    start: 10,
    end: 50,
    step: 5,
    hint: 'Gradient 패턴의 끝 추출 확률입니다.',
  },
  {
    id: 'uniformProb',
    label: 'Uniform Extraction Probability',
    group: 'extraction',
    kind: 'geometry',
    unit: '%',
    min: 0,
    max: 100,
    digits: 2,
    start: 2,
    end: 20,
    step: 2,
    hint: 'Uniform 패턴의 추출 확률입니다. 패턴 타입을 Uniform으로 설정합니다.',
  },
  {
    id: 'gamma',
    label: 'Gradient Exponent γ',
    group: 'extraction',
    kind: 'geometry',
    unit: '',
    min: 0.2,
    max: 5,
    digits: 2,
    start: 0.5,
    end: 2,
    step: 0.25,
    hint: 'Nonlinear Gradient의 지수입니다. γ↑ 후단 집중, γ↓ 전단 집중.',
  },
  {
    id: 'patternStartX',
    label: 'Pattern Start X',
    group: 'extraction',
    kind: 'geometry',
    unit: 'mm',
    min: 0,
    max: 40,
    digits: 2,
    start: 2,
    end: 8,
    step: 1,
    hint: '패턴 시작 위치입니다. Shading 자동 연동을 해제합니다.',
  },
  {
    id: 'patternEndX',
    label: 'Pattern End X',
    group: 'extraction',
    kind: 'geometry',
    unit: 'mm',
    min: 0.1,
    max: 60,
    digits: 2,
    start: 20,
    end: 30,
    step: 2,
    hint: '패턴 끝 위치입니다.',
  },
  {
    id: 'patternAbsorptance',
    label: 'Pattern Absorptance',
    group: 'extraction',
    kind: 'geometry',
    unit: '%',
    min: 0,
    max: 100,
    digits: 1,
    start: 0,
    end: 20,
    step: 5,
    hint: '패턴 자체의 흡수율입니다. 0 %이면 입사 = 산란으로 에너지가 보존됩니다.',
  },
];

export type SweepObjective =
  | 'coupling'
  | 'uniformity'
  | 'guided'
  | 'mixing'
  | 'balanced'
  /** R2.1 CP4 — Surface Output objectives. */
  | 'outputUniformity'
  | 'outputEfficiency';

export interface SweepAxisSpec {
  param: SweepParamId;
  start: number;
  end: number;
  step: number;
}

export interface SweepConstraints {
  /** Minimum acceptable uniformity (min/max) — cases below are infeasible. */
  minUniformity: number;
  /** Maximum acceptable mixing distance in mm (null = unconstrained). */
  maxMixingMm: number | null;
  /**
   * R2.1 CP4 — minimum Output Efficiency (net surface output / input power).
   * Stops a "perfectly uniform but almost dark" design from becoming Best Case.
   */
  minOutputEfficiency?: number;
  /** R2.1 CP4 — minimum net Surface Output Power (W, null = unconstrained). */
  minOutputPower?: number | null;
}

export interface SweepConfig {
  axes: SweepAxisSpec[];
  /** Rays per case (same for every case). */
  rayCount: number;
  seed: number;
  objective: SweepObjective;
  constraints: SweepConstraints;
}

export type SweepCaseValidity = 'valid' | 'insufficient-sampling' | 'invalid';

export interface SweepCaseResult {
  index: number;
  a: number;
  b: number | null;
  label: string;
  kpi: KpiReport;
  /** Primary-detector Y profile (W/mm²) for the line-profile overlay. */
  profile: number[];
  profileY: number[];
  inputPower: number;
  elapsedMs: number;
  score: number;
  rank: number;
  feasible: boolean;
  /**
   * ADD-02 — only physically valid cases with sufficient sampling may become
   * Best Case or enter the ranking. Others are shown separately.
   */
  validity: SweepCaseValidity;
  /** Reason shown next to an excluded case. */
  validityNote: string;
  /** R2.1 CP4 — Surface Output KPI of the case (WP-06). */
  output?: OutputKpiReport;
}

export interface SweepResult {
  config: SweepConfig;
  cases: SweepCaseResult[];
  objective: SweepObjective;
  bestIndex: number | null;
  /** Cases excluded from the ranking because of sampling/physics validity. */
  excluded: number[];
  /** Project revision and configuration hash the run belongs to (ADD-03). */
  projectRevision: number;
  configHash: string;
  runId: string; 
  totalRays: number;
  elapsedMs: number;
  throughput: number;
  cancelled: boolean;
  caseLimitReached: boolean;
}

export const SWEEP_MAX_CASES = 400;

export const sweepParam = (id: SweepParamId): SweepParamDef =>
  SWEEP_PARAMS.find((p) => p.id === id)!;

/** Inclusive axis values, capped so a typo cannot schedule 10⁶ cases. */
export function axisValues(axis: SweepAxisSpec): number[] {
  const def = sweepParam(axis.param);
  const step = Math.abs(axis.step) || Math.max(0.01, (def.max - def.min) / 50);
  const lo = Math.min(axis.start, axis.end);
  const hi = Math.max(axis.start, axis.end);
  const values: number[] = [];
  for (let v = lo; v <= hi + step * 1e-6; v += step) {
    values.push(Number(v.toFixed(6)));
    if (values.length > 80) break;
  }
  return values;
}

export function caseCount(config: SweepConfig): number {
  const counts = config.axes.slice(0, 2).map((a) => axisValues(a).length);
  if (counts.length === 0) return 0;
  return counts.reduce((a, b) => a * b, 1);
}

/** Apply one swept value to a cloned project. */
export function applySweepValue(project: ProjectFile, param: SweepParamId, value: number): ProjectFile {
  const p = cloneProject(project);
  const led = activeLed(p);
  switch (param) {
    case 'pitch':
      led.pitch = value;
      break;
    case 'airGap':
      led.gap = value;
      break;
    case 'ledZOffset':
      led.offsetZ = value;
      break;
    case 'thickness':
      p.geometry.lgp.thickness = value;
      break;
    case 'shadingLength':
      p.shading.length = value;
      break;
    case 'reflectorAirGap':
      activeReflector(p).airGap = value;
      break;
    case 'reflectorExtension':
      activeReflector(p).extension = value;
      break;
    case 'reflectance':
      activeReflector(p).reflectance = Math.max(0, Math.min(100, value)) / 100;
      break;
    case 'startProb':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.patternType = 'linear';
      p.extraction.startProbability = Math.max(0, Math.min(100, value)) / 100;
      break;
    case 'endProb':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.patternType = 'linear';
      p.extraction.endProbability = Math.max(0, Math.min(100, value)) / 100;
      break;
    case 'uniformProb':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.patternType = 'uniform';
      p.extraction.uniformProbability = Math.max(0, Math.min(100, value)) / 100;
      break;
    case 'gamma':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.patternType = 'nonlinear';
      p.extraction.gamma = Math.max(0.05, value);
      break;
    case 'patternStartX':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.autoStart = false;
      p.extraction.startX = Math.max(0, value);
      break;
    case 'patternEndX':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.endX = Math.max(0.1, value);
      break;
    case 'patternAbsorptance':
      p.extraction.enabled = true;
      p.extraction.mode = 'effective';
      p.extraction.absorptance = Math.max(0, Math.min(100, value)) / 100;
      break;
    case 'halfH':
      // PHY-FIX-04 / ADD-04 — H and V are independent. A 1-D H sweep never
      // writes the V angle, so 1-D and 2-D sweeps cannot overwrite each other.
      led.distribution.kind = 'generalized-lambertian';
      led.distribution.horizontalHalfAngleDeg = value;
      led.distribution.horizontalCutoffDeg = Math.max(
        led.distribution.horizontalCutoffDeg ?? 90,
        Math.min(90, value),
      );
      break;
    case 'halfV':
      led.distribution.kind = 'generalized-lambertian';
      led.distribution.verticalHalfAngleDeg = value;
      led.distribution.verticalCutoffDeg = Math.max(
        led.distribution.verticalCutoffDeg ?? 90,
        Math.min(90, value),
      );
      break;
    case 'theta':
    case 'phi':
      led.sourceType = 'point';
      break;
    default:
      break;
  }
  return p;
}

/**
 * Fan of rays for a single emission-angle case. The fan spans the perpendicular
 * angle uniformly; every ray carries the same power so the total flux matches
 * every other sweep case.
 */
export function createBeamCaseRays(
  project: ProjectFile,
  axis: 'theta' | 'phi',
  angleDeg: number,
  rayCount: number,
  seed: number,
): EmittedRay[] {
  const led = activeLed(project);
  const total = Math.max(1, Math.floor(rayCount));
  const perRay = (led.powerPerLed * led.count) / total;
  const out: EmittedRay[] = [];
  const base = Math.floor(total / led.count);
  const rest = total - base * led.count;
  let k = 0;
  for (let i = 0; i < led.count; i++) {
    const n = base + (i < rest ? 1 : 0);
    const centerY = (i - (led.count - 1) / 2) * led.pitch + led.offsetY;
    for (let j = 0; j < n; j++) {
      const theta = axis === 'theta' ? angleDeg : -90 + (180 * (j + 0.5)) / n;
      const phi = axis === 'phi' ? angleDeg : -90 + (180 * (j + 0.5)) / n;
      const cp = Math.cos(phi * DEG);
      const direction = normalize({
        x: cp * Math.cos(theta * DEG),
        y: cp * Math.sin(theta * DEG),
        z: Math.sin(phi * DEG),
      });
      // Deterministic, seed-dependent aperture jitter.
      const jitterY = (((seed + i * 131 + j * 17) % 1000) / 1000 - 0.5) * led.emittingWidth;
      const jitterZ = (((seed + i * 197 + j * 53) % 1000) / 1000 - 0.5) * led.emittingHeight;
      out.push({
        origin: {
          x: -(led.gap + Math.max(0, led.offsetX)),
          y: centerY + jitterY,
          z: led.offsetZ + jitterZ,
        },
        direction,
        power: perRay,
        sourceId: i,
        thetaDeg: theta,
        phiDeg: phi,
      });
      k++;
    }
  }
  void k;
  return out;
}

/** Build the ray plan and project for one sweep case. */
export function buildSweepCase(
  project: ProjectFile,
  config: SweepConfig,
  a: number,
  b: number | null,
): { project: ProjectFile; rays: EmittedRay[] } {
  const axisA = config.axes[0];
  const axisB = config.axes[1];
  let p = applySweepValue(project, axisA.param, a);
  if (axisB && b != null) p = applySweepValue(p, axisB.param, b);
  const defA = sweepParam(axisA.param);
  if (defA.kind === 'ray-angle') {
    return {
      project: p,
      rays: createBeamCaseRays(p, defA.id as 'theta' | 'phi', a, config.rayCount, config.seed),
    };
  }
  return { project: p, rays: createEmissionPlan(p, { rayCount: config.rayCount, seed: config.seed }) };
}

/** Execute one sweep case and return its KPI + primary line profile. */
export function executeSweepCase(
  project: ProjectFile,
  config: SweepConfig,
  index: number,
  a: number,
  b: number | null,
  importedMeshes: Record<string, import('./cad/imported').ImportedMeshData | undefined> = {},
): SweepCaseResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const built = buildSweepCase(project, config, a, b);
  const result = traceRays(built.project, built.rays, {
    seed: config.seed,
    bufferStride: Math.max(1, Math.ceil(built.rays.length / 400)),
  }, importedMeshes).result;
  const kpi = computeKpi(result, built.project);
  const output = computeOutputKpi(result, built.project);
  const grid = result.detection.detectors.find((d) => d.id === 'det-primary') ?? result.detection.detectors[0];
  const profile = grid ? profileAlongU(grid) : null;
  const defA = sweepParam(config.axes[0].param);
  const defB = config.axes[1] ? sweepParam(config.axes[1].param) : null;
  const label = defB ? `${defA.label} ${a}${defA.unit} · ${defB.label} ${b}${defB.unit}` : `${defA.label} ${a}${defA.unit}`;
  return {
    index,
    a,
    b,
    label,
    kpi,
    output,
    profile: profile ? Array.from(profile.values) : [],
    profileY: profile ? Array.from(profile.centres) : [],
    inputPower: result.energy.initial,
    elapsedMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
    score: 0,
    rank: 0,
    feasible: true,
    validity: 'valid',
    validityNote: '',
  };
}

/** ADD-02 — physical + sampling validity of a sweep case. */
export function caseValidity(c: SweepCaseResult): { validity: SweepCaseValidity; note: string } {
  // R2.1 CP5 — the Fast solver's Russian Roulette re-weights samples instead of
  // moving power, so the raw ledger difference carries that adjustment. The
  // physical gate is the conservation error, otherwise a legitimate extraction
  // case would be discarded as "energy balance error exceeds 1e-6".
  if (Math.abs(c.kpi.energyConservationRelError) > 1e-6) {
    return { validity: 'invalid', note: 'energy conservation error exceeds 1e-6' };
  }
  if (c.kpi.initialPower <= 0 || c.kpi.uniformity == null) {
    return { validity: 'invalid', note: 'no optical power in the evaluation ROI' };
  }
  if (c.kpi.uniformity.confidence.level === 'insufficient') {
    return {
      validity: 'insufficient-sampling',
      note: c.kpi.uniformity.confidence.reasons[0] ?? 'sampling confidence insufficient',
    };
  }
  return { validity: 'valid', note: '' };
}

const feasible = (c: SweepCaseResult, config: SweepConfig): boolean => {
  if (c.validity !== 'valid') return false;
  const u = c.kpi.uniformity?.uniformity ?? 0;
  if (u < config.constraints.minUniformity) return false;
  const mix = c.kpi.mixing.distanceMm;
  if (config.constraints.maxMixingMm != null) {
    if (mix == null || mix > config.constraints.maxMixingMm) return false;
  }
  // R2.1 CP4 — efficiency / output-power floors (WP-07 §7). A uniformity-only
  // optimum that outputs almost no light must never become Best Case.
  const minEff = config.constraints.minOutputEfficiency ?? 0;
  if (minEff > 0 && c.output && c.output.outputEfficiency < minEff) return false;
  const minPower = config.constraints.minOutputPower;
  if (minPower != null && c.output && c.output.netOutputPower < minPower) return false;
  return true;
};

/** Objective score for one case; higher is better. */
function scoreOf(c: SweepCaseResult, config: SweepConfig, maxima: { guided: number; mix: number }): number {
  const u = c.kpi.uniformity?.uniformity ?? 0;
  const eff = c.kpi.couplingEfficiency;
  const guided = c.kpi.guidedPower;
  const mix = c.kpi.mixing.distanceMm;
  switch (config.objective) {
    case 'coupling':
      return eff;
    case 'uniformity':
      return u;
    case 'guided':
      return guided;
    case 'mixing':
      return mix == null ? -1 : -mix;
    case 'balanced': {
      const guidedNorm = maxima.guided > 0 ? guided / maxima.guided : 0;
      const mixNorm = mix == null ? 0 : 1 - Math.min(1, mix / Math.max(1e-9, maxima.mix));
      return 0.35 * u + 0.25 * eff + 0.2 * guidedNorm + 0.2 * mixNorm;
    }
    case 'outputUniformity':
      return c.output?.uniformity?.uniformity ?? 0;
    case 'outputEfficiency':
      return c.output?.outputEfficiency ?? 0;
    default:
      return 0;
  }
}

/** Rank a set of executed cases and mark the best feasible one. */
export function rankSweep(result: SweepResult): void {
  const config = result.config;
  let maxGuided = 0;
  let maxMix = 0;
  for (const c of result.cases) {
    maxGuided = Math.max(maxGuided, c.kpi.guidedPower);
    if (c.kpi.mixing.distanceMm != null) maxMix = Math.max(maxMix, c.kpi.mixing.distanceMm);
  }
  const excluded: number[] = [];
  for (const c of result.cases) {
    const v = caseValidity(c);
    c.validity = v.validity;
    c.validityNote = v.note;
    c.feasible = feasible(c, config);
    c.score = scoreOf(c, config, { guided: maxGuided, mix: maxMix });
    if (c.validity !== 'valid') excluded.push(c.index);
  }
  // Ranking only covers physically valid cases (WP-05 / ADD-02).
  const order = result.cases
    .filter((c) => c.validity === 'valid')
    .sort((x, y) => y.score - x.score);
  order.forEach((c, i) => {
    c.rank = i + 1;
  });
  for (const c of result.cases) if (c.validity !== 'valid') c.rank = 0;
  const best = order.find((c) => c.feasible);
  result.bestIndex = best ? best.index : null;
  result.excluded = excluded;
}

/** Run a complete sweep synchronously (Vitest / benchmark / worker chunk). */
export function runSweep(
  project: ProjectFile,
  config: SweepConfig,
  options: {
    onCase?: (done: number, total: number, last: SweepCaseResult) => void;
    shouldCancel?: () => boolean;
    importedMeshes?: Record<string, import('./cad/imported').ImportedMeshData | undefined>;
  } = {},
): SweepResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const valuesA = axisValues(config.axes[0]);
  const valuesB = config.axes[1] ? axisValues(config.axes[1]) : [null];
  const total = Math.min(SWEEP_MAX_CASES, valuesA.length * valuesB.length);
  const cases: SweepCaseResult[] = [];
  let cancelled = false;
  outer: for (let bi = 0; bi < valuesB.length; bi++) {
    for (let ai = 0; ai < valuesA.length; ai++) {
      if (cases.length >= total) break outer;
      if (options.shouldCancel?.()) {
        cancelled = true;
        break outer;
      }
      const c = executeSweepCase(project, config, cases.length, valuesA[ai], valuesB[bi], options.importedMeshes);
      cases.push(c);
      options.onCase?.(cases.length, total, c);
    }
  }
  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  const result: SweepResult = {
    config,
    cases,
    objective: config.objective,
    bestIndex: null,
    excluded: [],
    projectRevision: 0,
    configHash: '',
    runId: '',
    totalRays: cases.length * config.rayCount,
    elapsedMs: elapsed,
    throughput: elapsed > 0 ? (cases.length * config.rayCount * 1000) / elapsed : 0,
    cancelled,
    caseLimitReached: valuesA.length * valuesB.length > SWEEP_MAX_CASES,
  };
  rankSweep(result);
  return result;
}

export function defaultSweepConfig(project: ProjectFile): SweepConfig {
  return {
    axes: [{ param: 'pitch', start: 3, end: 8, step: 0.5 }],
    rayCount: Math.min(10000, project.simulation.rayCount),
    seed: project.simulation.randomSeed,
    objective: 'balanced',
    constraints: { minUniformity: 0, maxMixingMm: null },
  };
}

const csvNum = (v: number | null, digits = 6): string =>
  v == null || !Number.isFinite(v) ? '' : v.toFixed(digits);

/** Sweep result CSV (WO-06 §10.3). */
export function sweepCsv(result: SweepResult): string {
  const defA = sweepParam(result.config.axes[0].param);
  const defB = result.config.axes[1] ? sweepParam(result.config.axes[1].param) : null;
  const header = [
    'case',
    `var_a_${defA.id}`,
    `var_a_unit`,
    ...(defB ? [`var_b_${defB.id}`, 'var_b_unit'] : []),
    'input_power_W',
    'coupling_efficiency',
    'reflector_assisted_fraction',
    'guided_power_W',
    'detector_power_density_W_mm2',
    'uniformity_min_max',
    'uniformity_cv',
    'hot_spot_ratio',
    'mixing_distance_mm',
    'mixing_threshold',
    'mixing_noise_rel',
    'top_leakage_W',
    'bottom_leakage_W',
    'side_leakage_W',
    'output_efficiency',
    'extraction_efficiency',
    'output_uniformity',
    'net_output_power_W',
    'end_face_leakage_W',
    'pattern_absorption_W',
    'output_uniformity_confidence',
    'absorbed_W',
    'residual_W',
    'energy_balance_rel',
    'energy_conservation_rel',
    'rays',
    'elapsed_ms',
    'score',
    'rank',
    'feasible',
    'best',
    'validity',
    'uniformity_confidence',
    'zero_hit_bin_ratio',
    'effective_sample_size',
    'rel_noise',
  ].join(',');
  const rows = result.cases.map((c) => {
    const u = c.kpi.uniformity;
    const confidence = u?.confidence.level ?? 'no-power';
    return [
      c.index,
      c.a,
      defA.unit,
      ...(defB ? [c.b ?? '', defB.unit] : []),
      csvNum(c.inputPower),
      csvNum(c.kpi.couplingEfficiency),
      csvNum(c.kpi.reflectorAssistedFraction),
      csvNum(c.kpi.guidedPower),
      csvNum(c.kpi.guidedPowerDensity),
      csvNum(u?.uniformity ?? null),
      csvNum(u?.cv ?? null),
      csvNum(u?.hotSpot ?? null),
      csvNum(c.kpi.mixing.distanceMm),
      csvNum(c.kpi.mixing.threshold),
      csvNum(c.kpi.mixing.noiseRel),
      csvNum(c.kpi.leakage.top),
      csvNum(c.kpi.leakage.bottom),
      csvNum(c.kpi.leakage.side),
      csvNum(c.output?.outputEfficiency ?? null),
      csvNum(c.output?.extractionEfficiency ?? null),
      csvNum(c.output?.uniformity?.uniformity ?? null),
      csvNum(c.output?.netOutputPower ?? null),
      csvNum(c.output?.endFaceLeakage ?? null),
      csvNum(c.output?.patternAbsorption ?? null),
      c.output?.uniformity?.confidence.level ?? '',
      csvNum(c.kpi.absorbed),
      csvNum(c.kpi.residual),
      csvNum(c.kpi.energyBalanceRelError),
      csvNum(c.kpi.energyConservationRelError),
      c.kpi.rayCount,
      c.elapsedMs.toFixed(1),
      c.score.toFixed(6),
      c.rank,
      c.feasible ? 1 : 0,
      result.bestIndex === c.index ? 1 : 0,
      c.validity,
      confidence,
      u?.confidence.zeroHitRatio ?? '',
      u?.confidence.effectiveSampleSize ?? '',
      u?.confidence.relNoise ?? '',
    ].join(',');
  });
  return `${header}\n${rows.join('\n')}\n`;
}
