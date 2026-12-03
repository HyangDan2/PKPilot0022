/**
 * R2 CP3 (§10) — Effective Serration of a planar entrance face.
 *
 * The equivalent model replaces a real serration / lenticular entrance surface
 * by an angular expansion of the transmitted beam:
 *
 *   On/OFF
 *   60° → 120° reference full angle (×2 on the horizontal full angle)
 *   Horizontal (θ, LED pitch axis) angular expansion ×2
 *   Vertical (φ, thickness axis) angle unchanged
 *   Optical power preserved (every ray keeps its power; one ray in, one out)
 *
 * It is mutually exclusive with a Physical CAD Surface: when the LGP part
 * declares a serrated or lenticular inner surface, the equivalent model must not
 * be applied on top of it (no double counting of the diffusion effect).
 */
import type { ProjectFile } from './project';
import { lgpPart } from './parts';
import type { Vec3 } from './types';
import { DEG, clamp, vec3 } from './vec3';

export interface EffectiveSerrationState {
  active: boolean;
  expansion: number;
  referenceFullAngleDeg: number;
  targetFullAngleDeg: number;
  /** Why the equivalent model is not applied (null when active). */
  reason: string | null;
}

export function effectiveSerration(project: ProjectFile): EffectiveSerrationState {
  const config = project.serration;
  const lgp = lgpPart(project);
  // Native: the Part's inner-surface model. Imported (CP4): a physical surface
  // is declared by the Optical Role of a specific B-Rep Face.
  const importedSurface = lgp?.geometrySource === 'imported'
    ? (lgp.faceRoles ?? []).find((f) => f.surface && f.surface !== 'planar')?.surface ?? 'planar'
    : 'planar';
  const surface = lgp?.native?.surface ?? importedSurface;
  const referenceFullAngleDeg = config.referenceFullAngleDeg ?? 60;
  const expansion = Math.max(1, Math.min(4, config.horizontalExpansion ?? 2));
  const targetFullAngleDeg = config.targetFullAngleDeg ?? referenceFullAngleDeg * expansion;
  if (surface !== 'planar') {
    return {
      active: false,
      expansion,
      referenceFullAngleDeg,
      targetFullAngleDeg,
      reason: `physical ${surface} surface on ${lgp?.name ?? 'LGP'} — equivalent serration disabled (no double counting)`,
    };
  }
  if (!config.enabled) {
    return {
      active: false,
      expansion,
      referenceFullAngleDeg,
      targetFullAngleDeg,
      reason: 'serration is switched off',
    };
  }
  return {
    active: true,
    expansion,
    referenceFullAngleDeg,
    targetFullAngleDeg,
    reason: null,
  };
}

/**
 * Expand the horizontal angle of a direction by `expansion`, keep its vertical
 * angle (unless `preserveVertical` is false) and return a unit vector.
 *
 * θ is measured from +X in the XY plane (the LED pitch plane), φ from the XY
 * plane towards +Z — the same convention as the emission model. The horizontal
 * angle is clamped just below 90° so a remapped ray can never turn backward.
 */
export function expandHorizontalDirection(
  direction: Vec3,
  expansion: number,
  options: { preserveVertical?: boolean; maxHorizontalDeg?: number } = {},
): Vec3 {
  const factor = Math.max(1, expansion);
  const maxDeg = options.maxHorizontalDeg ?? 89.5;
  const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
  const d = vec3(direction.x / length, direction.y / length, direction.z / length);
  const phi = Math.asin(clamp(d.z, -1, 1));
  const theta = Math.atan2(d.y, d.x);
  let thetaOut = theta * factor;
  const limit = maxDeg * DEG;
  thetaOut = clamp(thetaOut, -limit, limit);
  const phiOut = options.preserveVertical === false ? clamp(phi * factor, -Math.PI / 2, Math.PI / 2) : phi;
  const cosPhi = Math.cos(phiOut);
  return vec3(
    cosPhi * Math.cos(thetaOut),
    cosPhi * Math.sin(thetaOut),
    Math.sin(phiOut),
  );
}

/**
 * Percentiles of the absolute horizontal angle of a sampled beam.
 *
 * A ×2 expansion of the horizontal angle maps every percentile to twice its
 * value (p50 15.6° → 31.2°), which is what the CP3 acceptance reports.
 */
export function horizontalAnglePercentiles(anglesDeg: number[]): {
  p25: number;
  p50: number;
  p75: number;
  p90: number;
} {
  if (anglesDeg.length === 0) return { p25: 0, p50: 0, p75: 0, p90: 0 };
  const sorted = anglesDeg.map((a) => Math.abs(a)).sort((a, b) => a - b);
  const at = (f: number): number => sorted[Math.floor(f * (sorted.length - 1))];
  return { p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9) };
}
