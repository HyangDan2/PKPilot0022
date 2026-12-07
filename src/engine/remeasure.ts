/**
 * R2 CP3 (§9) — Interactive Detector re-measurement from the trace cache.
 *
 * A detector move is an *observation* change, not a physics change: the rays
 * already traced through the design are unchanged. This module re-intersects
 * the cached segment paths with the detector's new plane, so a drag can update
 * the heatmap and the line profile without re-running the ray tracing.
 *
 * The cache is a subsample of the run when the run is large (`rays/totalRays`);
 * a full-resolution re-measurement is a normal Run in the worker.
 */
import { CLASSIFICATION_CODE } from './constants';
import { createDetectorGrid, resolveDetector } from './detector';
import type { DetectorGrid } from './detector';
import type { ProjectFile } from './project';
import type { MeasureSegmentCache, RayClassification } from './types';

/** Reverse of CLASSIFICATION_CODE (code → name). */
const CLASSIFICATION_NAME: RayClassification[] = (() => {
  const out: RayClassification[] = new Array(9);
  for (const [name, code] of Object.entries(CLASSIFICATION_CODE)) {
    out[code] = name as RayClassification;
  }
  return out;
})();

export interface RemeasureOptions {
  /** Detector position override (mm) — the position the detector is dragged to. */
  position?: number;
}

/**
 * Re-measure one detector from a cached trace.
 *
 * Only LGP-internal segments are attenuated by Beer–Lambert (same rule as the
 * live accumulator). The entrance detector's Fresnel-transmitted crossing power
 * is not in the cache; its preview uses the incident segment power, so the
 * entrance preview is approximate — the full run remains authoritative.
 */
export function remeasureDetector(
  project: ProjectFile,
  cache: MeasureSegmentCache,
  detectorId: string,
  options: RemeasureOptions = {},
): DetectorGrid | null {
  const config = project.detectors.find((d) => d.id === detectorId);
  if (!config) return null;
  const resolved = resolveDetector(project, config);
  if (options.position != null) resolved.position = options.position;
  const grid = createDetectorGrid(resolved);
  const alpha = project.materials.lgp.absorptionCoefficient;
  const bulk = project.simulation.bulkAbsorption && alpha > 0;
  const axis = resolved.axis;
  const uAxis = resolved.uAxis;
  const vAxis = resolved.vAxis;
  const pos = resolved.position;
  const eps = 1e-9;
  const positions = cache.positions;
  for (let k = 0; k < cache.count; k++) {
    const classification = CLASSIFICATION_NAME[cache.classification[k]];
    if (!classification) continue;
    if (resolved.classificationFilter && !resolved.classificationFilter.has(classification)) continue;
    if (resolved.sourceFilter && !resolved.sourceFilter.has(cache.sourceId[k])) continue;
    const o = k * 6;
    const ax = positions[o];
    const ay = positions[o + 1];
    const az = positions[o + 2];
    const bx = positions[o + 3];
    const by = positions[o + 4];
    const bz = positions[o + 5];
    const a = axis === 0 ? ax : axis === 1 ? ay : az;
    const b = axis === 0 ? bx : axis === 1 ? by : bz;
    let forward: boolean;
    if (a < pos - eps && b >= pos - eps) forward = true;
    else if (a > pos + eps && b <= pos + eps) forward = false;
    else continue;
    const denom = b - a;
    if (denom > -1e-15 && denom < 1e-15) continue;
    const tRaw = (pos - a) / denom;
    if (tRaw < -1e-9 || tRaw > 1 + 1e-9) continue;
    const t = Math.min(1, Math.max(0, tRaw));
    const u0 = uAxis === 0 ? ax : uAxis === 1 ? ay : az;
    const u1 = uAxis === 0 ? bx : uAxis === 1 ? by : bz;
    const v0 = vAxis === 0 ? ax : vAxis === 1 ? ay : az;
    const v1 = vAxis === 0 ? bx : vAxis === 1 ? by : bz;
    const u = u0 + (u1 - u0) * t;
    const v = v0 + (v1 - v0) * t;
    if (u < resolved.uMin || u > resolved.uMax || v < resolved.vMin || v > resolved.vMax) continue;
    const iu = Math.min(resolved.nu - 1, Math.max(0, ((u - resolved.uMin) * resolved.uScale) | 0));
    const iv = Math.min(resolved.nv - 1, Math.max(0, ((v - resolved.vMin) * resolved.vScale) | 0));
    const cell = iv * resolved.nu + iu;
    const length = Math.hypot(bx - ax, by - ay, bz - az);
    let power = cache.power[k];
    if (bulk && cache.medium[k] === 1) power *= Math.exp(-alpha * length * t);
    if (forward) {
      grid.forward[cell] += power;
      grid.forwardCount[cell] += 1;
    } else {
      grid.backward[cell] += power;
      grid.backwardCount[cell] += 1;
    }
    grid.count[cell] += 1;
  }
  return grid;
}

/** Total flux of a detector grid under its crossing mode (W). */
export function gridFlux(grid: DetectorGrid): { forward: number; backward: number; net: number } {
  let forward = 0;
  let backward = 0;
  for (let i = 0; i < grid.forward.length; i++) {
    forward += grid.forward[i];
    backward += grid.backward[i];
  }
  return { forward, backward, net: forward - backward };
}

/**
 * Snap targets for the interactive detector: every geometric plane a detector
 * may reasonably lock onto (LGP faces, shading edge, Guard planes).
 */
export function detectorSnapTargets(project: ProjectFile): Array<{ x: number; label: string }> {
  const { length: L } = project.geometry.lgp;
  const targets: Array<{ x: number; label: string }> = [
    { x: 0, label: 'LGP entrance (X=0)' },
    { x: project.shading.length, label: `Shading edge (${project.shading.length} mm)` },
    { x: L, label: `LGP exit (${L} mm)` },
  ];
  for (const part of project.parts) {
    if (part.kind.startsWith('guard-') && part.enabled) {
      targets.push({ x: part.transform.positionMm.x, label: part.name });
    }
  }
  return targets.sort((a, b) => a.x - b.x);
}

/** Snap an X position to the nearest target within `toleranceMm`. */
export function snapDetectorX(
  project: ProjectFile,
  x: number,
  toleranceMm = 0.5,
): { x: number; label: string | null } {
  let best: { x: number; label: string } | null = null;
  let bestD = Infinity;
  for (const target of detectorSnapTargets(project)) {
    const d = Math.abs(target.x - x);
    if (d < bestD) {
      bestD = d;
      best = target;
    }
  }
  return best && bestD <= toleranceMm ? { x: best.x, label: best.label } : { x, label: null };
}
