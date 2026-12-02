/**
 * GEISLI Engine v1.0 — Optical Analysis Workbench KPIs (WO-05).
 *
 * Definitions (also documented in docs/PHYSICS-SPEC.md §KPI):
 *
 *   Coupling efficiency  = coupled power / initial power
 *                          coupled power = Σ transmitted power through the
 *                          entrance face (X = 0), split into direct and
 *                          reflector-assisted with no overlap.
 *   Guided power         = detector flux under the configured crossing mode
 *                          (forward − backward for “net”).
 *   Power density        = detector flux / detector area  [W/mm²]
 *   Uniformity (min/max) = min(cell density) / max(cell density) over ROI cells
 *                          that received at least `minCellRays` crossings.
 *   CV                   = standard deviation / mean of those cell densities.
 *   Hot spot ratio       = max(cell density) / mean(cell density).
 *   Mixing distance      = first X where min/max uniformity across the LGP width
 *                          reaches the user threshold for `mixingConsecutive`
 *                          consecutive x-stations (virtual X-scan).
 *
 * No quantity here is a luminance: the analysis is an optical power density,
 * never a BLU exit-face luminance (WO-04 §8.3 / §17).
 */
import { cellCentre, detectorPower, primaryGrid } from './detector';
import type { DetectionResult, DetectorGrid } from './detector';
import type { ProjectFile } from './project';
import type { TraceResult } from './types';

export interface UniformityStats {
  min: number;
  max: number;
  mean: number;
  /** min / max (1 = perfectly uniform). */
  uniformity: number;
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
}

export interface MixingReport {
  distanceMm: number | null;
  threshold: number;
  consecutive: number;
  /** Number of x-stations evaluated. */
  stations: number;
  /** Relative statistical noise at the mixing station (0..1). */
  noiseRel: number;
  /** True when the threshold was reached inside the LGP. */
  achieved: boolean;
}

export interface StationSeries {
  x: number;
  /** min/max uniformity across Y at this station (NaN when unresolvable). */
  uniformity: number;
  /** Forward power crossing the station, W. */
  guidedPower: number;
  /** Mean crossings per qualifying Y bin at this station. */
  raysPerBin: number;
  /** 1/sqrt(raysPerBin). */
  relNoise: number;
}

export interface RoiUniformity {
  stats: UniformityStats;
  /** X of the evaluation station (mm). */
  stationX: number;
  stationIndex: number;
}

/**
 * Uniformity of the guided Y profile at the ROI end (last x-station at or
 * before ROI end). This is the mixed-light uniformity the design is judged on;
 * the primary detector sits at the shading edge (WO-04 §8.3) where uniformity
 * is still developing.
 */
export function roiUniformity(
  detection: DetectionResult,
  project: ProjectFile,
): RoiUniformity | null {
  const scan = detection.xScan;
  if (!scan || scan.stations === 0) return null;
  const minRays = project.analysis.minCellRays;
  const step = (scan.xMax - scan.xMin) / scan.stations;
  let station = scan.stations - 1;
  for (let s = 0; s < scan.stations; s++) {
    const x = scan.xMin + (s + 0.5) * step;
    if (x <= project.analysis.roiEndX + 1e-9) station = s;
    else break;
  }
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let cells = 0;
  let rays = 0;
  for (let b = 0; b < scan.bins; b++) {
    const idx = station * scan.bins + b;
    if (scan.count[idx] < minRays) continue;
    const d = scan.forward[idx];
    min = Math.min(min, d);
    max = Math.max(max, d);
    sum += d;
    sumSq += d * d;
    cells++;
    rays += scan.count[idx];
  }
  if (cells < 2 || !(max > 0)) return null;
  const mean = sum / cells;
  const sd = Math.sqrt(Math.max(0, sumSq / cells - mean * mean));
  return {
    stationX: scan.xMin + (station + 0.5) * step,
    stationIndex: station,
    stats: {
      min,
      max,
      mean,
      uniformity: max > EPS ? min / max : 0,
      cv: mean > EPS ? sd / mean : 0,
      hotSpot: mean > EPS ? max / mean : 0,
      cells,
      rays,
      relNoise: rays > 0 ? 1 / Math.sqrt(rays / cells) : 1,
      basis: 'roi-end y-scan',
      evaluationCells: cells,
    },
  };
}

export interface KpiReport {
  initialPower: number;
  coupledPower: number;
  couplingEfficiency: number;
  directCoupledPower: number;
  reflectorCoupledPower: number;
  reflectorAssistedFraction: number;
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
  /** Uniformity measured on the primary detector grid itself. */
  detectorUniformity: UniformityStats | null;
  mixing: MixingReport;
  roi: { x0: number; x1: number };
  grid: { nu: number; nv: number } | null;
  rayCount: number;
  leakage: { top: number; bottom: number; side: number };
  absorbed: number;
  residual: number;
  terminated: number;
  energyBalanceError: number;
  energyBalanceRelError: number;
}

const EPS = 1e-15;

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

