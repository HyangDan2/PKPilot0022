/**
 * R2.1 CP1/CP2 — Effective LGP Extraction Pattern (WP-01, WP-02).
 *
 * A real dot / printed / laser pattern is *not* generated as CAD geometry. It is
 * an optical property of the LGP Bottom Surface:
 *
 *   P_ext = extractionProbability(x, y)         0 ≤ P_ext ≤ 1
 *
 * where (x, y) are LGP-local coordinates (X = propagation from the entrance
 * face, Y = LED pitch axis) and the pattern surface is the LGP Bottom Surface.
 * Because the probability is evaluated in the LGP's own frame, moving or
 * rotating the LGP carries the pattern with its surface.
 *
 * Physics policy (WP-01 §1.3–§1.5):
 *   - P_ext is the probability of an extraction *interaction* at a surface hit;
 *     it is NOT the final out-coupling efficiency.
 *   - Fast Monte Carlo samples the interaction once. The sampled ray keeps its
 *     power, so probability and power weight are never applied twice.
 *   - The deterministic solver splits once into a weighted scatter branch and a
 *     weighted regular branch (no random draw, no double weight).
 *   - Incident = scattered + absorbed; the default Pattern Absorptance is 0.
 *
 * The module is pure TypeScript (no React / Three.js) and runs in the worker,
 * in Node (Vitest) and on the main thread.
 */
import type { ProjectFile } from './project';
import { activeShading } from './project';
import { lgpPart, rotUnit } from './parts';
import type { Vec3 } from './types';
import { clamp, vec3 } from './vec3';

export type ExtractionPatternType =
  | 'none'
  | 'uniform'
  | 'linear'
  | 'nonlinear'
  | 'segmented'
  | 'custom';

export type ExtractionScatteringModel = 'lambertian' | 'directional' | 'mixed';

/**
 * Pattern Mode (WP-04 §4.2). A physical dot/microstructure STEP surface and the
 * effective model must never be applied to the same surface at the same time.
 */
export type ExtractionPatternMode = 'none' | 'effective' | 'physical-cad';

export interface ExtractionSegment {
  id: string;
  /** Local X start (mm). */
  x0: number;
  /** Local X end (mm). */
  x1: number;
  /** Extraction probability inside the segment (0..1). */
  probability: number;
}

/**
 * CSV-based 2-D probability map (WP-02 §2.7).
 *
 * `values` is row-major with row 0 at `yMin` (already flipped/normalised on
 * import): value[row * columns + column]. 0 = no extraction interaction,
 * 1 = an extraction interaction at every valid surface hit.
 */
export interface ExtractionMap {
  name: string;
  columns: number;
  rows: number;
  /** LGP-local X range the map spans (mm). */
  xMin: number;
  xMax: number;
  /** LGP-local Y range the map spans (mm). */
  yMin: number;
  yMax: number;
  values: number[];
  /** Largest raw value before normalisation (diagnostic). */
  rawMax: number;
  /** True when the imported values were divided by rawMax. */
  normalized: boolean;
  flipX: boolean;
  flipY: boolean;
  /** Rotation of the map in the LGP plane, degrees (0/90/180/270). */
  rotationDeg: number;
}

export interface ExtractionConfig {
  /** Extraction master switch (object tree: Extraction Pattern ON/OFF). */
  enabled: boolean;
  /** None / Effective Extraction / Physical CAD (WP-04 §4.2). */
  mode: ExtractionPatternMode;
  patternType: ExtractionPatternType;
  /** Uniform pattern P0 (0..1). */
  uniformProbability: number;
  /** Linear / nonlinear gradient endpoints (0..1). */
  startProbability: number;
  endProbability: number;
  /** Pattern region along local X (mm). */
  startX: number;
  endX: number;
  /** Follow the shading length instead of the manual startX (WP-02 §2.8). */
  autoStart: boolean;
  /** Gradient exponent γ (1 = linear, > 1 rear-weighted, < 1 front-weighted). */
  gamma: number;
  segments: ExtractionSegment[];
  map: ExtractionMap | null;
  /** Scattering model of a pattern interaction (WP-01 §1.4). */
  scattering: ExtractionScatteringModel;
  /** Directional scattering: angle from the inward surface normal (deg). */
  directionalAngleDeg: number;
  /** Directional scattering: in-plane azimuth (deg, 0 = +X). */
  directionalAzimuthDeg: number;
  /** Mixed model: diffuse share of the scattered power (0..1). */
  mixedDiffuseRatio: number;
  /** Pattern absorptance (0..1). Default 0 — never generates power. */
  absorptance: number;
  /** Exclude the LED shading area: X < Shading Length ⇒ P_ext = 0. */
  excludeShading: boolean;
  /**
   * Surface the pattern is assigned to. `auto` = the LGP bottom face; an
   * imported waveguide face is auto-detected from its downward normal.
   */
  targetSurface: 'auto' | 'imported-face' | 'none';
  /** Selected B-Rep face of an imported LGP (null = automatic bottom face). */
  targetFaceId: string | null;
}

