/**
 * GEISLI Engine v2.0 — Optical Analysis Workbench KPIs (RC2).
 *
 * Definitions (also documented in docs/PHYSICS-SPEC.md §KPI):
 *
 *   Coupling efficiency  = first-entry coupled power / initial power
 *                          (re-entry into the LGP is never counted twice,
 *                          PHY-FIX-05).
 *   Guided power         = detector flux under the configured crossing mode
 *                          (forward − backward for “net”).
 *   Power density        = detector flux / detector area  [W/mm²]
 *   Uniformity (min/max) = min(bin power) / max(bin power) over the *whole*
 *                          evaluation ROI. Zero-power bins are NOT removed
 *                          (PHY-FIX-01): an unlit bin is a physical result,
 *                          not a sampling artefact.
 *   CV                   = standard deviation / mean of the bin densities.
 *   Hot spot ratio       = max(bin density) / mean(bin density).
 *   Mixing distance      = first X where min/max uniformity across the LGP width
 *                          reaches the threshold for `mixingConsecutive`
 *                          consecutive x-stations, *with sufficient sampling
 *                          confidence*. A low-confidence station can never
 *                          confirm a PASS (ADD-02).
 *
 * Sampling is reported separately from uniformity (ADD-02):
 *   zero-hit bin ratio, weighted effective sample size (Σw)²/Σw² and relative
 *   statistical noise 1/√(rays per bin) are combined into a confidence level.
 *
 * No quantity here is a luminance: the analysis is an optical power density,
 * never a BLU exit-face luminance (WO-04 §8.3 / §17).
 */
import { cellCentre, detectorPower, primaryGrid } from './detector';
import type { DetectionResult, DetectorGrid } from './detector';
import { confidenceThresholds } from './project';
import type { ConfidenceThresholds, ProjectFile } from './project';
import type { ExtractionAccounting, OutputSurfaceAccounting, TraceResult } from './types';

export type ConfidenceLevel = 'high' | 'medium' | 'insufficient' | 'no-power';

export interface SamplingConfidence {
  level: ConfidenceLevel;
  /** Bins evaluated inside the ROI. */
  bins: number;
  /** Bins whose power is exactly zero (counted, never excluded). */
  zeroBins: number;
  zeroHitRatio: number;
  /** (Σw)² / Σw² over the evaluated bins — Kish effective sample size. */
  effectiveSampleSize: number;
  /** Crossing count inside the ROI. */
  rays: number;
  raysPerBin: number;
  /** 1 / sqrt(rays per bin) — statistical noise estimate. */
  relNoise: number;
  /** Plain-language reasons for a reduced level. */
  reasons: string[];
}

export interface UniformityStats {
  min: number;
  max: number;
  mean: number;
  /** min / max (1 = perfectly uniform); null when no bin carries power. */
  uniformity: number | null;
  /** Coefficient of variation σ/μ. */
  cv: number;
  /** max / mean (1 = no hot spot). */
  hotSpot: number;
  cells: number;
  rays: number;
  /** 1 / sqrt(mean rays per qualifying cell) — statistical noise indicator. */
  relNoise: number;
  /**
   * Evaluation basis. A YZ / entrance cross-section is integrated over Z and
   * evaluated as the LED-pitch (Y) profile, which is the physically meaningful
   * uniformity for an edge-lit light guide. Other detectors use 2-D cells.
   */
  basis: 'cell-2d' | 'y-column' | 'roi-end y-scan';
  /** Effective number of evaluation cells along the analysed axis. */
  evaluationCells: number;
  /** Number of zero-power bins that entered the evaluation. */
  zeroBins: number;
  confidence: SamplingConfidence;
  /** True only when the value is physically valid AND sampling is sufficient. */
  valid: boolean;
}

export interface MixingReport {
  distanceMm: number | null;
  threshold: number;
  consecutive: number;
  /** Number of x-stations evaluated. */
  stations: number;
  /** Relative statistical noise at the mixing station (0..1). */
  noiseRel: number;
  /** True when the threshold was reached with sufficient confidence. */
  achieved: boolean;
  status: 'achieved' | 'not-reached' | 'insufficient-sampling';
  /** Confidence at the reported station (or at the last station). */
  confidence: SamplingConfidence | null;
  /** True when the threshold was met but sampling could not confirm it. */
  thresholdMetWithoutConfidence: boolean;
}