/** Uniformity statistics over the ROI and cells with enough crossings. */
export function uniformityStats(
  grid: DetectorGrid,
  project: ProjectFile,
  minCellRays = project.analysis.minCellRays,
): UniformityStats | null {
  const densities = cellDensities(grid);
  const collapseV = (grid.type === 'yz-plane' || grid.type === 'entrance') && grid.nv > 1;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let cells = 0;
  let rays = 0;
  if (collapseV) {
    for (let iu = 0; iu < grid.nu; iu++) {
      let value = 0;
      let count = 0;
      for (let iv = 0; iv < grid.nv; iv++) {
        const i = iv * grid.nu + iu;
        // Uniformity of the forward guided flux per Y column; the headline
        // detector power still follows the configured crossing mode.
        value += grid.forward[i];
        count += grid.count[i];
      }
      if (count < minCellRays) continue;
      const { u } = cellCentre(grid, iu, Math.floor(grid.nv / 2));
      if (!inRoi(grid, u, project)) continue;
      const d = value / grid.nv / grid.cellArea;
      min = Math.min(min, d);
      max = Math.max(max, d);
      sum += d;
      sumSq += d * d;
      cells++;
      rays += count;
    }
  } else {
    for (let iv = 0; iv < grid.nv; iv++) {
      for (let iu = 0; iu < grid.nu; iu++) {
        const i = iv * grid.nu + iu;
        if (grid.count[i] < minCellRays) continue;
        const { u } = cellCentre(grid, iu, iv);
        if (!inRoi(grid, u, project)) continue;
        const d = densities[i];
        min = Math.min(min, d);
        max = Math.max(max, d);
        sum += d;
        sumSq += d * d;
        cells++;
        rays += grid.count[i];
      }
    }
  }
  if (cells < 2 || !(max > 0)) {
    return {
      min: 0,
      max: 0,
      mean: 0,
      uniformity: 0,
      cv: 0,
      hotSpot: 0,
      cells,
      rays,
      relNoise: 1,
      basis: collapseV ? 'y-column' : 'cell-2d',
      evaluationCells: cells,
    };
  }
  const mean = sum / cells;
  const variance = Math.max(0, sumSq / cells - mean * mean);
  const sd = Math.sqrt(variance);
  return {
    min,
    max,
    mean,
    uniformity: max > EPS ? min / max : 0,
    cv: mean > EPS ? sd / mean : 0,
    hotSpot: mean > EPS ? max / mean : 0,
    cells,
    rays,
    relNoise: rays > 0 ? 1 / Math.sqrt(rays / cells) : 1,
    basis: collapseV ? 'y-column' : 'cell-2d',
    evaluationCells: cells,
  };
}

/**
 * X-position profiles from the virtual scan: guided power and the min/max
 * uniformity across Y at each station. Used by the mixing distance and the
 * two X charts.
 */
export function xScanSeries(detection: DetectionResult, project: ProjectFile): StationSeries[] {
  const scan = detection.xScan;
  const minRays = project.analysis.minCellRays;
  const step = scan.stations > 0 ? (scan.xMax - scan.xMin) / scan.stations : 0;
  const out: StationSeries[] = [];
  for (let s = 0; s < scan.stations; s++) {
    let min = Infinity;
    let max = -Infinity;
    let cells = 0;
    let rays = 0;
    let forward = 0;
    let backward = 0;
    for (let b = 0; b < scan.bins; b++) {
      const idx = s * scan.bins + b;
      forward += scan.forward[idx];
      backward += scan.backward[idx];
      if (scan.count[idx] < minRays) continue;
      // Uniformity of the forward guided flux across Y at this station.
      const d = scan.forward[idx];
      min = Math.min(min, d);
      max = Math.max(max, d);
      cells++;
      rays += scan.count[idx];
    }
    const guidedPower = forward - backward;
    const raysPerBin = cells > 0 ? rays / cells : 0;
    out.push({
      x: scan.xMin + (s + 0.5) * step,
      uniformity: cells >= 2 && max > 0 ? min / max : Number.NaN,
      guidedPower,
      raysPerBin,
      relNoise: raysPerBin > 0 ? 1 / Math.sqrt(raysPerBin) : 1,
    });
  }
  return out;
}

/** First X with `consecutive` stations at or above the uniformity threshold. */
export function mixingDistance(
  detection: DetectionResult,
  project: ProjectFile,
): MixingReport {
  const threshold = project.analysis.uniformityThreshold;
  const consecutive = Math.max(1, Math.round(project.analysis.mixingConsecutive));
  const series = xScanSeries(detection, project);
  let distanceMm: number | null = null;
  for (let s = 0; s + consecutive <= series.length; s++) {
    let ok = true;
    for (let k = 0; k < consecutive; k++) {
      const u = series[s + k].uniformity;
      if (!Number.isFinite(u) || u < threshold) {
        ok = false;
        break;
      }
    }
    if (ok) {
      distanceMm = series[s].x;
      break;
    }
  }
  const at = distanceMm != null ? series.find((p) => p.x >= distanceMm!) : series[series.length - 1];
  return {
    distanceMm,
    threshold,
    consecutive,
    stations: series.length,
    noiseRel: at?.relNoise ?? 1,
    achieved: distanceMm != null,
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
    mixing: mixingDistance(detection, project),
    roi: { x0: project.analysis.roiStartX, x1: project.analysis.roiEndX },
    grid: grid ? { nu: grid.nu, nv: grid.nv } : null,
    rayCount: result.summary.rays,
    leakage: {
      top: energy.topLeakage,
      bottom: energy.bottomLeakage,
      side: energy.sideLeakage,
    },
    absorbed: energy.absorbed,
    residual: energy.residual,
    terminated: energy.terminated,
    energyBalanceError: energy.balanceError,
    energyBalanceRelError: energy.relativeError,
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
