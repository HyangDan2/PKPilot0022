/**
 * GEISLI Engine v2.0 — non-invasive virtual detectors (WO-04).
 *
 * Detectors are pure observation planes: they never take part in the
 * intersection solver and never remove power from a ray. A crossing is booked
 * into a detector grid (forward / backward flux per cell) and is deliberately
 * NOT part of the energy balance, because it is a non-absorbing observation
 * (WO-10 §14.2, PHY-12).
 *
 * Coordinate mapping
 * ------------------
 *   yz-plane  : normal +X, u = Y, v = Z   — entrance-distance cross-section
 *   xy-surface: normal +Z, u = X, v = Y   — top-face out-coupling map
 *   xz-section: normal +Y, u = X, v = Z   — thickness-direction section
 *   entrance  : normal +X at X = 0, u = Y, v = Z — coupling into the LGP
 */
import { activeLed, type CrossingMode, type DetectorConfig, type DetectorType, type ProjectFile } from './project';
import type { RayClassification } from './types';

export type Axis = 0 | 1 | 2;

export interface ResolvedDetector {
  id: string;
  name: string;
  type: DetectorType;
  enabled: boolean;
  primary: boolean;
  /** Normal axis (0 = X, 1 = Y, 2 = Z). */
  axis: Axis;
  position: number;
  uAxis: Axis;
  vAxis: Axis;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  uScale: number;
  vScale: number;
  nu: number;
  nv: number;
  crossings: CrossingMode;
  classificationFilter: Set<RayClassification> | null;
  sourceFilter: Set<number> | null;
  colorRange: { min: number; max: number } | null;
}

export interface DetectorGrid {
  id: string;
  name: string;
  type: DetectorType;
  axis: Axis;
  position: number;
  uAxis: Axis;
  vAxis: Axis;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  nu: number;
  nv: number;
  crossings: CrossingMode;
  /** Cell area, mm². */
  cellArea: number;
  /** Total plane area, mm². */
  area: number;
  /** Forward-crossing power per cell (W). */
  forward: Float32Array;
  /** Backward-crossing power per cell (W). */
  backward: Float32Array;
  /** Crossing count per cell (forward + backward). */
  count: Uint32Array;
  forwardCount: Uint32Array;
  backwardCount: Uint32Array;
  colorRange: { min: number; max: number } | null;
}

/** Virtual X-scan used for X-profiles and the optical mixing distance. */
export interface XScanGrid {
  xMin: number;
  xMax: number;
  stations: number;
  bins: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
  /**
   * Forward power crossing each station (station * bins + bin), W.
   * PHY-FIX-02: only LGP-internal propagation segments are booked here; light
   * that travels outside the light guide is kept in `externalForward`. 
   */
  forward: Float32Array;
  /** Backward (−X) power crossing each station, W. */
  backward: Float32Array;
  /** Crossing count per station/bin (LGP-internal only). */
  count: Uint32Array;
  /** LGP-external X-direction flux — separate measurement, never guided. */
  externalForward: number;
  externalBackward: number;
  externalCount: number;
}

export interface DetectionResult {
  detectors: DetectorGrid[];
  xScan: XScanGrid;
  /** Entrance-detector bookkeeping set by the tracer (PHY-FIX-05). */
  entrance?: EntranceAccounting;
  /**
   * ADD-02 — ray-count convergence of the ROI-end uniformity: the same figure
   * evaluated on the first half of the rays vs the complete run. Set by the
   * chunked worker; null for single-shot runs.
   */
  convergence?: {
    halfUniformity: number | null;
    fullUniformity: number | null;
    delta: number | null;
  };
}

export interface EntranceAccounting {
  /** Power incident on the entrance plane (W). */
  incident: number;
  /** Power reflected by the entrance interface (Fresnel, W). */
  reflected: number;
  /** Power transmitted into the LGP (W). */
  transmitted: number;
  /** Part of `transmitted` from the first entry of each ray (W). */
  firstEntry: number;
  /** Part of `transmitted` from re-entry after leaving the LGP (W). */
  reEntry: number;
}

const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;

/** R2.1 CP3 — default air gap of the Output XY detector above the LGP top face. */
export const OUTPUT_DETECTOR_AIR_GAP_MM = 0.1;

const clampInt = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Math.round(value)));

/**
 * Resolve a stored detector configuration against the current project.
 * `autoPosition` detectors follow the geometry (and the shading length for the
 * primary YZ plane), which is how WO-04 §8.3 keeps `Detector X = Shading
 * Length` in sync without mutating the project file on every keystroke.
 */