export const DEFAULT_EXTRACTION: ExtractionConfig = {
  enabled: false,
  mode: 'none',
  patternType: 'linear',
  uniformProbability: 0.1,
  startProbability: 0.05,
  endProbability: 0.35,
  startX: 2,
  endX: 30,
  autoStart: true,
  gamma: 1,
  segments: [
    { id: 'seg-1', x0: 2, x1: 10, probability: 0.05 },
    { id: 'seg-2', x0: 10, x1: 20, probability: 0.15 },
    { id: 'seg-3', x0: 20, x1: 30, probability: 0.3 },
  ],
  map: null,
  scattering: 'lambertian',
  directionalAngleDeg: 15,
  directionalAzimuthDeg: 0,
  mixedDiffuseRatio: 0.5,
  absorptance: 0,
  excludeShading: true,
  targetSurface: 'auto',
  targetFaceId: null,
};

export function createExtractionConfig(overrides: Partial<ExtractionConfig> = {}): ExtractionConfig {
  const base: ExtractionConfig = JSON.parse(JSON.stringify(DEFAULT_EXTRACTION)) as ExtractionConfig;
  return { ...base, ...overrides };
}

/** LGP-local pattern frame (origin at the LGP minimum corner, world axes). */
export interface ExtractionFrame {
  origin: Vec3;
  ax: Vec3;
  ay: Vec3;
  az: Vec3;
  length: number;
  width: number;
  thickness: number;
}

/**
 * Local frame of the pattern domain.
 *
 * Native LGP: the Part is an axis-aligned box placed at (L/2, 0, 0); the frame
 * origin is its minimum corner. A translated or rotated LGP Part rotates the
 * frame with it — the pattern stays on the LGP surface (WP-02 §2.2).
 */
export function extractionFrame(project: ProjectFile): ExtractionFrame {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const part = lgpPart(project);
  const rot = part?.transform.rotationDeg ?? vec3(0, 0, 0);
  const pos = part?.transform.positionMm ?? vec3(L / 2, 0, 0);
  const ax = rotUnit(vec3(1, 0, 0), rot);
  const ay = rotUnit(vec3(0, 1, 0), rot);
  const az = rotUnit(vec3(0, 0, 1), rot);
  const origin = {
    x: pos.x - ax.x * (L / 2) - ay.x * (W / 2) - az.x * (T / 2),
    y: pos.y - ax.y * (L / 2) - ay.y * (W / 2) - az.y * (T / 2),
    z: pos.z - ax.z * (L / 2) - ay.z * (W / 2) - az.z * (T / 2),
  };
  return { origin, ax, ay, az, length: L, width: W, thickness: T };
}

/**
 * World point → LGP-local pattern coordinates.
 *
 *   x : entrance distance, 0 at the LGP entrance face → L
 *   y : LED pitch axis, centred on the LGP → −W/2 … +W/2
 *   z : thickness axis, centred on the LGP → −T/2 … +T/2
 *
 * The pattern domain uses this centred, surface-relative frame so a Custom Map
 * or a gradient is symmetric about the LGP centreline no matter where the Part
 * sits in the assembly.
 */