export interface StationSeries {
  x: number;
  /** min/max uniformity across Y at this station (NaN when unresolvable). */
  uniformity: number;
  /** Forward power crossing the station, W (LGP-internal segments only). */
  guidedPower: number;
  /** Mean crossings per bin at this station. */
  raysPerBin: number;
  /** 1/sqrt(raysPerBin). */
  relNoise: number;
  /** Zero-power bins at this station (included in uniformity). */
  zeroBins: number;
  confidence: ConfidenceLevel;
}

export interface RoiUniformity {
  stats: UniformityStats;
  /** X of the evaluation station (mm). */
  stationX: number;
  stationIndex: number;
}

const EPS = 1e-15;

function confidenceOf(
  bins: number,
  zeroBins: number,
  rays: number,
  weights: ArrayLike<number>,
  thresholds: ConfidenceThresholds,
  convergenceDelta: number | null = null,
): SamplingConfidence {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    sum += w;
    sumSq += w * w;
  }
  const effectiveSampleSize = sumSq > 0 ? (sum * sum) / sumSq : 0;
  const raysPerBin = bins > 0 ? rays / bins : 0;
  const relNoise = raysPerBin > 0 ? 1 / Math.sqrt(raysPerBin) : 1;
  const zeroHitRatio = bins > 0 ? zeroBins / bins : 1;
  const reasons: string[] = [];
  if (sum <= 0) {
    return {
      level: 'no-power',
      bins,
      zeroBins,
      zeroHitRatio,
      effectiveSampleSize: 0,
      rays,
      raysPerBin,
      relNoise,
      reasons: ['no optical power inside the evaluation ROI'],
    };
  }
  if (effectiveSampleSize < thresholds.minEffectiveSamples) {
    reasons.push(
      `effective sample size ${effectiveSampleSize.toFixed(1)} < ${thresholds.minEffectiveSamples}`,
    );
  }
  if (zeroHitRatio > thresholds.maxZeroHitRatio) {
    reasons.push(
      `zero-hit bin ratio ${(zeroHitRatio * 100).toFixed(1)} % > ${(thresholds.maxZeroHitRatio * 100).toFixed(1)} %`,
    );
  }
  if (relNoise > thresholds.maxRelNoise) {
    reasons.push(
      `relative noise ${(relNoise * 100).toFixed(1)} % > ${(thresholds.maxRelNoise * 100).toFixed(1)} %`,
    );
  }
  const maxDelta = thresholds.maxConvergenceDelta ?? 0.05;
  if (convergenceDelta != null && Math.abs(convergenceDelta) > maxDelta) {
    reasons.push(
      `ray-count convergence: half-run vs full-run uniformity differs by ${(Math.abs(convergenceDelta) * 100).toFixed(1)} pp > ${(maxDelta * 100).toFixed(1)} pp`,
    );
  }
  const level: ConfidenceLevel = reasons.length > 0 ? 'insufficient' : 'high';
  return {
    level,
    bins,
    zeroBins,
    zeroHitRatio,
    effectiveSampleSize,
    rays,
    raysPerBin,
    relNoise,
    reasons,
  };
}

/**
 * Uniformity of the guided Y profile at the ROI end (last x-station at or
 * before ROI end). This is the mixed-light uniformity the design is judged on;
 * the primary detector sits at the shading edge (WO-04 §8.3) where uniformity
 * is still developing.
 *
 * PHY-FIX-01: every bin of the ROI enters the statistics, including bins with
 * exactly zero power. `[100,100,0,0,100,100,0,0]` therefore reports 0 %, never
 * 100 %. When the whole ROI is dark the uniformity is null, not a number.
 */
export function roiUniformity(
  detection: DetectionResult,
  project: ProjectFile,
): RoiUniformity | null {
  const scan = detection.xScan;
  if (!scan || scan.stations === 0) return null;
  const thresholds = confidenceThresholds(project);
  const step = (scan.xMax - scan.xMin) / scan.stations;
  let station = scan.stations - 1;
  for (let s = 0; s < scan.stations; s++) {
    const x = scan.xMin + (s + 0.5) * step;
    if (x <= project.analysis.roiEndX + 1e-9) station = s;
    else break;
  }
  return stationStats(detection, station, thresholds);
}

/**
 * PHY-FIX-01 core: min/max uniformity of a bin-power profile.
 *
 * Every bin enters the evaluation. A zero-power bin is a physical result, so
 * `[100,100,0,0,100,100,0,0]` is 0 %, never 100 %. An all-zero profile has no
 * valid uniformity at all (null), and the sampling confidence is reported
 * separately so a sparse measurement can never be read as a PASS.
 */