export function resolveDetector(project: ProjectFile, config: DetectorConfig): ResolvedDetector {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  let axis: Axis;
  let uAxis: Axis;
  let vAxis: Axis;
  let position = config.position;
  let uSpan = config.area.u;
  let vSpan = config.area.v;
  let uMin: number;
  let uMax: number;
  let vMin: number;
  let vMax: number;

  switch (config.type) {
    case 'yz-plane':
      axis = AXIS_INDEX.x;
      uAxis = AXIS_INDEX.y;
      vAxis = AXIS_INDEX.z;
      if (config.autoPosition) position = project.shading.length;
      if (config.autoPosition) {
        uSpan = W;
        vSpan = T;
      }
      uMin = -uSpan / 2;
      uMax = uSpan / 2;
      vMin = -vSpan / 2;
      vMax = vSpan / 2;
      break;
    case 'entrance':
      axis = AXIS_INDEX.x;
      uAxis = AXIS_INDEX.y;
      vAxis = AXIS_INDEX.z;
      position = 0;
      if (config.autoPosition) {
        uSpan = W;
        vSpan = T;
      }
      uMin = -uSpan / 2;
      uMax = uSpan / 2;
      vMin = -vSpan / 2;
      vMax = vSpan / 2;
      break;
    case 'xy-surface':
      axis = AXIS_INDEX.z;
      uAxis = AXIS_INDEX.x;
      vAxis = AXIS_INDEX.y;
      if (config.autoPosition) {
        position = T / 2;
        uSpan = L;
        vSpan = W;
      }
      uMin = config.autoPosition ? 0 : L / 2 - uSpan / 2;
      uMax = config.autoPosition ? L : L / 2 + uSpan / 2;
      vMin = -vSpan / 2;
      vMax = vSpan / 2;
      break;
    case 'output-xy':
      // R2.1 CP3 — Output XY detector: a virtual plane in the air directly
      // above the LGP top face. `autoPosition` parks it at the default air gap
      // (0.1 mm above the top face); a manual position is the Z the user drags.
      axis = AXIS_INDEX.z;
      uAxis = AXIS_INDEX.x;
      vAxis = AXIS_INDEX.y;
      if (config.autoPosition) {
        position = T / 2 + OUTPUT_DETECTOR_AIR_GAP_MM;
        uSpan = L;
        vSpan = W;
      }
      uMin = config.autoPosition ? 0 : L / 2 - uSpan / 2;
      uMax = config.autoPosition ? L : L / 2 + uSpan / 2;
      vMin = -vSpan / 2;
      vMax = vSpan / 2;
      break;
    case 'xz-section':
    default:
      axis = AXIS_INDEX.y;
      uAxis = AXIS_INDEX.x;
      vAxis = AXIS_INDEX.z;
      if (config.autoPosition) {
        position = 0;
        uSpan = L;
        vSpan = T;
      }
      uMin = config.autoPosition ? 0 : L / 2 - uSpan / 2;
      uMax = config.autoPosition ? L : L / 2 + uSpan / 2;
      vMin = -vSpan / 2;
      vMax = vSpan / 2;
      break;
  }

  // Guard against manual values outside a sane observation volume.
  const extents = [L, W, T];
  const limit = Math.max(4, extents[axis] * 2);
  position = Math.max(-limit, Math.min(limit, position));

  const classificationFilter =
    config.classificationFilter === 'all' || config.classificationFilter.length === 0
      ? null
      : new Set(config.classificationFilter as RayClassification[]);
  const sourceFilter =
    config.sourceFilter === 'all' || config.sourceFilter.length === 0
      ? null
      : new Set(config.sourceFilter);

  return {
    id: config.id,
    name: config.name,
    type: config.type,
    enabled: config.enabled,
    primary: config.primary,
    axis,
    position,
    uAxis,
    vAxis,
    uMin,
    uMax,
    vMin,
    vMax,
    uScale: clampInt(config.grid.nu, 2, 256) / Math.max(1e-12, uMax - uMin),
    vScale: clampInt(config.grid.nv, 2, 256) / Math.max(1e-12, vMax - vMin),
    nu: clampInt(config.grid.nu, 2, 256),
    nv: clampInt(config.grid.nv, 2, 256),
    crossings: config.crossings,
    classificationFilter,
    sourceFilter,
    colorRange: config.colorRange,
  };
}