export function toLocalPoint(frame: ExtractionFrame, p: Vec3): Vec3 {
  const dx = p.x - frame.origin.x;
  const dy = p.y - frame.origin.y;
  const dz = p.z - frame.origin.z;
  return vec3(
    dx * frame.ax.x + dy * frame.ax.y + dz * frame.ax.z,
    dx * frame.ay.x + dy * frame.ay.y + dz * frame.ay.z - frame.width / 2,
    dx * frame.az.x + dy * frame.az.y + dz * frame.az.z - frame.thickness / 2,
  );
}

/** LGP-local point → world (inverse of `toLocalPoint`). */
export function toWorldPoint(frame: ExtractionFrame, p: Vec3): Vec3 {
  const y = p.y + frame.width / 2;
  const z = p.z + frame.thickness / 2;
  return vec3(
    frame.origin.x + frame.ax.x * p.x + frame.ay.x * y + frame.az.x * z,
    frame.origin.y + frame.ax.y * p.x + frame.ay.y * y + frame.az.y * z,
    frame.origin.z + frame.ax.z * p.x + frame.ay.z * y + frame.az.z * z,
  );
}

/** Effective pattern region along local X, honouring the shading auto-start. */
export function effectiveRegion(
  config: ExtractionConfig,
  length: number,
  shadingLength: number,
): { start: number; end: number } {
  const start = config.autoStart ? shadingLength : config.startX;
  const end = config.endX > start ? config.endX : length;
  return {
    start: clamp(start, 0, length),
    end: clamp(end, 0, length),
  };
}

/**
 * Bilinear interpolation of a Custom Map at one local point.
 *
 * The map covers [xMin, xMax] × [yMin, yMax]; outside it the value is 0 (no
 * extraction interaction, WP-02 §2.7). Rows run from yMin upwards.
 */
