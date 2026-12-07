/**
 * WO-R2-POC-CAD / CP3 — Interactive Detector and Effective Serration.
 *
 *   - the detector is a non-invasive plane; moving it re-measures from the trace
 *     cache and never re-runs the ray tracing,
 *   - a drag preview matches the live accumulator at the same position,
 *   - Effective Serration doubles the horizontal angle at the planar entrance,
 *     keeps the vertical angle and preserves the optical power exactly,
 *   - a Physical CAD Surface and the equivalent model never apply together.
 */
import { describe, expect, it } from 'vitest';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { lgpPart } from '../src/engine/parts';
import { createDefaultProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { detectorSnapTargets, gridFlux, remeasureDetector, snapDetectorX } from '../src/engine/remeasure';
import {
  effectiveSerration,
  expandHorizontalDirection,
  horizontalAnglePercentiles,
} from '../src/engine/serration';
import { traceRays } from '../src/engine/tracer';

const DEG = Math.PI / 180;

const trace = (project: ProjectFile, rays = 400) =>
  traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed })).result;

const narrowBeam = (project: ProjectFile): void => {
  project.lightSources[0].distribution.horizontalHalfAngleDeg = 30;
  project.lightSources[0].distribution.verticalHalfAngleDeg = 30;
  project.lightSources[0].distribution.horizontalCutoffDeg = 89;
  project.lightSources[0].distribution.verticalCutoffDeg = 89;
};

/** Horizontal and vertical angle of a direction (deg). */
const anglesOf = (dx: number, dy: number, dz: number): { h: number; v: number } => {
  const l = Math.hypot(dx, dy, dz) || 1;
  return {
    h: (Math.atan2(dy, dx) * 180) / Math.PI,
    v: (Math.asin(dz / l) * 180) / Math.PI,
  };
};

/** Angles of the first LGP-internal leg of a single traced ray. */
const insideAngles = (project: ProjectFile, thetaDeg: number, phiDeg: number): { h: number; v: number } => {
  const { detailRays } = traceRays(project, [createSingleRay(project, { ledIndex: 2, thetaDeg, phiDeg, power: 1 })], {
    collectPaths: true,
    seed: 1,
  });
  const path = [...detailRays.values()][0];
  const segment = path.segments.find((s) => s.medium === 'lgp');
  if (!segment) throw new Error('ray never entered the LGP');
  return anglesOf(
    segment.end.x - segment.start.x,
    segment.end.y - segment.start.y,
    segment.end.z - segment.start.z,
  );
};