export function uniformityOfBins(
  powers: ArrayLike<number>,
  raysPerBin: ArrayLike<number>,
  thresholds: ConfidenceThresholds,
  basis: UniformityStats['basis'] = 'roi-end y-scan',
  convergenceDelta: number | null = null,
): UniformityStats {
  const bins = powers.length;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let zeroBins = 0;
  let rays = 0;
  const weights = new Float64Array(bins);
  for (let b = 0; b < bins; b++) {
    const d = powers[b];
    weights[b] = d;
    rays += raysPerBin[b] ?? 0;
    if (d <= 0) {
      zeroBins++;
      min = 0;
      continue;
    }
    min = Math.min(min, d);
    max = Math.max(max, d);
    sum += d;
    sumSq += d * d;
  }
  const mean = bins > 0 ? sum / bins : 0;
  const variance = Math.max(0, sumSq / bins - mean * mean);
  const sd = Math.sqrt(variance);
  const confidence = confidenceOf(bins, zeroBins, rays, weights, thresholds, convergenceDelta);
  const hasPower = max > 0 && Number.isFinite(max);
  const uniformity = hasPower ? (min === Infinity ? 0 : min / max) : null;
  return {
    min: hasPower ? (min === Infinity ? 0 : min) : 0,
    max: hasPower ? max : 0,
    mean,
    uniformity,
    cv: mean > EPS ? sd / mean : 0,
    hotSpot: mean > EPS ? max / mean : 0,
    cells: bins,
    rays,
    relNoise: confidence.relNoise,
    basis,
    evaluationCells: bins,
    zeroBins,
    confidence,
    valid: uniformity != null && confidence.level !== 'insufficient',
  };
}

function stationStats(
  detection: DetectionResult,
  station: number,
  thresholds: ConfidenceThresholds,
): RoiUniformity {
  const scan = detection.xScan;
  const step = (scan.xMax - scan.xMin) / scan.stations;
  const bins = scan.bins;
  const powers = new Float64Array(bins);
  const counts = new Float64Array(bins);
  for (let b = 0; b < bins; b++) {
    const idx = station * bins + b;
    // Forward guided power only: the ROI uniformity is the mixed forward flux.
    powers[b] = scan.forward[idx];
    counts[b] = scan.count[idx];
  }
  const stats = uniformityOfBins(powers, counts, thresholds, 'roi-end y-scan', detection.convergence?.delta ?? null);
  return {
    stationX: scan.xMin + (station + 0.5) * step,
    stationIndex: station,
    stats,
  };
}

export interface KpiReport {
  initialPower: number;
  coupledPower: number;
  couplingEfficiency: number;
  directCoupledPower: number;
  reflectorCoupledPower: number;
  reflectorAssistedFraction: number;
  /** PHY-FIX-05 — entrance Fresnel accounting (W). */
  entrance: {
    incident: number;
    reflected: number;
    transmitted: number;
    firstEntry: number;
    reEntry: number;
  };
  detector: {
    id: string;
    name: string;
    type: DetectorGrid['type'];
    position: number;
    areaMm2: number;
    forwardPower: number;
    backwardPower: number;
    power: number;
    powerDensity: number;
    rayCount: number;
  } | null;
  guidedPower: number;
  guidedPowerDensity: number;
  /** Mixed-light uniformity at the ROI end (headline KPI). */
  uniformity: UniformityStats | null;
  uniformityStationX: number | null;
  uniformityBins: number | null;
  /** Uniformity measured on the primary detector grid itself (shading edge). */
  detectorUniformity: UniformityStats | null;
  /** Explicit alias — shading-edge uniformity is never mixed with ROI-end. */
  shadingEdgeUniformity: UniformityStats | null;
  mixing: MixingReport;
  roi: { x0: number; x1: number };
  grid: { nu: number; nv: number } | null;
  rayCount: number;
  leakage: { top: number; bottom: number; side: number };
  /** LGP-external X-direction flux seen by the virtual scan (W, not guided). */
  externalXFlux: { forward: number; backward: number };
  absorbed: number;
  residual: number;
  terminated: number;
  energyBalanceError: number;
  energyBalanceRelError: number;
  /** R2.1 CP5 — RR weight adjustment carried by the buckets (W, gained − killed). */
  estimatorAdjustmentPower: number;
  /** R2.1 CP5 — initial + adjustment − accounted (W); the physics check. */
  energyConservationError: number;
  /** R2.1 CP5 — energyConservationError / initial. */
  energyConservationRelError: number;
}