export function mapValueAt(map: ExtractionMap, x: number, y: number): number {
  if (map.columns < 1 || map.rows < 1 || map.values.length < map.columns * map.rows) return 0;
  if (x < map.xMin || x > map.xMax || y < map.yMin || y > map.yMax) return 0;
  const fx = map.columns > 1 ? ((x - map.xMin) / (map.xMax - map.xMin)) * (map.columns - 1) : 0;
  const fy = map.rows > 1 ? ((y - map.yMin) / (map.yMax - map.yMin)) * (map.rows - 1) : 0;
  const c0 = Math.min(map.columns - 1, Math.max(0, Math.floor(fx)));
  const r0 = Math.min(map.rows - 1, Math.max(0, Math.floor(fy)));
  const c1 = Math.min(map.columns - 1, c0 + 1);
  const r1 = Math.min(map.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;
  const at = (r: number, c: number): number => map.values[r * map.columns + c] ?? 0;
  const v00 = at(r0, c0);
  const v10 = at(r0, c1);
  const v01 = at(r1, c0);
  const v11 = at(r1, c1);
  return (
    v00 * (1 - tx) * (1 - ty) +
    v10 * tx * (1 - ty) +
    v01 * (1 - tx) * ty +
    v11 * tx * ty
  );
}

/**
 * P_ext(x, y) — the single source of truth for the pattern probability.
 *
 * Every consumer (tracer, preview raster, sweep, CSV export) calls this, so the
 * picture the user sees and the physics cannot disagree.
 */
export interface PatternEvaluationContext {
  length: number;
  width: number;
  /** Optical shading length (mm) — P_ext = 0 below it when excluded. */
  shadingLength: number;
}

export function evaluatePattern(
  config: ExtractionConfig,
  x: number,
  y: number,
  ctx: PatternEvaluationContext,
): number {
  if (!config.enabled || config.mode !== 'effective') return 0;
  if (config.patternType === 'none') return 0;
  const { start, end } = effectiveRegion(config, ctx.length, ctx.shadingLength);
  const halfW = ctx.width / 2;
  if (y < -halfW || y > halfW) return 0;
  if (config.excludeShading && x < ctx.shadingLength) return 0;
  if (x < start - 1e-9 || x > end + 1e-9) return 0;
  let p = 0;
  switch (config.patternType) {
    case 'uniform':
      p = config.uniformProbability;
      break;
    case 'linear':
    case 'nonlinear': {
      const span = end - start;
      const u = span > 1e-12 ? clamp((x - start) / span, 0, 1) : 1;
      const shaped = config.patternType === 'linear' ? u : Math.pow(u, Math.max(1e-6, config.gamma));
      p = config.startProbability + (config.endProbability - config.startProbability) * shaped;
      break;
    }
    case 'segmented': {
      const segment = config.segments.find((s) => x >= s.x0 - 1e-9 && x <= s.x1 + 1e-9);
      p = segment ? segment.probability : 0;
      break;
    }
    case 'custom':
      p = config.map ? mapValueAt(config.map, x, y) : 0;
      break;
    default:
      p = 0;
  }
  return clamp(Number.isFinite(p) ? p : 0, 0, 1);
}

/** P_ext at a world point on the pattern surface (transform-aware). */
export function patternProbabilityAtWorld(
  project: ProjectFile,
  config: ExtractionConfig,
  point: Vec3,
): { probability: number; local: Vec3; inside: boolean } {
  const frame = extractionFrame(project);
  const local = toLocalPoint(frame, point);
  const shading = activeShading(project).length;
  const probability = evaluatePattern(config, local.x, local.y, {
    length: frame.length,
    width: frame.width,
    shadingLength: shading,
  });
  const inside =
    local.x >= 0 && local.x <= frame.length && Math.abs(local.y) <= frame.width / 2 + 1e-9;
  return { probability, local, inside };
}

/** Local-coordinate P_ext of the whole pattern surface — used by every preview. */
export function evaluatePatternLocal(
  project: ProjectFile,
  config: ExtractionConfig,
  x: number,
  y: number,
): number {
  const frame = extractionFrame(project);
  return evaluatePattern(config, x, y, {
    length: frame.length,
    width: frame.width,
    shadingLength: activeShading(project).length,
  });
}

/**
 * Raster preview of the pattern probability (row 0 = minimum Y).
 * Rendering-only; never feeds the intersection solver.
 */
export function patternPreviewRaster(
  project: ProjectFile,
  config: ExtractionConfig,
  nx = 64,
  ny = 32,
): { values: Float32Array; nx: number; ny: number; min: number; max: number; mean: number } {
  const frame = extractionFrame(project);
  const values = new Float32Array(nx * ny);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let j = 0; j < ny; j++) {
    const y = -frame.width / 2 + ((j + 0.5) / ny) * frame.width;
    for (let i = 0; i < nx; i++) {
      const x = ((i + 0.5) / nx) * frame.length;
      const p = evaluatePattern(config, x, y, {
        length: frame.length,
        width: frame.width,
        shadingLength: activeShading(project).length,
      });
      values[j * nx + i] = p;
      min = Math.min(min, p);
      max = Math.max(max, p);
      sum += p;
    }
  }
  return {
    values,
    nx,
    ny,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
    mean: values.length > 0 ? sum / values.length : 0,
  };
}

// ---------------------------------------------------------------- scattering

const normalizeVec = (v: Vec3): Vec3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return l > 1e-15 ? vec3(v.x / l, v.y / l, v.z / l) : vec3(0, 0, 1);
};

const tangentFrame = (n: Vec3): { t: Vec3; b: Vec3 } => {
  const helper = Math.abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  const t = normalizeVec({
    x: helper.y * n.z - helper.z * n.y,
    y: helper.z * n.x - helper.x * n.z,
    z: helper.x * n.y - helper.y * n.x,
  });
  const b = {
    x: n.y * t.z - n.z * t.y,
    y: n.z * t.x - n.x * t.z,
    z: n.x * t.y - n.y * t.x,
  };
  return { t, b };
};

/** Rotate a local (+Z) direction into the hemisphere of `n`. */
export function orientToHemisphere(dir: Vec3, n: Vec3): Vec3 {
  const { t, b } = tangentFrame(normalizeVec(n));
  return normalizeVec({
    x: t.x * dir.x + b.x * dir.y + n.x * dir.z,
    y: t.y * dir.x + b.y * dir.y + n.y * dir.z,
    z: t.z * dir.x + b.z * dir.y + n.z * dir.z,
  });
}