describe('CP3 — Effective Serration', () => {
  it('expands the horizontal angle, keeps the vertical angle and stays a unit vector', () => {
    const dir = { x: Math.cos(20 * DEG), y: Math.sin(20 * DEG), z: 0 };
    const out = expandHorizontalDirection(dir, 2);
    expect(Math.hypot(out.x, out.y, out.z)).toBeCloseTo(1, 12);
    expect(Math.atan2(out.y, out.x) / DEG).toBeCloseTo(40, 9);
    expect(Math.asin(out.z) / DEG).toBeCloseTo(0, 9);

    const tilted = { x: Math.cos(20 * DEG) * Math.cos(30 * DEG), y: Math.sin(20 * DEG) * Math.cos(30 * DEG), z: Math.sin(30 * DEG) };
    const out2 = expandHorizontalDirection(tilted, 2);
    expect(Math.asin(out2.z) / DEG).toBeCloseTo(30, 9);
    expect(Math.atan2(out2.y, out2.x) / DEG).toBeCloseTo(40, 9);
  });

  it('clamps a doubled grazing angle just below 90° instead of turning the ray back', () => {
    const out = expandHorizontalDirection({ x: 0.1, y: 0.99, z: 0 }, 2);
    const h = Math.atan2(out.y, out.x) / DEG;
    expect(h).toBeGreaterThan(89);
    expect(h).toBeLessThanOrEqual(89.5000001);
    expect(out.x).toBeGreaterThan(0);
  });

  it('doubles the entrance horizontal angle and preserves the vertical one', () => {
    const off = createDefaultProject();
    const on = createDefaultProject();
    on.serration.enabled = true;
    expect(effectiveSerration(on).active).toBe(true);

    const offAngles = insideAngles(off, 20, 0);
    const onAngles = insideAngles(on, 20, 0);
    const snell = (Math.asin(Math.sin(20 * DEG) / 1.49) * 180) / Math.PI;
    expect(offAngles.h).toBeCloseTo(snell, 2);
    expect(onAngles.h).toBeCloseTo(snell * 2, 2);
    expect(onAngles.h).toBeCloseTo(offAngles.h * 2, 2);

    // Oblique in thickness: the vertical angle is unchanged by the equivalent model.
    const offV = insideAngles(off, 20, 30);
    const onV = insideAngles(on, 20, 30);
    expect(onV.v).toBeCloseTo(offV.v, 6);
    expect(onV.h).toBeCloseTo(offV.h * 2, 2);
  });

  it('preserves the optical power exactly (60° → 120° reference full angle)', () => {
    const off = createDefaultProject();
    narrowBeam(off);
    const on = createDefaultProject();
    narrowBeam(on);
    on.serration.enabled = true;

    const offResult = trace(off, 300);
    const onResult = trace(on, 300);
    expect(onResult.energy.initial).toBeCloseTo(offResult.energy.initial, 12);
    expect(onResult.energy.entrance.incident).toBeCloseTo(offResult.energy.entrance.incident, 12);
    expect(onResult.energy.entrance.transmitted).toBeCloseTo(offResult.energy.entrance.transmitted, 12);
    expect(Math.abs(onResult.energy.relativeError)).toBeLessThan(1e-9);

    const angles = (result: typeof onResult): number[] => {
      const m = result.measurement;
      const seen = new Set<number>();
      const out: number[] = [];
      for (let k = 0; k < m.count; k++) {
        if (m.medium[k] !== 1) continue;
        const ray = m.rayIndex[k];
        if (seen.has(ray)) continue;
        seen.add(ray);
        const o = k * 6;
        out.push(Math.atan2(m.positions[o + 4] - m.positions[o + 1], m.positions[o + 3] - m.positions[o]) * (180 / Math.PI));
      }
      return out;
    };
    const offP = horizontalAnglePercentiles(angles(offResult));
    const onP = horizontalAnglePercentiles(angles(onResult));
    // Every percentile of the horizontal angle is doubled.
    expect(onP.p50 / offP.p50).toBeGreaterThan(1.8);
    expect(onP.p50 / offP.p50).toBeLessThan(2.2);
    expect(onP.p75 / offP.p75).toBeGreaterThan(1.7);
    expect(onP.p75 / offP.p75).toBeLessThan(2.3);
  });

  it('never applies the equivalent model on a physical serrated CAD surface', () => {
    const project = createDefaultProject();
    project.serration.enabled = true;
    const lgp = lgpPart(project)!;
    lgp.native!.surface = 'serration';
    const state = effectiveSerration(project);
    expect(state.active).toBe(false);
    expect(state.reason).toContain('physical serration');
    // The traced entrance angle is the unexpanded one.
    const off = createDefaultProject();
    const withPhysical = insideAngles(project, 20, 0);
    const plain = insideAngles(off, 20, 0);
    expect(withPhysical.h).toBeCloseTo(plain.h, 6);
  });
});

describe('CP3 — Interactive Detector', () => {
  it('re-measures from the trace cache without re-running the tracing', () => {
    const project = createDefaultProject();
    const result = trace(project, 500);
    const live = result.detection.detectors.find((d) => d.id === 'det-primary')!;
    const preview = remeasureDetector(project, result.measurement, 'det-primary')!;
    const liveFlux = gridFlux(live);
    const previewFlux = gridFlux(preview);
    expect(previewFlux.forward).toBeCloseTo(liveFlux.forward, 4);
    expect(previewFlux.backward).toBeCloseTo(liveFlux.backward, 4);
    expect(previewFlux.net).toBeCloseTo(liveFlux.net, 4);
    // The cache is the whole run at this size.
    expect(result.measurement.rays).toBe(result.measurement.totalRays);
  });

  it('moves the observation plane and changes the measured flux', () => {
    const project = createDefaultProject();
    const result = trace(project, 500);
    const atShading = remeasureDetector(project, result.measurement, 'det-primary')!;
    const downstream = remeasureDetector(project, result.measurement, 'det-primary', { position: 20 })!;
    expect(downstream.position).toBe(20);
    expect(Math.abs(gridFlux(downstream).net - gridFlux(atShading).net)).toBeGreaterThan(1e-4);
    expect(downstream.count.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('serves a drag preview fast enough to stay interactive', () => {
    const project = createDefaultProject();
    const result = trace(project, 400);
    const start = Date.now();
    let last = null;
    for (let i = 0; i < 60; i++) {
      last = remeasureDetector(project, result.measurement, 'det-primary', { position: 2 + i * 0.4 });
    }
    const elapsed = Date.now() - start;
    expect(last).not.toBeNull();
    // 60 positions of the cached run in well under a second: no ray tracing.
    expect(elapsed).toBeLessThan(1500);
  });

  it('snaps the detector to real geometry', () => {
    const project = createDefaultProject();
    const targets = detectorSnapTargets(project);
    expect(targets.map((t) => t.label)).toContain(`Shading edge (${project.shading.length} mm)`);
    const snapped = snapDetectorX(project, 2.2);
    expect(snapped.x).toBe(2);
    expect(snapped.label).toContain('Shading edge');
    const free = snapDetectorX(project, 8.4);
    expect(free.x).toBe(8.4);
    expect(free.label).toBeNull();
  });
});
