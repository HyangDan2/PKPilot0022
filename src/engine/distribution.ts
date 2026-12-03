import type { DistributionConfig, CustomDistributionSample, DistributionKind } from './project';
import { distributionAngles } from './project';
import { anglesFromDirection, clamp, DEG, RAD, vec3 } from './vec3';
import type { Vec3 } from './types';

/**
 * WO-03 §7.3–7.4 — LED angular distributions.
 *
 * Conventions
 * -----------
 * Intensity I(theta, phi) is a relative radiant intensity per unit solid angle
 * (W/sr). `intensityAt` returns the *unnormalised* profile; `normalizedIntensity`
 * divides by the hemispherical flux integral, so that
 *     ∫ I_norm dΩ = 1  [sr⁻¹]
 * The total flux of an emitter is fixed by `powerPerLed` and does not depend on
 * the distribution: every emitted ray carries powerPerLed / raysPerLed.
 */

export interface SampledDirection {
  thetaDeg: number;
  phiDeg: number;
  intensity: number;
}

export interface CustomGrid {
  thetas: number[];
  phis: number[];
  /** intensities[j][i] for phi[j], theta[i] */
  values: number[][];
  /** solid-angle weight per cell, normalised to sum 1 */
  cellWeights: number[][];
  maxIntensity: number;
  fluxIntegral: number;
}

export interface CustomValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  rows: number;
  duplicateKeys: string[];
  missingCells: number;
  outOfRange: number;
  negativeOrNaN: number;
}

export interface HvAngles {
  halfH: number;
  halfV: number;
  cutoffH: number;
  cutoffV: number;
  legacy: boolean;
}

/** Effective H/V angles of a distribution (see project.distributionAngles). */
export const hvAngles = (spec: DistributionConfig): HvAngles => distributionAngles(spec);

/**
 * PHY-FIX-04 — 1-D axis profile used by the separable H/V model.
 *
 *   f(angle) = cos^m(angle) inside the cut-off, 0 outside
 *   m = 1 for Lambertian, log(0.5)/log(cos(half)) for Generalized Lambertian,
 *   0 for uniform.
 *
 * The 3-D distribution is I(theta, phi) = f_H(theta) · f_V(phi) and is
 * normalised over the full solid angle by `distributionFluxIntegral`, so an
 * asymmetric H/V beam keeps the same total optical power as any other setting.
 */
export function axisProfile(
  kind: DistributionKind,
  halfDeg: number,
  cutoffDeg: number,
  angleDeg: number,
): number {
  const a = Math.abs(angleDeg);
  const cut = clamp(cutoffDeg, 0.01, 90);
  if (a >= cut) return 0;
  if (kind === 'uniform') return 1;
  const m = kind === 'lambertian' ? 1 : halfAngleToExponent(halfDeg);
  return Math.pow(Math.max(0, Math.cos(Math.min(90, a) * DEG)), m);
}

export function halfAngleToExponent(halfIntensityAngleDeg: number): number {
  const half = clamp(halfIntensityAngleDeg, 0.1, 89.99);
  // cos^m(half) = 0.5
  return Math.log(0.5) / Math.log(Math.cos(half * DEG));
}

const effectiveCutoff = (spec: DistributionConfig): number => clamp(spec.cutoffAngleDeg || 90, 0.01, 90);

function profile(kind: DistributionKind, halfDeg: number, cutoffDeg: number, angleDeg: number): number {
  const a = Math.abs(angleDeg);
  if (a >= cutoffDeg) return 0;
  if (kind === 'uniform') return 1;
  const m = kind === 'lambertian' ? 1 : halfAngleToExponent(halfDeg);
  return Math.pow(Math.max(0, Math.cos(a * DEG)), m);
}

/** Unnormalised relative intensity for a direction (degrees). */
const gridCache = new Map<string, CustomGrid | null>();

function customGridCached(samples: CustomDistributionSample[]): CustomGrid | null {
  const key = samples
    .map((s) => `${s.thetaDeg},${s.phiDeg},${s.relativeIntensity}`)
    .join(';');
  const hit = gridCache.get(key);
  if (hit !== undefined) return hit;
  const grid = buildCustomGrid(samples);
  if (gridCache.size > 24) gridCache.clear();
  gridCache.set(key, grid);
  return grid;
}