/** Cosine-weighted (Lambertian) direction about the inward normal. */
function lambertianDirection(n: Vec3, u1: number, u2: number): Vec3 {
  const r = Math.sqrt(Math.max(0, u1));
  const phi = 2 * Math.PI * u2;
  return orientToHemisphere(vec3(r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(Math.max(0, 1 - u1))), n);
}

/** Cone direction: `angleDeg` from the inward normal, azimuth in the plane. */
function coneDirection(n: Vec3, angleDeg: number, azimuthDeg: number): Vec3 {
  const a = (clamp(angleDeg, 0, 89.9) * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const { t, b } = tangentFrame(n);
  const s = Math.sin(a);
  return normalizeVec({
    x: n.x * Math.cos(a) + (t.x * Math.cos(az) + b.x * Math.sin(az)) * s,
    y: n.y * Math.cos(a) + (t.y * Math.cos(az) + b.y * Math.sin(az)) * s,
    z: n.z * Math.cos(a) + (t.z * Math.cos(az) + b.z * Math.sin(az)) * s,
  });
}

/** Mirror direction of `incident` about the plane with normal `n`. */
function mirrorDirection(incident: Vec3, n: Vec3): Vec3 {
  const d = 2 * (incident.x * n.x + incident.y * n.y + incident.z * n.z);
  return normalizeVec(vec3(incident.x - d * n.x, incident.y - d * n.y, incident.z - d * n.z));
}

export interface ScatterOptions {
  model: ExtractionScatteringModel;
  /** Inward normal of the pattern surface (unit, points into the LGP). */
  inwardNormal: Vec3;
  /** Incident propagation direction (unit). */
  incident: Vec3;
  directionalAngleDeg: number;
  directionalAzimuthDeg: number;
  mixedDiffuseRatio: number;
}

/**
 * One sampled scattered direction (Fast Monte Carlo).
 * The caller keeps the ray's power; the direction is the only random choice.
 */
export function sampleScatterDirection(opts: ScatterOptions, u1: number, u2: number): Vec3 {
  const n = normalizeVec(opts.inwardNormal);
  switch (opts.model) {
    case 'directional':
      return coneDirection(n, opts.directionalAngleDeg, opts.directionalAzimuthDeg + u2 * 360);
    case 'mixed': {
      const diffuse = clamp(opts.mixedDiffuseRatio, 0, 1);
      if (u1 < diffuse) return lambertianDirection(n, u2, (u1 / Math.max(1e-9, diffuse)) % 1);
      return mirrorDirection(opts.incident, n);
    }
    case 'lambertian':
    default:
      return lambertianDirection(n, u1, u2);
  }
}

/**
 * Deterministic representative scattered direction.
 *
 * A cosine lobe's mean direction is its normal, so the deterministic solver
 * uses the normal for Lambertian, the requested cone axis for Directional and a
 * power-weighted blend for Mixed. No random draw and no extra weight.
 */
export function representativeScatterDirection(opts: ScatterOptions): Vec3 {
  const n = normalizeVec(opts.inwardNormal);
  switch (opts.model) {
    case 'directional':
      return coneDirection(n, opts.directionalAngleDeg, opts.directionalAzimuthDeg);
    case 'mixed': {
      const diffuse = clamp(opts.mixedDiffuseRatio, 0, 1);
      const spec = mirrorDirection(opts.incident, n);
      return normalizeVec({
        x: n.x * diffuse + spec.x * (1 - diffuse),
        y: n.y * diffuse + spec.y * (1 - diffuse),
        z: n.z * diffuse + spec.z * (1 - diffuse),
      });
    }
    case 'lambertian':
    default:
      return n;
  }
}

// ---------------------------------------------------------------- CSV import

export interface MapImportOptions {
  name?: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  normalize: boolean;
  flipX?: boolean;
  flipY?: boolean;
  rotationDeg?: number;
}

export interface MapImportResult {
  map: ExtractionMap | null;
  errors: string[];
  warnings: string[];
}

/**
 * Parse a CSV 2-D extraction map.
 *
 * Accepted forms:
 *   - a plain grid of numbers (one row per line, comma/semicolon/tab separated)
 *   - an optional header line (non-numeric) that is skipped
 *   - '#' comment lines and blank lines are ignored
 *
 * Values are probabilities in 0…1. With `normalize`, the grid is divided by its
 * maximum so a relative measurement (e.g. dot density) becomes P_ext.
 */
export function parseExtractionMapCsv(text: string, opts: MapImportOptions): MapImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rowsRaw: number[][] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const tokens = line.split(/[,;\t]+/).map((t) => t.trim()).filter((t) => t.length > 0);
    if (tokens.length === 0) continue;
    const nums = tokens.map((t) => Number(t));
    if (nums.some((n) => !Number.isFinite(n))) {
      // Header / label line — skip, but never silently skip a broken data row.
      if (rowsRaw.length === 0) {
        warnings.push('헤더 행을 건너뛰었습니다.');
        continue;
      }
      errors.push(`숫자가 아닌 값이 포함된 행: "${line.slice(0, 40)}"`);
      continue;
    }
    rowsRaw.push(nums);
  }
  if (rowsRaw.length === 0) {
    return { map: null, errors: ['CSV에 숫자 데이터가 없습니다.'], warnings };
  }
  const columns = Math.max(...rowsRaw.map((r) => r.length));
  if (rowsRaw.some((r) => r.length !== columns)) {
    errors.push(`행마다 열 수가 다릅니다 (${columns}열 기준).`);
  }
  if (columns < 2 || rowsRaw.length < 2) {
    errors.push('최소 2 × 2 격자가 필요합니다.');
  }
  if (opts.xMax <= opts.xMin || opts.yMax <= opts.yMin) {
    errors.push('맵의 X/Y 좌표 범위가 올바르지 않습니다.');
  }
  if (errors.length > 0) return { map: null, errors, warnings };

  const rows = rowsRaw.length;
  let rawMax = 0;
  const grid: number[][] = rowsRaw.map((r) => r.slice());
  for (const row of grid) for (const v of row) rawMax = Math.max(rawMax, Math.abs(v));
  const normalizing = opts.normalize && rawMax > 1 + 1e-12;
  const scale = normalizing ? 1 / rawMax : 1;
  if (!opts.normalize && rawMax > 1 + 1e-12) {
    warnings.push(`최대값 ${rawMax.toFixed(4)} 이 1을 넘습니다 — 값이 0…1로 잘립니다.`);
  }
  const values: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      values.push(clamp((grid[r][c] ?? 0) * scale, 0, 1));
    }
  }
  const flipX = opts.flipX ?? false;
  const flipY = opts.flipY ?? false;
  const rotationDeg = ((opts.rotationDeg ?? 0) % 360 + 360) % 360;
  let oriented = values;
  if (flipX || flipY) {
    oriented = new Array(values.length);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const srcC = flipX ? columns - 1 - c : c;
        const srcR = flipY ? rows - 1 - r : r;
        oriented[r * columns + c] = values[srcR * columns + srcC];
      }
    }
  }
  // 90° rotations keep the LGP-local ranges and rotate the grid itself.
  let outColumns = columns;
  let outRows = rows;
  if (rotationDeg === 90 || rotationDeg === 270) {
    outColumns = rows;
    outRows = columns;
    const rotated = new Array(oriented.length);
    for (let r = 0; r < outRows; r++) {
      for (let c = 0; c < outColumns; c++) {
        // (c, r) in the output comes from (r, outColumns-1-c) of the input.
        const src = rotationDeg === 90 ? (outColumns - 1 - c) * columns + r : c * columns + (columns - 1 - (outRows - 1 - r));
        rotated[r * outColumns + c] = oriented[src] ?? 0;
      }
    }
    oriented = rotated;
  }
  return {
    map: {
      name: opts.name ?? 'custom-map.csv',
      columns: outColumns,
      rows: outRows,
      xMin: opts.xMin,
      xMax: opts.xMax,
      yMin: opts.yMin,
      yMax: opts.yMax,
      values: oriented,
      rawMax,
      normalized: normalizing,
      flipX,
      flipY,
      rotationDeg,
    },
    errors,
    warnings,
  };
}

