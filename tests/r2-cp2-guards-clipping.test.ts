/**
 * WO-R2-POC-CAD / CP2 — Optical Guard and Impact Position Clipping.
 *
 * The tests state the physics they protect:
 *   - a Guard is an opaque, partly absorbing, partly reflecting housing wall,
 *   - switching a Guard on changes the traced leakage and the KPI, with energy
 *     still closed exactly,
 *   - a Guard reflection does not terminate the ray (it can re-enter the LGP),
 *   - every rendered segment ends on a real impact, never on an infinite
 *     extension, while physics termination and detector observation stay whole.
 */
import { describe, expect, it } from 'vitest';
import { computeKpi } from '../src/engine/analysis';
import { SURFACE_ID } from '../src/engine/constants';
import { createEmissionPlan } from '../src/engine/emission';
import { buildScene } from '../src/engine/geometry';
import { guardParts } from '../src/engine/parts';
import { createDefaultProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';

const RAYS = 400;

const trace = (project: ProjectFile, rays = RAYS) =>
  traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed })).result;

const setGuards = (project: ProjectFile, enabled: boolean, reflectance?: number, diffuseRatio?: number): void => {
  for (const guard of guardParts(project)) {
    guard.enabled = enabled;
    if (reflectance != null) guard.opticalProperties.reflectance = reflectance;
    if (diffuseRatio != null) guard.opticalProperties.diffuseRatio = diffuseRatio;
  }
};

const leakage = (project: ProjectFile): number => {
  const r = trace(project);
  return r.energy.topLeakage + r.energy.bottomLeakage + r.energy.sideLeakage;
};