/** Build an intensity evaluator that reuses the custom grid (hot loop safe). */
export function makeIntensityEvaluator(spec: DistributionConfig): (thetaDeg: number, phiDeg: number) => number {
  if (spec.kind === 'custom') {
    const grid = customGridCached(spec.custom);
    if (!grid) return () => 0;
    return (thetaDeg, phiDeg) => bilinearIntensity(grid, thetaDeg, phiDeg);
  }
  return (thetaDeg, phiDeg) => intensityAt(spec, thetaDeg, phiDeg);
}

/** Unnormalised relative intensity for a direction (degrees). */
export function intensityAt(spec: DistributionConfig, thetaDeg: number, phiDeg: number): number {
  if (spec.kind === 'custom') {
    const grid = customGridCached(spec.custom);
    return grid ? bilinearIntensity(grid, thetaDeg, phiDeg) : 0;
  }
  const hv = hvAngles(spec);
  if (!hv.legacy) {
    // RC2 separable model: independent H (pitch) and V (thickness) profiles.
    return (
      axisProfile(spec.kind, hv.halfH, hv.cutoffH, thetaDeg) *
      axisProfile(spec.kind, hv.halfV, hv.cutoffV, phiDeg)
    );
  }
  if (spec.axis === 'horizontal') {
    const base = profile(spec.kind, spec.halfIntensityAngleDeg, effectiveCutoff(spec), thetaDeg);
    // Lambertian fall-out in elevation keeps the profile physically integrable.
    return base * Math.max(0, Math.cos(phiDeg * DEG));
  }
  if (spec.axis === 'vertical') {
    return profile(spec.kind, spec.halfIntensityAngleDeg, effectiveCutoff(spec), phiDeg);
  }
  const alpha = Math.acos(clamp(Math.cos(phiDeg * DEG) * Math.cos(thetaDeg * DEG), -1, 1)) * RAD;
  return profile(spec.kind, spec.halfIntensityAngleDeg, effectiveCutoff(spec), alpha);
}

/**
 * Hemispherical flux integral ∫ I dΩ = ∫∫ I(theta,phi) cos(phi) dphi dtheta.
 * Uses a 0.5°-step quadrature. For uniform emission over the whole hemisphere
 * the result is 2π.
 */
export function distributionFluxIntegral(spec: DistributionConfig, stepDeg = 0.5): number {
  const step = stepDeg * DEG;
  const evaluate = makeIntensityEvaluator(spec);
  let sum = 0;
  for (let phiDeg = -90 + stepDeg / 2; phiDeg < 90; phiDeg += stepDeg) {
    const cosPhi = Math.cos(phiDeg * DEG);
    if (cosPhi <= 0) continue;
    for (let thetaDeg = -180 + stepDeg / 2; thetaDeg < 180; thetaDeg += stepDeg) {
      sum += evaluate(thetaDeg, phiDeg) * cosPhi * step * step;
    }
  }
  return sum;
}

/** Intensity normalised to unit hemispherical flux (sr⁻¹). */
export function normalizedIntensity(spec: DistributionConfig, thetaDeg: number, phiDeg: number): number {
  const z = distributionFluxIntegral(spec);
  if (z <= 0) return 0;
  return intensityAt(spec, thetaDeg, phiDeg) / z;
}

/**
 * Inverse-CDF table for one separable axis (PHY-FIX-04 sampling).
 * The table integrates the axis profile together with its solid-angle weight:
 * theta carries d(theta), phi carries cos(phi) d(phi).
 */
interface AxisCdf {
  step: number;
  lo: number;
  cdf: Float32Array;
  /** Normalising integral of the weighted axis profile. */
  total: number;
}

const axisCdfCache = new Map<string, AxisCdf | null>();