/** CSV export of a map (round-trip with `parseExtractionMapCsv`). */
export function extractionMapCsv(map: ExtractionMap): string {
  const lines: string[] = [
    `# LUMINÉA extraction map — ${map.columns} × ${map.rows} · X ${map.xMin}…${map.xMax} mm · Y ${map.yMin}…${map.yMax} mm`,
    `# values 0…1 (probability), row 0 = yMin`,
  ];
  for (let r = 0; r < map.rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < map.columns; c++) {
      row.push((map.values[r * map.columns + c] ?? 0).toFixed(6));
    }
    lines.push(row.join(','));
  }
  return `${lines.join('\n')}\n`;
}

// --------------------------------------------------------------- validation

export interface ExtractionValidation {
  errors: string[];
  warnings: string[];
}

/** Validation of the pattern itself (runs in the drawer and on project load). */
export function validateExtraction(config: ExtractionConfig, project: ProjectFile): ExtractionValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const L = project.geometry.lgp.length;
  const prob = (v: number): boolean => Number.isFinite(v) && v >= 0 && v <= 1;
  if (!prob(config.uniformProbability)) errors.push('Uniform probability must be 0…1.');
  if (!prob(config.startProbability)) errors.push('Start probability must be 0…1.');
  if (!prob(config.endProbability)) errors.push('End probability must be 0…1.');
  if (!prob(config.absorptance)) errors.push('Pattern absorptance must be 0…1.');
  if (!prob(config.mixedDiffuseRatio)) errors.push('Mixed diffuse ratio must be 0…1.');
  if (!(config.gamma > 0)) errors.push('Gradient exponent γ must be > 0.');
  if (!(config.endX > 0)) warnings.push('Pattern End X is 0 — no extraction region.');
  if (config.endX > L) warnings.push('Pattern End X exceeds the LGP length — clamped by the domain.');
  if (!config.autoStart && config.startX < 0) errors.push('Pattern Start X must be ≥ 0 mm.');
  if (!config.autoStart && config.endX <= config.startX) {
    errors.push('Pattern region: End X must be greater than Start X.');
  }
  const sorted = [...config.segments].sort((a, b) => a.x0 - b.x0);
  for (const [i, seg] of sorted.entries()) {
    if (!(seg.x1 > seg.x0)) errors.push(`Segment "${seg.id}": X range must be increasing.`);
    if (!prob(seg.probability)) errors.push(`Segment "${seg.id}": probability must be 0…1.`);
    if (seg.x0 < 0 || seg.x1 > L) {
      warnings.push(`Segment "${seg.id}" is partly outside the LGP (0…${L} mm).`);
    }
    const prev = sorted[i - 1];
    if (prev && seg.x0 < prev.x1 - 1e-9) {
      errors.push(`Segments "${prev.id}" and "${seg.id}" overlap.`);
    }
  }
  if (config.patternType === 'custom' && !config.map) {
    errors.push('Custom map pattern selected — import a CSV 2D map.');
  }
  if (config.map && config.map.values.length !== config.map.columns * config.map.rows) {
    errors.push('Custom map grid size does not match its columns × rows.');
  }
  if (config.mode === 'physical-cad') {
    warnings.push(
      'Physical CAD pattern: the effective extraction model is disabled on that surface (no double application).',
    );
  }
  return { errors, warnings };
}