/** Cell values of a detector grid under its crossing mode, W/mm². */
export function cellDensities(grid: DetectorGrid): Float32Array {
  const out = new Float32Array(grid.forward.length);
  for (let i = 0; i < out.length; i++) {
    const value =
      grid.crossings === 'forward'
        ? grid.forward[i]
        : grid.crossings === 'backward'
          ? grid.backward[i]
          : Math.max(0, grid.forward[i] - grid.backward[i]);
    out[i] = value / grid.cellArea;
  }
  return out;
}

/** Total detector flux under its crossing mode (W). */
export function gridPower(grid: DetectorGrid): number {
  const { forward, backward, net } = detectorPower(grid);
  if (grid.crossings === 'forward') return forward;
  if (grid.crossings === 'backward') return backward;
  return net;
}

const inRoi = (grid: DetectorGrid, u: number, project: ProjectFile): boolean => {
  // ROI is an X interval. Only detectors whose u axis is X have an X extent.
  if (grid.uAxis !== 0) return true;
  return u >= project.analysis.roiStartX - 1e-9 && u <= project.analysis.roiEndX + 1e-9;
};

/**
 * Uniformity statistics over the ROI of a detector grid.
 *
 * PHY-FIX-01: cells are no longer dropped because of a low crossing count; a
 * zero-power cell is part of the physical result. Sampling scarcity is reported
 * through `confidence` instead of silently inflating the uniformity.
 */
export function uniformityStats(
  grid: DetectorGrid,
  project: ProjectFile,
): UniformityStats | null {
  const thresholds = confidenceThresholds(project);
  const densities = cellDensities(grid);
  const collapseV = (grid.type === 'yz-plane' || grid.type === 'entrance') && grid.nv > 1;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let cells = 0;
  let zeroBins = 0;
  let rays = 0;
  const weights: number[] = [];
  if (collapseV) {
    for (let iu = 0; iu < grid.nu; iu++) {
      let value = 0;
      let count = 0;
      for (let iv = 0; iv < grid.nv; iv++) {
        const i = iv * grid.nu + iu;
        value += grid.forward[i];
        count += grid.count[i];
      }
      const { u } = cellCentre(grid, iu, Math.floor(grid.nv / 2));
      if (!inRoi(grid, u, project)) continue;
      const d = value / grid.nv / grid.cellArea;
      weights.push(d);
      cells++;
      rays += count;
      if (d <= 0) {
        zeroBins++;
        min = 0;
        continue;
      }
      min = Math.min(min, d);
      max = Math.max(max, d);
      sum += d;
      sumSq += d * d;
    }
  } else {
    for (let iv = 0; iv < grid.nv; iv++) {
      for (let iu = 0; iu < grid.nu; iu++) {
        const i = iv * grid.nu + iu;
        const { u } = cellCentre(grid, iu, iv);
        if (!inRoi(grid, u, project)) continue;
        const d = densities[i];
        weights.push(d);
        cells++;
        rays += grid.count[i];
        if (d <= 0) {
          zeroBins++;
          min = 0;
          continue;
        }
        min = Math.min(min, d);
        max = Math.max(max, d);
        sum += d;
        sumSq += d * d;
      }
    }
  }
  const mean = cells > 0 ? sum / cells : 0;
  const variance = Math.max(0, sumSq / cells - mean * mean);
  const sd = Math.sqrt(variance);
  const confidence = confidenceOf(cells, zeroBins, rays, weights, thresholds);
  const hasPower = max > 0 && Number.isFinite(max);
  const uniformity = hasPower ? (min === Infinity ? 0 : min / max) : null;
  return {
    min: hasPower ? (min === Infinity ? 0 : min) : 0,
    max: hasPower ? max : 0,
    mean,
    uniformity,
    cv: mean > EPS ? sd / mean : 0,
    hotSpot: mean > EPS ? max / mean : 0,
    cells,
    rays,
    relNoise: confidence.relNoise,
    basis: collapseV ? 'y-column' : 'cell-2d',
    evaluationCells: cells,
    zeroBins,
    confidence,
    valid: uniformity != null && confidence.level !== 'insufficient',
  };
}

/**
 * X-position profiles from the virtual scan: guided power and the min/max
 * uniformity across Y at each station. Used by the mixing distance and the
 * two X charts.
 */