function axisCdf(kind: DistributionKind, halfDeg: number, cutoffDeg: number, weightCos: boolean): AxisCdf | null {
  const key = `${kind}|${halfDeg}|${cutoffDeg}|${weightCos ? 'cos' : 'flat'}`;
  const hit = axisCdfCache.get(key);
  if (hit !== undefined) return hit;
  const cut = clamp(cutoffDeg, 0.01, 90);
  const step = 0.25;
  const n = Math.ceil((2 * cut) / step);
  const cdf = new Float32Array(n + 1);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const a = -cut + (i + 0.5) * step;
    const w = axisProfile(kind, halfDeg, cut, a) * (weightCos ? Math.max(0, Math.cos(a * DEG)) : 1);
    acc += w * step * DEG;
    cdf[i + 1] = acc;
  }
  const out: AxisCdf | null = acc > 0 ? { step, lo: -cut, cdf, total: acc } : null;
  if (axisCdfCache.size > 64) axisCdfCache.clear();
  axisCdfCache.set(key, out);
  return out;
}

function sampleAxis(table: AxisCdf, u: number): number {
  const target = u * table.total;
  const { cdf, step, lo } = table;
  let loIdx = 0;
  let hiIdx = cdf.length - 1;
  while (hiIdx - loIdx > 1) {
    const mid = (loIdx + hiIdx) >> 1;
    if (cdf[mid] <= target) loIdx = mid;
    else hiIdx = mid;
  }
  const span = cdf[hiIdx] - cdf[loIdx];
  const frac = span > 0 ? (target - cdf[loIdx]) / span : 0;
  return lo + (loIdx + frac + 0.5) * step;
}

export interface DistributionSummary {
  kind: DistributionKind;
  halfIntensityAngleDeg: number;
  cutoffAngleDeg: number;
  horizontalHalfAngleDeg: number;
  verticalHalfAngleDeg: number;
  exponent: number;
  fluxIntegral: number;
  peakIntensity: number;
  normalizedPeak: number;
  /** Fraction of the emitted flux inside the half-intensity angle. */
  fluxWithinHalfAngle: number;
}

const summaryCache = new Map<string, DistributionSummary>();

export function summarizeDistribution(spec: DistributionConfig): DistributionSummary {
  const key = JSON.stringify(spec);
  const cached = summaryCache.get(key);
  if (cached) return cached;
  const summary = summarizeDistributionUncached(spec);
  if (summaryCache.size > 24) summaryCache.clear();
  summaryCache.set(key, summary);
  return summary;
}

function summarizeDistributionUncached(spec: DistributionConfig): DistributionSummary {
  const flux = distributionFluxIntegral(spec);
  const peak = spec.kind === 'custom' ? customPeak(spec.custom) : intensityAt(spec, 0, 0);
  const hv = hvAngles(spec);
  const half = hv.legacy ? spec.halfIntensityAngleDeg : hv.halfH;
  const cutoff = hv.legacy ? effectiveCutoff(spec) : Math.max(hv.cutoffH, hv.cutoffV);
  let inside = 0;
  const step = 1;
  const evaluate = makeIntensityEvaluator(spec);
  for (let phiDeg = -cutoff + step / 2; phiDeg < cutoff; phiDeg += step) {
    const cosPhi = Math.cos(phiDeg * DEG);
    for (let thetaDeg = -180 + step / 2; thetaDeg < 180; thetaDeg += step) {
      const alpha =
        Math.acos(clamp(Math.cos(phiDeg * DEG) * Math.cos(thetaDeg * DEG), -1, 1)) * RAD;
      if (alpha <= half) inside += evaluate(thetaDeg, phiDeg) * cosPhi * (step * DEG) * (step * DEG);
    }
  }
  return {
    kind: spec.kind,
    halfIntensityAngleDeg: half,
    cutoffAngleDeg: cutoff,
    horizontalHalfAngleDeg: hv.halfH,
    verticalHalfAngleDeg: hv.halfV,
    exponent: spec.kind === 'generalized-lambertian' ? halfAngleToExponent(half) : spec.kind === 'lambertian' ? 1 : 0,
    fluxIntegral: flux,
    peakIntensity: peak,
    normalizedPeak: flux > 0 ? peak / flux : 0,
    fluxWithinHalfAngle: flux > 0 ? inside / flux : 0,
  };
}

const customPeak = (samples: CustomDistributionSample[]): number =>
  samples.reduce((m, s) => Math.max(m, s.relativeIntensity), 0);