// ------------------------------------------------------------ demo presets

export type ExtractionPresetId =
  | 'propagation-only'
  | 'serration-only'
  | 'uniform-extraction'
  | 'gradient-extraction'
  | 'serration-gradient-extraction';

export interface ExtractionPreset {
  id: ExtractionPresetId;
  name: string;
  description: string;
}

export const EXTRACTION_PRESETS: ExtractionPreset[] = [
  {
    id: 'propagation-only',
    name: 'Propagation Only',
    description: 'Serration OFF · Extraction OFF — the R2 propagation baseline.',
  },
  {
    id: 'serration-only',
    name: 'Serration Only',
    description: 'Effective Serration ON · Extraction OFF.',
  },
  {
    id: 'uniform-extraction',
    name: 'Uniform Extraction',
    description: 'Uniform 10 % extraction over the region after the shading edge.',
  },
  {
    id: 'gradient-extraction',
    name: 'Gradient Extraction',
    description: 'Linear gradient 5 % → 35 % from the shading edge to the LGP end.',
  },
  {
    id: 'serration-gradient-extraction',
    name: 'Serration + Gradient Extraction',
    description: 'Effective Serration ON with the linear 5 % → 35 % gradient.',
  },
];

/**
 * Apply one integrated-demo preset. Every preset keeps the LED input power, the
 * ray count and the seed, so the cases are directly comparable (WP-08).
 */