export function xScanSeries(detection: DetectionResult, project: ProjectFile): StationSeries[] {
  const scan = detection.xScan;
  const thresholds = confidenceThresholds(project);
  const step = scan.stations > 0 ? (scan.xMax - scan.xMin) / scan.stations : 0;
  const out: StationSeries[] = [];
  for (let s = 0; s < scan.stations; s++) {
    let min = Infinity;
    let max = -Infinity;
    let rays = 0;
    let forward = 0;
    let backward = 0;
    let zeroBins = 0;
    const weights: number[] = [];
    for (let b = 0; b < scan.bins; b++) {
      const idx = s * scan.bins + b;
      const f = scan.forward[idx];
      forward += f;
      backward += scan.backward[idx];
      weights.push(f);
      rays += scan.count[idx];
      if (f <= 0) {
        zeroBins++;
        min = 0;
        continue;
      }
      min = Math.min(min, f);
      max = Math.max(max, f);
    }
    const confidence = confidenceOf(
      scan.bins,
      zeroBins,
      rays,
      weights,
      thresholds,
      detection.convergence?.delta ?? null,
    );
    const hasPower = max > 0;
    const raysPerBin = scan.bins > 0 ? rays / scan.bins : 0;
    out.push({
      x: scan.xMin + (s + 0.5) * step,
      uniformity: hasPower ? (min === Infinity ? 0 : min / max) : Number.NaN,
      guidedPower: forward - backward,
      raysPerBin,
      relNoise: raysPerBin > 0 ? 1 / Math.sqrt(raysPerBin) : 1,
      zeroBins,
      confidence: confidence.level,
    });
  }
  return out;
}

/**
 * First X with `consecutive` stations at or above the uniformity threshold.
 *
 * ADD-02: a station whose sampling confidence is insufficient can never
 * confirm the threshold. When the threshold is met only on low-confidence
 * stations the report says so instead of returning a PASS.
 */
export function mixingDistance(
  detection: DetectionResult,
  project: ProjectFile,
): MixingReport {
  const threshold = project.analysis.uniformityThreshold;
  const consecutive = Math.max(1, Math.round(project.analysis.mixingConsecutive));
  const series = xScanSeries(detection, project);
  const thresholds = confidenceThresholds(project);
  let distanceMm: number | null = null;
  let metWithoutConfidence = false;
  for (let s = 0; s + consecutive <= series.length; s++) {
    let ok = true;
    let confident = true;
    for (let k = 0; k < consecutive; k++) {
      const station = series[s + k];
      if (!Number.isFinite(station.uniformity) || station.uniformity < threshold) {
        ok = false;
        break;
      }
      if (station.confidence === 'insufficient' || station.confidence === 'no-power') {
        confident = false;
      }
    }
    if (!ok) continue;
    if (!confident) {
      metWithoutConfidence = true;
      continue;
    }
    distanceMm = series[s].x;
    break;
  }
  const at =
    distanceMm != null
      ? series.find((p) => p.x >= distanceMm!)
      : series[series.length - 1];
  let confidence: SamplingConfidence | null = null;
  if (at) {
    let zeroBins = 0;
    let rays = 0;
    const weights: number[] = [];
    const scan = detection.xScan;
    const step = scan.stations > 0 ? (scan.xMax - scan.xMin) / scan.stations : 0;
    const station = Math.max(
      0,
      Math.min(scan.stations - 1, Math.round((at.x - scan.xMin) / (step || 1) - 0.5)),
    );
    for (let b = 0; b < scan.bins; b++) {
      const idx = station * scan.bins + b;
      const f = scan.forward[idx];
      weights.push(f);
      rays += scan.count[idx];
      if (f <= 0) zeroBins++;
    }
    confidence = confidenceOf(
      scan.bins,
      zeroBins,
      rays,
      weights,
      thresholds,
      detection.convergence?.delta ?? null,
    );
  }
  const status: MixingReport['status'] =
    distanceMm != null ? 'achieved' : metWithoutConfidence ? 'insufficient-sampling' : 'not-reached';
  return {
    distanceMm,
    threshold,
    consecutive,
    stations: series.length,
    noiseRel: at?.relNoise ?? 1,
    achieved: distanceMm != null,
    status,
    confidence,
    thresholdMetWithoutConfidence: metWithoutConfidence,
  };
}