/**
 * Sample one direction from the distribution.
 * Rotationally symmetric profiles use exact inverse-CDF sampling; anisotropic
 * and custom profiles use rejection / discrete CDF sampling.
 */
export function sampleDirection(spec: DistributionConfig, rng: () => number): SampledDirection {
  if (spec.kind === 'custom') {
    const grid = buildCustomGrid(spec.custom);
    if (!grid) return { thetaDeg: 0, phiDeg: 0, intensity: 0 };
    const { i, j } = sampleCustomCell(grid, rng());
    const dTheta = grid.thetas.length > 1 ? (grid.thetas[1] - grid.thetas[0]) : 1;
    const dPhi = grid.phis.length > 1 ? (grid.phis[1] - grid.phis[0]) : 1;
    const thetaDeg = clamp(grid.thetas[i] + (rng() - 0.5) * dTheta, grid.thetas[0], grid.thetas[grid.thetas.length - 1]);
    const phiDeg = clamp(grid.phis[j] + (rng() - 0.5) * dPhi, grid.phis[0], grid.phis[grid.phis.length - 1]);
    return { thetaDeg, phiDeg, intensity: bilinearIntensity(grid, thetaDeg, phiDeg) };
  }

  const hv = hvAngles(spec);
  if (!hv.legacy) {
    // Separable H/V sampling: theta ~ f_H(theta), phi ~ f_V(phi) cos(phi).
    const tableH = axisCdf(spec.kind, hv.halfH, hv.cutoffH, false);
    const tableV = axisCdf(spec.kind, hv.halfV, hv.cutoffV, true);
    if (!tableH || !tableV) return { thetaDeg: 0, phiDeg: 0, intensity: 0 };
    const thetaDeg = sampleAxis(tableH, rng());
    const phiDeg = sampleAxis(tableV, rng());
    return { thetaDeg, phiDeg, intensity: intensityAt(spec, thetaDeg, phiDeg) };
  }

  if (spec.axis === 'both') {
    const m =
      spec.kind === 'uniform' ? 0 : spec.kind === 'lambertian' ? 1 : halfAngleToExponent(spec.halfIntensityAngleDeg);
    const cut = effectiveCutoff(spec);
    const cCut = Math.cos(cut * DEG);
    const exp = m + 1;
    const u = rng();
    const cMin = Math.pow(cCut, exp);
    const cosA = Math.pow(cMin + u * (1 - cMin), 1 / exp);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const azimuth = rng() * Math.PI * 2;
    const dir = vec3(cosA, sinA * Math.sin(azimuth), sinA * Math.cos(azimuth));
    const { theta, phi } = anglesFromDirection(dir);
    const thetaDeg = theta * RAD;
    const phiDeg = phi * RAD;
    return { thetaDeg, phiDeg, intensity: intensityAt(spec, thetaDeg, phiDeg) };
  }

  // Anisotropic 1-D profile: rejection sampling over the hemisphere.
  const peak = Math.max(1e-9, intensityAt(spec, 0, 0), intensityAt(spec, 0, 89.9));
  for (let attempt = 0; attempt < 2048; attempt++) {
    const z = rng() * 2 - 1;
    const thetaDeg = (rng() * 2 - 1) * 180;
    const phiDeg = Math.asin(z) * RAD;
    const value = intensityAt(spec, thetaDeg, phiDeg);
    if (value > 0 && rng() * peak <= value) {
      return { thetaDeg, phiDeg, intensity: value };
    }
  }
  return { thetaDeg: 0, phiDeg: 0, intensity: peak };
}

/** Batch sampling used by the emitter (fast path, same RNG stream). */
export function sampleDirections(spec: DistributionConfig, count: number, rng: () => number): SampledDirection[] {
  const out: SampledDirection[] = new Array(count);
  for (let i = 0; i < count; i++) out[i] = sampleDirection(spec, rng);
  return out;
}

// ---------------------------------------------------------------------------
// Custom distribution (CSV) support
// ---------------------------------------------------------------------------

const uniqSorted = (values: number[]): number[] =>
  Array.from(new Set(values.map((v) => Math.round(v * 1e6) / 1e6))).sort((a, b) => a - b);