export function resolveDetectors(project: ProjectFile): ResolvedDetector[] {
  return project.detectors.map((d) => resolveDetector(project, d));
}

export function createDetectorGrid(d: ResolvedDetector): DetectorGrid {
  const cells = d.nu * d.nv;
  const area = Math.max(1e-9, (d.uMax - d.uMin) * (d.vMax - d.vMin));
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    axis: d.axis,
    position: d.position,
    uAxis: d.uAxis,
    vAxis: d.vAxis,
    uMin: d.uMin,
    uMax: d.uMax,
    vMin: d.vMin,
    vMax: d.vMax,
    nu: d.nu,
    nv: d.nv,
    crossings: d.crossings,
    area,
    cellArea: area / cells,
    forward: new Float32Array(cells),
    backward: new Float32Array(cells),
    count: new Uint32Array(cells),
    forwardCount: new Uint32Array(cells),
    backwardCount: new Uint32Array(cells),
    colorRange: d.colorRange,
  };
}

/** Create the empty X-scan grid for a project. */
export function createXScan(project: ProjectFile): XScanGrid {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const stations = clampInt(project.analysis.xScanStations, 4, 400);
  const bins = clampInt(project.analysis.xScanBins, 4, 256);
  return {
    xMin: 0,
    xMax: L,
    stations,
    bins,
    yMin: -W / 2,
    yMax: W / 2,
    zMin: -T / 2,
    zMax: T / 2,
    forward: new Float32Array(stations * bins),
    backward: new Float32Array(stations * bins),
    count: new Uint32Array(stations * bins),
    externalForward: 0,
    externalBackward: 0,
    externalCount: 0,
  };
}

export function createDetectionResult(project: ProjectFile): DetectionResult {
  return {
    detectors: resolveDetectors(project)
      .filter((d) => d.enabled)
      .map(createDetectorGrid),
    xScan: createXScan(project),
  };
}

const logCapacity = () => 4096;

/**
 * Accumulates detector crossings during ray tracing.
 *
 * Detector crossings are buffered per ray so the ray classification (only known
 * when the ray has finished) can be applied by the classification filter. The
 * X-scan is global and is committed immediately.
 */
export class DetectorRecorder {
  readonly result: DetectionResult;
  private readonly runtime: ResolvedDetector[];
  private logDetector = new Int32Array(logCapacity());
  private logCell = new Int32Array(logCapacity());
  private logForward = new Float64Array(logCapacity());
  private logBackward = new Float64Array(logCapacity());
  private logCount = 0;
  private sourceId = -1;
  private readonly alphaBulk: number;
  private readonly bulkAbsorption: boolean;  

  constructor(project: ProjectFile) {
    this.runtime = resolveDetectors(project).filter((d) => d.enabled);
    this.result = {
      detectors: this.runtime.map(createDetectorGrid),
      xScan: createXScan(project),
    };
    this.alphaBulk = project.materials.lgp.absorptionCoefficient;
    this.bulkAbsorption = project.simulation.bulkAbsorption && this.alphaBulk > 0;
  }

  beginRay(sourceId: number): void {
    this.logCount = 0;
    this.sourceId = sourceId;
  }