/** Build the complete KPI report for a trace result. */
export function computeKpi(result: TraceResult, project: ProjectFile): KpiReport {
  const energy = result.energy;
  const detection = result.detection;
  const grid = primaryGrid(detection);
  const roiU = roiUniformity(detection, project);
  const uniformity = roiU?.stats ?? null;
  const detectorUniformity = grid ? uniformityStats(grid, project) : null;
  const power = grid ? gridPower(grid) : 0;
  const dp = grid ? detectorPower(grid) : { forward: 0, backward: 0, net: 0 };
  const coupled = energy.coupledPower;
  return {
    initialPower: energy.initial,
    coupledPower: coupled,
    couplingEfficiency: energy.initial > 0 ? coupled / energy.initial : 0,
    directCoupledPower: energy.coupledDirectPower,
    reflectorCoupledPower: energy.coupledReflectorPower,
    reflectorAssistedFraction: energy.initial > 0 ? energy.coupledReflectorPower / energy.initial : 0,
    entrance: energy.entrance ?? {
      incident: 0,
      reflected: 0,
      transmitted: 0,
      firstEntry: 0,
      reEntry: 0,
    },
    detector: grid
      ? {
          id: grid.id,
          name: grid.name,
          type: grid.type,
          position: grid.position,
          areaMm2: grid.area,
          forwardPower: dp.forward,
          backwardPower: dp.backward,
          power,
          powerDensity: grid.area > 0 ? power / grid.area : 0,
          rayCount: grid.count.reduce((a, b) => a + b, 0),
        }
      : null,
    guidedPower: power,
    guidedPowerDensity: grid && grid.area > 0 ? power / grid.area : 0,
    uniformity,
    uniformityStationX: roiU?.stationX ?? null,
    uniformityBins: roiU ? detection.xScan.bins : null,
    detectorUniformity,
    shadingEdgeUniformity: detectorUniformity,
    mixing: mixingDistance(detection, project),
    roi: { x0: project.analysis.roiStartX, x1: project.analysis.roiEndX },
    grid: grid ? { nu: grid.nu, nv: grid.nv } : null,
    rayCount: result.summary.rays,
    leakage: {
      top: energy.topLeakage,
      bottom: energy.bottomLeakage,
      side: energy.sideLeakage,
    },
    externalXFlux: {
      forward: detection.xScan.externalForward ?? 0,
      backward: detection.xScan.externalBackward ?? 0,
    },
    absorbed: energy.absorbed,
    residual: energy.residual,
    terminated: energy.terminated,
    energyBalanceError: energy.balanceError,
    energyBalanceRelError: energy.relativeError,
    estimatorAdjustmentPower: energy.estimator?.netAdjustment ?? 0,
    energyConservationError: energy.conservationError,
    energyConservationRelError: energy.conservationRelError,
  };
}

/**
 * LED-pitch (Y) profile of a detector: flux integrated over the other axis.
 * Returns cell-centre coordinates along Y and the density profile (W/mm²).
 */
export function profileAlongU(grid: DetectorGrid): { values: Float32Array; centres: Float32Array } {
  const densities = cellDensities(grid);
  const values = new Float32Array(grid.nu);
  const centres = new Float32Array(grid.nu);
  for (let iu = 0; iu < grid.nu; iu++) {
    let sum = 0;
    for (let iv = 0; iv < grid.nv; iv++) sum += densities[iv * grid.nu + iu];
    values[iu] = sum / Math.max(1, grid.nv);
    centres[iu] = grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin);
  }
  return { values, centres };
}

/** Thickness (Z) profile of a detector: flux integrated over the other axis. */
export function profileAlongV(grid: DetectorGrid): { values: Float32Array; centres: Float32Array } {
  const densities = cellDensities(grid);
  const values = new Float32Array(grid.nv);
  const centres = new Float32Array(grid.nv);
  for (let iv = 0; iv < grid.nv; iv++) {
    let sum = 0;
    for (let iu = 0; iu < grid.nu; iu++) sum += densities[iv * grid.nu + iu];
    values[iv] = sum / Math.max(1, grid.nu);
    centres[iv] = grid.vMin + ((iv + 0.5) / grid.nv) * (grid.vMax - grid.vMin);
  }
  return { values, centres };
}

/**
 * R2.1 CP3 — Surface Output KPI block (WP-06 §6.3).
 *
 * Efficiency numerators/denominators are explicit:
 *   Output Efficiency     = net top-surface output / LED input power
 *   Extraction Efficiency = net top-surface output / first-entry coupled power
 * Residual power and cumulative transmitted power are never mixed.
 */