export function buildCustomGrid(samples: CustomDistributionSample[]): CustomGrid | null {
  if (!samples.length) return null;
  const thetas = uniqSorted(samples.map((s) => s.thetaDeg));
  const phis = uniqSorted(samples.map((s) => s.phiDeg));
  const values: number[][] = phis.map(() => new Array(thetas.length).fill(0));
  const filled: boolean[][] = phis.map(() => new Array(thetas.length).fill(false));
  for (const s of samples) {
    const i = thetas.indexOf(Math.round(s.thetaDeg * 1e6) / 1e6);
    const j = phis.indexOf(Math.round(s.phiDeg * 1e6) / 1e6);
    if (i >= 0 && j >= 0) {
      values[j][i] = Math.max(0, s.relativeIntensity);
      filled[j][i] = true;
    }
  }
  // Fill missing cells with 0 (documented behaviour: no emission at unlisted angles).
  const dTheta = thetas.length > 1 ? (thetas[1] - thetas[0]) * DEG : Math.PI;
  const dPhi = phis.length > 1 ? (phis[1] - phis[0]) * DEG : Math.PI / 2;
  const cellWeights: number[][] = phis.map(() => new Array(thetas.length).fill(0));
  let total = 0;
  for (let j = 0; j < phis.length; j++) {
    const cosPhi = Math.cos(phis[j] * DEG);
    for (let i = 0; i < thetas.length; i++) {
      const w = values[j][i] * Math.max(0, cosPhi) * dTheta * dPhi;
      cellWeights[j][i] = w;
      total += w;
    }
  }
  if (total > 0) {
    for (let j = 0; j < phis.length; j++) {
      for (let i = 0; i < thetas.length; i++) cellWeights[j][i] /= total;
    }
  }
  return {
    thetas,
    phis,
    values,
    cellWeights,
    maxIntensity: values.reduce((m, row) => Math.max(m, ...row), 0),
    fluxIntegral: total,
  };
}

export function bilinearIntensity(grid: CustomGrid, thetaDeg: number, phiDeg: number): number {
  const { thetas, phis, values } = grid;
  if (!thetas.length || !phis.length) return 0;
  if (thetas.length === 1 || phis.length === 1) {
    const i = nearestIndex(thetas, thetaDeg);
    const j = nearestIndex(phis, phiDeg);
    return values[j][i];
  }
  const i1 = upperIndex(thetas, thetaDeg);
  const i0 = Math.max(0, i1 - 1);
  const j1 = upperIndex(phis, phiDeg);
  const j0 = Math.max(0, j1 - 1);
  const tx = (thetaDeg - thetas[i0]) / (thetas[i1] - thetas[i0] || 1);
  const ty = (phiDeg - phis[j0]) / (phis[j1] - phis[j0] || 1);
  const v00 = values[j0][i0];
  const v10 = values[j0][i1];
  const v01 = values[j1][i0];
  const v11 = values[j1][i1];
  return (
    v00 * (1 - tx) * (1 - ty) + v10 * tx * (1 - ty) + v01 * (1 - tx) * ty + v11 * tx * ty
  );
}

function nearestIndex(arr: number[], value: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < arr.length; i++) {
    const d = Math.abs(arr[i] - value);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function upperIndex(arr: number[], value: number): number {
  if (value <= arr[0]) return 0;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] >= value) return i;
  }
  return arr.length - 1;
}

function sampleCustomCell(grid: CustomGrid, u: number): { i: number; j: number } {
  let acc = 0;
  for (let j = 0; j < grid.phis.length; j++) {
    for (let i = 0; i < grid.thetas.length; i++) {
      acc += grid.cellWeights[j][i];
      if (u <= acc) return { i, j };
    }
  }
  return { i: 0, j: 0 };
}