describe('CP2 — Optical Guard', () => {
  it('only enabled Guards enter the optical scene', () => {
    const off = createDefaultProject();
    expect(buildScene(off).guards).toEqual([]);
    const on = createDefaultProject();
    setGuards(on, true);
    const scene = buildScene(on);
    expect(scene.guards).toHaveLength(6);
    expect(scene.surfaces.filter((s) => s.kind === 'guard')).toHaveLength(6);
    expect(new Set(scene.guards.map((g) => g.surfaceId)).size).toBe(6);
  });

  it('reduces the traced leakage and shows it in the KPI', () => {
    const offProject = createDefaultProject();
    setGuards(offProject, false);
    const offResult = trace(offProject);
    const offKpi = computeKpi(offResult, offProject);

    const onProject = createDefaultProject();
    setGuards(onProject, true);
    const onResult = trace(onProject);
    const onKpi = computeKpi(onResult, onProject);

    const offLeak = offResult.energy.topLeakage + offResult.energy.bottomLeakage + offResult.energy.sideLeakage;
    const onLeak = onResult.energy.topLeakage + onResult.energy.bottomLeakage + onResult.energy.sideLeakage;
    expect(onLeak).toBeLessThan(offLeak * 0.75);
    expect(onResult.energy.absorbed).toBeGreaterThan(offResult.energy.absorbed * 5);
    expect(onKpi.guidedPower).not.toBeCloseTo(offKpi.guidedPower, 6);
    // Guard bookkeeping is real: light reached the housing and part of it was
    // absorbed there.
    expect(onResult.energy.guard!.incident).toBeGreaterThan(0);
    expect(onResult.energy.guard!.absorbed).toBeGreaterThan(0);
    expect(onResult.energy.guard!.reflected).toBeGreaterThan(0);
    // OFF: no Guard interaction at all.
    expect(offResult.energy.guard!.incident).toBe(0);
    // Energy stays closed to machine precision in both cases.
    expect(Math.abs(onResult.energy.relativeError)).toBeLessThan(1e-9);
    expect(Math.abs(offResult.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('books the Guard absorption exactly as (1 − R) of the incident power', () => {
    const project = createDefaultProject();
    setGuards(project, true, 0.6, 0.5);
    const result = trace(project);
    const guard = result.energy.guard!;
    expect(guard.absorbed + guard.reflected).toBeCloseTo(guard.incident, 6);
    expect(guard.absorbed / guard.incident).toBeCloseTo(0.4, 3);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('turns a fully absorbing Guard into pure absorption (no reflection)', () => {
    const project = createDefaultProject();
    setGuards(project, true, 0, 0);
    const result = trace(project);
    expect(result.energy.guard!.incident).toBeGreaterThan(0);
    expect(result.energy.guard!.reflected).toBe(0);
    expect(result.energy.guard!.absorbed).toBeCloseTo(result.energy.guard!.incident, 6);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    // Opaque and fully absorbing: less light leaves the assembly than with a
    // reflective housing.
    const open = createDefaultProject();
    setGuards(open, true);
    expect(leakage(project)).not.toBeCloseTo(leakage(open), 6);
  });

  it('keeps tracing a ray after a Guard impact', () => {
    const project = createDefaultProject();
    setGuards(project, true);
    const { result, detailRays } = traceRays(
      project,
      createEmissionPlan(project, { rayCount: 200, seed: 3 }),
      { collectPaths: true },
    );
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    const guardIds = new Set(buildScene(project).guards.map((g) => g.surfaceId));
    const continued = [...detailRays.values()].filter((path) =>
      path.segments.some(
        (segment, index) =>
          guardIds.has(segment.surfaceId) && index < path.segments.length - 1,
      ),
    );
    expect(continued.length).toBeGreaterThan(0);
  });
});

describe('CP2 — Impact Position Clipping (§11)', () => {
  it('never renders an infinite ray extension by default', () => {
    const project = createDefaultProject();
    setGuards(project, true);
    const result = trace(project);
    const buffer = result.buffer;
    expect(buffer.count).toBeGreaterThan(0);
    // Every segment ends on a real surface, or — for a ray that has no impact at
    // all — is that ray's only (bounded) leg.
    const perRay = new Map<number, number>();
    for (let i = 0; i < buffer.count; i++) {
      const ray = buffer.rayIndex[i];
      perRay.set(ray, (perRay.get(ray) ?? 0) + 1);
    }
    for (let i = 0; i < buffer.count; i++) {
      if (buffer.surfaceId[i] !== SURFACE_ID.FREE_SPACE) continue;
      expect(perRay.get(buffer.rayIndex[i])).toBe(1);
    }
  });

  it('ends every rendered segment inside the scene bounds', () => {
    const project = createDefaultProject();
    const scene = buildScene(project);
    const result = trace(project, 200);
    const pad = 1e-6;
    for (let i = 0; i < result.buffer.count; i++) {
      const o = i * 6;
      for (const [x, y, z] of [
        [result.buffer.positions[o], result.buffer.positions[o + 1], result.buffer.positions[o + 2]],
        [result.buffer.positions[o + 3], result.buffer.positions[o + 4], result.buffer.positions[o + 5]],
      ]) {
        expect(x).toBeGreaterThanOrEqual(scene.bounds.min.x - pad);
        expect(x).toBeLessThanOrEqual(scene.bounds.max.x + pad);
        expect(y).toBeGreaterThanOrEqual(scene.bounds.min.y - pad);
        expect(y).toBeLessThanOrEqual(scene.bounds.max.y + pad);
        expect(z).toBeGreaterThanOrEqual(scene.bounds.min.z - pad);
        expect(z).toBeLessThanOrEqual(scene.bounds.max.z + pad);
      }
    }
  });

  it('separates rendering clipping from physics termination', () => {
    // Physics still measures the escaped ray; the 'bounds' render mode is a
    // diagnostic that draws a bounded leg instead of nothing.
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 200, seed: 9 });
    const clipped = traceRays(project, rays, { escapeRenderMode: 'impact' }).result;
    const bounded = traceRays(project, rays, { escapeRenderMode: 'bounds' }).result;
    // Same physics: energy and detector flux are identical.
    expect(bounded.energy.topLeakage).toBeCloseTo(clipped.energy.topLeakage, 12);
    expect(bounded.energy.sideLeakage).toBeCloseTo(clipped.energy.sideLeakage, 12);
    const xScan = (r: typeof clipped) => Array.from(r.detection.xScan.forward).reduce((a, b) => a + b, 0);
    expect(xScan(bounded)).toBeCloseTo(xScan(clipped), 9);
    // Only the rendering differs, and only for rays that had already left.
    expect(bounded.buffer.count).toBeGreaterThan(clipped.buffer.count);
  });
});