export function applyExtractionPreset(project: ProjectFile, id: ExtractionPresetId): string[] {
  const notes: string[] = [];
  const L = project.geometry.lgp.length;
  const shading = activeShading(project).length;
  const cfg = project.extraction;
  cfg.scattering = 'lambertian';
  cfg.absorptance = 0;
  cfg.excludeShading = true;
  cfg.mode = 'effective';
  switch (id) {
    case 'propagation-only':
      project.serration.enabled = false;
      cfg.enabled = false;
      cfg.mode = 'none';
      notes.push('Extraction: OFF · Serration: OFF');
      break;
    case 'serration-only':
      project.serration.enabled = true;
      cfg.enabled = false;
      cfg.mode = 'none';
      notes.push('Extraction: OFF · Serration: ON (×2 horizontal)');
      break;
    case 'uniform-extraction':
      project.serration.enabled = false;
      cfg.enabled = true;
      cfg.patternType = 'uniform';
      cfg.uniformProbability = 0.1;
      cfg.autoStart = true;
      cfg.startX = shading;
      cfg.endX = L;
      notes.push('Extraction: Uniform 10 % · Serration: OFF');
      break;
    case 'gradient-extraction':
      project.serration.enabled = false;
      cfg.enabled = true;
      cfg.patternType = 'linear';
      cfg.startProbability = 0.05;
      cfg.endProbability = 0.35;
      cfg.autoStart = true;
      cfg.startX = shading;
      cfg.endX = L;
      notes.push(`Extraction: Linear ${(cfg.startProbability * 100).toFixed(0)} % → ${(cfg.endProbability * 100).toFixed(0)} % · Serration: OFF`);
      break;
    case 'serration-gradient-extraction':
      project.serration.enabled = true;
      cfg.enabled = true;
      cfg.patternType = 'linear';
      cfg.startProbability = 0.05;
      cfg.endProbability = 0.35;
      cfg.autoStart = true;
      cfg.startX = shading;
      cfg.endX = L;
      notes.push(`Extraction: Linear ${(cfg.startProbability * 100).toFixed(0)} % → ${(cfg.endProbability * 100).toFixed(0)} % · Serration: ON`);
      break;
    default:
      break;
  }
  return notes;
}

// ------------------------------------------------------- runtime resolution

export interface ResolvedExtraction {
  config: ExtractionConfig;
  /** True only when the effective model may take part in the physics. */
  active: boolean;
  reason: string | null;
  frame: ExtractionFrame;
  /** True when the LGP is a STEP-imported body (face assignment applies). */
  imported: boolean;
}

/**
 * Resolve the pattern against the current LGP. The effective model is active
 * only when Extraction is ON, Pattern Mode is `effective` and the target
 * surface exists; a Physical CAD surface always wins (no double counting).
 */
export function resolveExtraction(project: ProjectFile): ResolvedExtraction {
  const config = project.extraction ?? createExtractionConfig();
  const frame = extractionFrame(project);
  const part = lgpPart(project);
  const imported = part?.geometrySource === 'imported';
  if (!config.enabled) {
    return { config, active: false, reason: 'extraction is switched off', frame, imported };
  }
  if (config.mode === 'none') {
    return { config, active: false, reason: 'pattern mode is None', frame, imported };
  }
  if (config.mode === 'physical-cad') {
    return {
      config,
      active: false,
      reason: 'physical CAD pattern — effective extraction disabled on this surface',
      frame,
      imported,
    };
  }
  if (config.patternType === 'none') {
    return { config, active: false, reason: 'pattern type is None', frame, imported };
  }
  if (config.patternType === 'custom' && !config.map) {
    return { config, active: false, reason: 'custom map is missing', frame, imported };
  }
  return { config, active: true, reason: null, frame, imported };
}