export function validateCustomSamples(samples: CustomDistributionSample[]): CustomValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const votes = new Map<string, number>();
  let outOfRange = 0;
  let negativeOrNaN = 0;
  if (!samples.length) errors.push('No data rows found.');
  samples.forEach((s, idx) => {
    const row = idx + 2; // header is line 1
    if (!Number.isFinite(s.thetaDeg) || s.thetaDeg < -180 || s.thetaDeg > 180) {
      outOfRange++;
      warnings.push(`Row ${row}: theta_deg ${s.thetaDeg} outside [-180, 180].`);
    }
    if (!Number.isFinite(s.phiDeg) || s.phiDeg < -90 || s.phiDeg > 90) {
      outOfRange++;
      warnings.push(`Row ${row}: phi_deg ${s.phiDeg} outside [-90, 90].`);
    }
    if (!Number.isFinite(s.relativeIntensity) || s.relativeIntensity < 0) {
      negativeOrNaN++;
      warnings.push(`Row ${row}: relative_intensity must be a finite value ≥ 0.`);
    }
    const key = `${s.thetaDeg},${s.phiDeg}`;
    votes.set(key, (votes.get(key) ?? 0) + 1);
  });
  const duplicateKeys = Array.from(votes.entries())
    .filter(([, n]) => n > 1)
    .map(([k]) => k);
  if (duplicateKeys.length) {
    warnings.push(`${duplicateKeys.length} duplicated (theta, phi) pair(s); the last value wins.`);
  }
  const thetas = uniqSorted(samples.map((s) => s.thetaDeg));
  const phis = uniqSorted(samples.map((s) => s.phiDeg));
  const missingCells = Math.max(0, thetas.length * phis.length - votes.size);
  if (missingCells > 0) {
    warnings.push(`${missingCells} grid cell(s) missing; missing angles emit 0.`);
  }
  if (samples.every((s) => s.relativeIntensity === 0)) errors.push('All relative_intensity values are zero.');
  return {
    valid: errors.length === 0,
    errors,
    warnings: warnings.slice(0, 20),
    rows: samples.length,
    duplicateKeys,
    missingCells,
    outOfRange,
    negativeOrNaN,
  };
}

export const CSV_HEADER = 'theta_deg,phi_deg,relative_intensity';

/** Parse a LED distribution CSV. Throws for a missing header. */
export function parseDistributionCsv(text: string): {
  samples: CustomDistributionSample[];
  validation: CustomValidation;
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  if (!lines.length) {
    return {
      samples: [],
      validation: { ...validateCustomSamples([]), errors: ['CSV is empty.'] },
    };
  }
  const header = lines[0].replace(/\s+/g, '').toLowerCase();
  if (header !== CSV_HEADER) {
    throw new Error(`CSV header must be "${CSV_HEADER}" (received "${lines[0]}").`);
  }
  const samples: CustomDistributionSample[] = [];
  const errors: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',').map((c) => c.trim());
    if (cells.length !== 3) {
      errors.push(`Row ${i + 1}: expected 3 columns, got ${cells.length}.`);
      continue;
    }
    const [t, p, v] = cells.map(Number);
    if (!Number.isFinite(t) || !Number.isFinite(p) || !Number.isFinite(v)) {
      errors.push(`Row ${i + 1}: non-numeric value.`);
      continue;
    }
    samples.push({ thetaDeg: t, phiDeg: p, relativeIntensity: v });
  }
  const validation = validateCustomSamples(samples);
  const merged: CustomValidation = {
    ...validation,
    valid: validation.valid && errors.length === 0,
    errors: [...errors, ...validation.errors],
  };
  return { samples, validation: merged };
}

/** Direction vector for an emitted (theta, phi) in degrees. */
export function directionFromDeg(thetaDeg: number, phiDeg: number): Vec3 {
  const cp = Math.cos(phiDeg * DEG);
  return vec3(cp * Math.cos(thetaDeg * DEG), cp * Math.sin(thetaDeg * DEG), Math.sin(phiDeg * DEG));
}

/** Default custom curve used by the demo CSV loader (a smooth 41° beam). */
export function demoCustomDistribution(): CustomDistributionSample[] {
  const out: CustomDistributionSample[] = [];
  for (let theta = -90; theta <= 90; theta += 10) {
    out.push({ thetaDeg: theta, phiDeg: 0, relativeIntensity: Math.pow(Math.max(0, Math.cos(theta * DEG)), 3) });
  }
  return out;
}