  /**
   * Observe one propagation segment (start -> end). `power` is the power at the
   * start of the segment; `lengthMm` its geometric length.
   *
   * PHY-FIX-03: every detector applies its own Source-ID and Ray-Classification
   * filter independently. No detector's filter can suppress another detector's
   * measurement, because the decision is taken per detector here and again in
   * `endRay`, never once per ray.
   */
  segment(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    power: number,
    lengthMm: number,
    inLgp: boolean,
    passage?: { transmittedPower?: number; isFirstEntry?: boolean },
  ): void {
    const absorb = inLgp && this.bulkAbsorption;
    {
      const runtime = this.runtime;
      for (let di = 0; di < runtime.length; di++) {
        const d = runtime[di];
        // Per-detector source filter (ADD-01 / PHY-FIX-03).
        if (d.sourceFilter && !d.sourceFilter.has(this.sourceId)) continue;
        const a = d.axis === 0 ? ax : d.axis === 1 ? ay : az;
        const b = d.axis === 0 ? bx : d.axis === 1 ? by : bz;
        const pos = d.position;
        // Tolerance: an intersection computed on the plane can land at pos−1e-16.
        const eps = 1e-9;
        let forward: boolean;
        if (a < pos - eps && b >= pos - eps) forward = true;
        else if (a > pos + eps && b <= pos + eps) forward = false;
        else continue;
        const denom = b - a;
        if (denom > -1e-15 && denom < 1e-15) continue;
        const tRaw = (pos - a) / denom;
        if (tRaw < -1e-9 || tRaw > 1 + 1e-9) continue;
        const t = Math.min(1, Math.max(0, tRaw));
        const u = (d.uAxis === 0 ? ax : d.uAxis === 1 ? ay : az) +
          ((d.uAxis === 0 ? bx : d.uAxis === 1 ? by : bz) -
            (d.uAxis === 0 ? ax : d.uAxis === 1 ? ay : az)) * t;
        const v = (d.vAxis === 0 ? ax : d.vAxis === 1 ? ay : az) +
          ((d.vAxis === 0 ? bx : d.vAxis === 1 ? by : bz) -
            (d.vAxis === 0 ? ax : d.vAxis === 1 ? ay : az)) * t;
        if (u < d.uMin || u > d.uMax || v < d.vMin || v > d.vMax) continue;
        const iu = Math.min(d.nu - 1, Math.max(0, ((u - d.uMin) * d.uScale) | 0));
        const iv = Math.min(d.nv - 1, Math.max(0, ((v - d.vMin) * d.vScale) | 0));
        const cell = iv * d.nu + iu;
        let crossingPower = absorb ? power * Math.exp(-this.alphaBulk * lengthMm * t) : power;
        if (d.type === 'entrance' && forward && passage?.transmittedPower != null) {
          // PHY-FIX-05: the entrance detector measures the power that actually
          // crosses the interface (Fresnel transmitted), not the incident power.
          crossingPower = passage.transmittedPower;
        }
        if (this.logCount >= this.logDetector.length) this.growLog();
        const k = this.logCount++;
        this.logDetector[k] = di;
        this.logCell[k] = cell;
        if (forward) {
          this.logForward[k] = crossingPower;
          this.logBackward[k] = 0;
        } else {
          this.logForward[k] = 0;
          this.logBackward[k] = crossingPower;
        }
      }
    }

    // ---- virtual X-scan (guides the mixing distance / X profiles) ----------
    // PHY-FIX-02: only LGP-internal propagation is booked as guided flux. An
    // air path outside the light guide is counted in the separate external
    // buckets, so it can never influence the internal X-scan or mixing distance.
    const scan = this.result.xScan;
    if (scan.stations > 0 && bx !== ax) {
      const x0 = ax;
      const x1 = bx;
      const step = (scan.xMax - scan.xMin) / scan.stations;
      const lo = x0 < x1 ? x0 : x1;
      const hi = x0 < x1 ? x1 : x0;
      // Station centres are xMin + (s + 0.5) * step.
      const first = Math.max(0, Math.floor((lo - scan.xMin) / step - 0.5) + 1);
      const last = Math.min(scan.stations - 1, Math.floor((hi - scan.xMin) / step - 0.5));
      if (last >= first && !inLgp) {
        // External air path: measured separately, excluded from guided power.
        const share = absorb ? power * Math.exp(-this.alphaBulk * lengthMm) : power;
        if (x1 > x0) scan.externalForward += share;
        else scan.externalBackward += share;
        scan.externalCount += 1;
      } else if (last >= first) {
        const y0 = ay;
        const dy = by - ay;
        const dx = x1 - x0;
        const forward = dx > 0;
        const bins = scan.bins;
        const yMin = scan.yMin;
        const yScale = bins / (scan.yMax - yMin);
        const fwd = scan.forward;
        const bwd = scan.backward;
        const cnt = scan.count;
        const xMin = scan.xMin;
        for (let s = first; s <= last; s++) {
          const xs = xMin + (s + 0.5) * step;
          if (forward ? xs <= x0 || xs > x1 : xs < x1 || xs >= x0) continue;
          const t = (xs - x0) / dx;
          const y = y0 + dy * t;
          const z = az + (bz - az) * t;
          if (y < yMin || y > scan.yMax) continue;
          // A segment that is nominally inside the LGP can still leave it in Z
          // or Y; such a share is external leakage, not guided flux.
          if (z < scan.zMin || z > scan.zMax) continue;
          const ib = Math.min(bins - 1, Math.max(0, ((y - yMin) * yScale) | 0));
          const idx = s * bins + ib;
          const share = absorb ? power * Math.exp(-this.alphaBulk * lengthMm * t) : power;
          if (forward) fwd[idx] += share;
          else bwd[idx] += share;
          cnt[idx] += 1;
        }
      }
    }
  }