export interface OutputKpiReport {
  inputPower: number;
  coupledPower: number;
  surface: OutputSurfaceAccounting | null;
  extraction: ExtractionAccounting | null;
  /** Net Surface Output Power (transmitted − re-entered), W. */
  netOutputPower: number;
  /** Power that finally left the assembly through the top face, W. */
  finalEscapedPower: number;
  outputEfficiency: number;
  extractionEfficiency: number;
  uniformity: UniformityStats | null;
  /** Y-column (LED pitch) uniformity of the ROI-integrated output — BLU metric. */
  columnUniformity: UniformityStats | null;
  meanPowerDensity: number;
  outputCv: number;
  hotSpotRatio: number;
  /** Power that finally left the assembly through the LGP end face, W. */
  endFaceLeakage: number;
  /** Power absorbed by the extraction pattern itself, W. */
  patternAbsorption: number;
  patternInteractions: number;
  outputGrid: DetectorGrid | null;
  roiAreaMm2: number;
  roi: { x0: number; x1: number };
  rayCount: number;
  energyBalanceRelError: number;
  /** R2.1 CP5 — RR weight adjustment / conservation error (see analysis KPI). */
  estimatorAdjustmentPower: number;
  energyConservationRelError: number;
}

/** The output measurement plane of a run (Output XY detector, else xy-surface). */
export function outputDetectorGrid(detection: DetectionResult): DetectorGrid | null {
  return (
    detection.detectors.find((d) => d.type === 'output-xy') ??
    detection.detectors.find((d) => d.type === 'xy-surface') ??
    detection.detectors.find((d) => d.uAxis === 0 && d.vAxis === 1 && d.axis === 2) ??
    null
  );
}

/** Surface-output statistics (heatmap grid over the ROI, zero bins included). */
export function outputUniformityStats(
  grid: DetectorGrid,
  project: ProjectFile,
): UniformityStats | null {
  if (!grid || grid.nu < 1 || grid.nv < 1) return null;
  const thresholds = confidenceThresholds(project);
  const x0 = project.analysis.roiStartX;
  const x1 = project.analysis.roiEndX;
  const powers: number[] = [];
  const counts: number[] = [];
  for (let iv = 0; iv < grid.nv; iv++) {
    for (let iu = 0; iu < grid.nu; iu++) {
      const cell = iv * grid.nu + iu;
      const { u } = cellCentre(grid, iu, iv);
      if (u < x0 - 1e-9 || u > x1 + 1e-9) continue;
      const value =
        grid.crossings === 'forward'
          ? grid.forward[cell]
          : grid.crossings === 'backward'
            ? grid.backward[cell]
            : Math.max(0, grid.forward[cell] - grid.backward[cell]);
      powers.push(value);
      counts.push(grid.count[cell]);
    }
  }
  if (powers.length === 0) return null;
  return uniformityOfBins(powers, counts, thresholds, 'cell-2d');
}

/**
 * Y-column uniformity of the output over the ROI (integrate X, compare Y).
 *
 * A 2-D min/max over a fine grid is dominated by zero bins at PoC ray counts, so
 * the design-facing BLU figure is also reported as the LED-pitch profile with
 * every column entering the statistics.
 */
export function outputColumnUniformity(
  grid: DetectorGrid,
  project: ProjectFile,
): UniformityStats | null {
  if (!grid || grid.nv < 2) return null;
  const thresholds = confidenceThresholds(project);
  const x0 = project.analysis.roiStartX;
  const x1 = project.analysis.roiEndX;
  const powers: number[] = [];
  const counts: number[] = [];
  for (let iv = 0; iv < grid.nv; iv++) {
    let value = 0;
    let count = 0;
    let cells = 0;
    for (let iu = 0; iu < grid.nu; iu++) {
      const { u } = cellCentre(grid, iu, iv);
      if (u < x0 - 1e-9 || u > x1 + 1e-9) continue;
      const cell = iv * grid.nu + iu;
      const cellValue =
        grid.crossings === 'backward'
          ? grid.backward[cell]
          : grid.crossings === 'net'
            ? Math.max(0, grid.forward[cell] - grid.backward[cell])
            : grid.forward[cell];
      value += cellValue;
      count += grid.count[cell];
      cells++;
    }
    if (cells === 0) continue;
    powers.push(value / cells);
    counts.push(count);
  }
  if (powers.length === 0) return null;
  return uniformityOfBins(powers, counts, thresholds, 'y-column');
}