  /**
   * Commit the buffered detector crossings for one finished ray.
   *
   * The filter used here is the *final classification of the emitted ray*, never
   * the classification of an intermediate branch (PHY-FIX-03). Branch paths are
   * not re-labelled and branch classifications are not mixed into the filter.
   */
  endRay(classification: RayClassification): void {
    if (this.sourceId < 0) return;
    for (let k = 0; k < this.logCount; k++) {
      const di = this.logDetector[k];
      const d = this.runtime[di];
      // Independent, per-detector filters.
      if (d.classificationFilter && !d.classificationFilter.has(classification)) continue;
      if (d.sourceFilter && !d.sourceFilter.has(this.sourceId)) continue;
      const grid = this.result.detectors[di];
      const cell = this.logCell[k];
      grid.forward[cell] += this.logForward[k];
      grid.backward[cell] += this.logBackward[k];
      grid.count[cell] += 1;
      if (this.logForward[k] > 0) grid.forwardCount[cell] += 1;
      else grid.backwardCount[cell] += 1;
    }
    this.logCount = 0;
    this.sourceId = -1;
  }

  private growLog(): void {
    const factor = 2;
    const resize = <T extends Int32Array | Float64Array>(src: T): T => {
      const Ctor = src.constructor as new (n: number) => T;
      const dst = new Ctor(src.length * factor);
      dst.set(src as unknown as ArrayLike<number>);
      return dst;
    };
    this.logDetector = resize(this.logDetector);
    this.logCell = resize(this.logCell);
    this.logForward = resize(this.logForward);
    this.logBackward = resize(this.logBackward);
  }
}

/** Sum two detection results in place (target += source). */
export function mergeDetection(target: DetectionResult, source: DetectionResult): void {
  for (let i = 0; i < target.detectors.length; i++) {
    const g = target.detectors[i];
    const s = source.detectors[i];
    if (!s) continue;
    for (let c = 0; c < g.forward.length; c++) {
      g.forward[c] += s.forward[c];
      g.backward[c] += s.backward[c];
      g.count[c] += s.count[c];
      g.forwardCount[c] += s.forwardCount[c];
      g.backwardCount[c] += s.backwardCount[c];
    }
  }
  for (let c = 0; c < target.xScan.forward.length; c++) {
    target.xScan.forward[c] += source.xScan.forward[c];
    target.xScan.backward[c] += source.xScan.backward[c];
    target.xScan.count[c] += source.xScan.count[c];
  }
  target.xScan.externalForward += source.xScan.externalForward;
  target.xScan.externalBackward += source.xScan.externalBackward;
  target.xScan.externalCount += source.xScan.externalCount;
  if (source.entrance) {
    const t = (target.entrance ??= {
      incident: 0,
      reflected: 0,
      transmitted: 0,
      firstEntry: 0,
      reEntry: 0,
    });
    t.incident += source.entrance.incident;
    t.reflected += source.entrance.reflected;
    t.transmitted += source.entrance.transmitted;
    t.firstEntry += source.entrance.firstEntry;
    t.reEntry += source.entrance.reEntry;
  }
}

export function primaryGrid(detection: DetectionResult): DetectorGrid | null {
  return detection.detectors.find((d) => d.id === 'det-primary') ?? detection.detectors[0] ?? null;
}

/** Net flux through a detector grid under its configured crossing mode (W). */
export function detectorPower(grid: DetectorGrid): { forward: number; backward: number; net: number } {
  let forward = 0;
  let backward = 0;
  for (let i = 0; i < grid.forward.length; i++) {
    forward += grid.forward[i];
    backward += grid.backward[i];
  }
  return { forward, backward, net: forward - backward };
}

/** In-plane centre coordinate of cell (i, j) in mm. */
export function cellCentre(
  grid: DetectorGrid,
  iu: number,
  iv: number,
): { u: number; v: number; x: number; y: number; z: number } {
  const u = grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin);
  const v = grid.vMin + ((iv + 0.5) / grid.nv) * (grid.vMax - grid.vMin);
  const p = [0, 0, 0];
  p[grid.uAxis] = u;
  p[grid.vAxis] = v;
  p[grid.axis] = grid.position;
  return { u, v, x: p[0], y: p[1], z: p[2] };
}

/** LED count that source-ID filters refer to. */
export function detectorSourceCount(project: ProjectFile): number {
  return activeLed(project).count;
}