/** Total Surface Output KPI report for one trace result. */
export function computeOutputKpi(result: TraceResult, project: ProjectFile): OutputKpiReport {
  const energy = result.energy;
  const surface = energy.output ?? null;
  const extraction = energy.extraction ?? null;
  const grid = outputDetectorGrid(result.detection);
  const netOutput = surface ? surface.netOutput : energy.topLeakage;
  const uniformity = grid ? outputUniformityStats(grid, project) : null;
  const columnUniformity = grid ? outputColumnUniformity(grid, project) : null;
  const input = energy.initial;
  const coupled = energy.coupledPower;
  const roi = { x0: project.analysis.roiStartX, x1: project.analysis.roiEndX };
  let roiPower = 0;
  let roiArea = 0;
  if (grid) {
    for (let iv = 0; iv < grid.nv; iv++) {
      for (let iu = 0; iu < grid.nu; iu++) {
        const cell = iv * grid.nu + iu;
        const { u } = cellCentre(grid, iu, iv);
        if (u < roi.x0 - 1e-9 || u > roi.x1 + 1e-9) continue;
        const value =
          grid.crossings === 'forward'
            ? grid.forward[cell]
            : grid.crossings === 'backward'
              ? grid.backward[cell]
              : Math.max(0, grid.forward[cell] - grid.backward[cell]);
        roiPower += value;
        roiArea += grid.cellArea;
      }
    }
  }
  return {
    inputPower: input,
    coupledPower: coupled,
    surface,
    extraction,
    netOutputPower: netOutput,
    finalEscapedPower: surface ? surface.finalEscaped : energy.topLeakage,
    outputEfficiency: input > 0 ? netOutput / input : 0,
    extractionEfficiency: coupled > 0 ? netOutput / coupled : 0,
    uniformity,
    columnUniformity,
    meanPowerDensity: roiArea > 0 ? roiPower / roiArea : 0,
    outputCv: uniformity?.cv ?? 0,
    hotSpotRatio: uniformity?.hotSpot ?? 0,
    endFaceLeakage: energy.endFaceLeakage ?? energy.sideLeakage,
    patternAbsorption: extraction?.absorbedPower ?? 0,
    patternInteractions: extraction?.patternInteractions ?? 0,
    outputGrid: grid,
    roiAreaMm2: roiArea,
    roi,
    rayCount: result.summary.rays,
    energyBalanceRelError: energy.relativeError,
    estimatorAdjustmentPower: energy.estimator?.netAdjustment ?? 0,
    energyConservationRelError: energy.conservationRelError,
  };
}

/**
 * R2.1 CP3 — H/V angular distribution of the light that leaves through the top
 * face (air segments after a top-face transmission), 2° bins.
 *
 * H = atan2(dy, dx) (LED pitch plane), V = asin(dz) (thickness plane). Only
 * segments in air are counted, so internal TIR paths never appear as output.
 */
export function angularDistributionHV(
  result: TraceResult,
  binDeg = 4,
): { h: number[]; v: number[]; countsH: number[]; countsV: number[] } {
  const buffer = result.buffer;
  const bins = Math.ceil(180 / binDeg) + 1;
  const countsH = new Array<number>(bins).fill(0);
  const countsV = new Array<number>(bins).fill(0);
  const p = buffer.positions;
  for (let i = 0; i < buffer.count; i++) {
    if (buffer.medium[i] !== 0) continue;
    if (buffer.surfaceId[i] !== 3) continue; // top-face exit leg only
    const o = i * 6;
    const dx = p[o + 3] - p[o];
    const dy = p[o + 4] - p[o + 1];
    const dz = p[o + 5] - p[o + 2];
    const l = Math.hypot(dx, dy, dz) || 1;
    const h = (Math.atan2(dy / l, dx / l) * 180) / Math.PI + 90; // 0…180
    const v = (Math.asin(Math.max(-1, Math.min(1, dz / l))) * 180) / Math.PI + 90; // 0…180
    const ih = Math.min(bins - 1, Math.max(0, Math.floor(h / binDeg)));
    const iv = Math.min(bins - 1, Math.max(0, Math.floor(v / binDeg)));
    countsH[ih] += 1;
    countsV[iv] += 1;
  }
  const angles = countsH.map((_, i) => i * binDeg - 90);
  return { h: angles, v: angles, countsH, countsV };
}

/** Emission-angle histogram of the rendered ray buffer (degrees, 2° bins). */
export function angularHistogram(
  result: TraceResult,
  binDeg = 2,
): { angles: number[]; counts: number[] } {
  const buffer = result.buffer;
  const bins = Math.ceil(90 / binDeg) + 1;
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < buffer.count; i++) {
    const a = Math.min(90, buffer.emissionAngleDeg[i]);
    counts[Math.min(bins - 1, Math.floor(a / binDeg))] += 1;
  }
  return { angles: counts.map((_, i) => i * binDeg), counts };
}
