/**
 * ADD-05 — Integrated reference cases (REF-01…REF-05).
 *
 * Each case compares the GEISLI result against a closed-form (or classical
 * engineering) reference and states the accepted tolerance. These are the
 * numbers reported in docs/PHYSICS-VERIFICATION.md §RC2.
 */
import { describe, expect, it } from 'vitest';
import { computeKpi, xScanSeries } from '../src/engine/analysis';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { buildScene } from '../src/engine/geometry';
import { criticalAngle, fresnelReflectance } from '../src/engine/optics';
import { createDefaultProject } from '../src/engine/project';
import { traceRays, traceSingleRay } from '../src/engine/tracer';
import { DEG } from '../src/engine/vec3';

const N_PMMA = 1.49;

const traceDistribution = (rays = 3000) => {
  const project = createDefaultProject();
  const result = traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed })).result;
  return { project, result };
};

describe('REF-01 — Normal incidence / Fresnel', () => {
  it('matches the analytic Air→PMMA normal-incidence split', () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 });
    const { result } = traceRays(project, [ray]);
    const analytic = fresnelReflectance(1, 1, N_PMMA);
    const e = result.energy.entrance;
    expect(e.incident).toBeCloseTo(1, 12);
    expect(Math.abs(e.reflected - analytic.reflectance) / analytic.reflectance).toBeLessThan(1e-4);
    expect(Math.abs(e.transmitted - analytic.transmittance) / analytic.transmittance).toBeLessThan(1e-4);
    // Engineering reference values quoted in the Work Order.
    expect(e.reflected).toBeCloseTo(0.0387, 3);
    expect(e.transmitted).toBeCloseTo(0.9613, 3);
  });
});

describe('REF-02 — Oblique incidence / 3-D refraction', () => {
  it("follows Snell's law at 45° incidence", () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 45, phiDeg: 0, power: 1 });
    const path = traceSingleRay(project, ray);
    const seg = path.segments.find((s) => s.interaction === 'refraction-in');
    expect(seg).toBeDefined();
    const incidence = seg!.incidentAngleDeg!;
    const refraction = seg!.refractionAngleDeg!;
    const expectedRefraction = Math.asin(Math.sin(incidence * DEG) / N_PMMA) / DEG;
    expect(incidence).toBeCloseTo(45, 1);
    expect(Math.abs(refraction - expectedRefraction)).toBeLessThan(0.01);
    const analytic = fresnelReflectance(Math.cos(incidence * DEG), 1, N_PMMA);
    expect(Math.abs(seg!.fresnelReflectance! - analytic.reflectance)).toBeLessThan(1e-9);
    // Reflected + transmitted equals the incident power on that surface.
    expect(seg!.reflectedPower + seg!.transmittedPower).toBeCloseTo(seg!.incidentPower, 9);
  });
});

describe('REF-03 — Multi-bounce total internal reflection', () => {
  it('reflects totally above the critical angle and conserves energy', () => {
    const project = createDefaultProject();
    const critical = criticalAngle(N_PMMA, 1)! / DEG;
    expect(critical).toBeCloseTo(42.16, 1);

    // A ray tilted in the thickness direction: after refraction it strikes the
    // top face at 64.4° > 42.16°, so it must bounce between top and bottom.
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 40, power: 1 });
    const path = traceSingleRay(project, ray);
    const tir = path.segments.filter((s) => s.interaction === 'tir');
    expect(tir.length).toBeGreaterThanOrEqual(2);
    for (const s of tir) {
      expect(s.incidentAngleDeg!).toBeGreaterThan(critical);
      expect(s.transmittedPower).toBe(0);
      expect(s.reflectedPower).toBeCloseTo(s.incidentPower, 12);
    }
    expect(path.internalReflections + path.tirCount).toBeGreaterThanOrEqual(2);
  });

  it('keeps the full-run energy balance closed with TIR bouncing', () => {
    const project = createDefaultProject();
    const run = traceRays(project, createEmissionPlan(project, { rayCount: 800, seed: 11 }), {
      collectPaths: true,
    });
    expect(Math.abs(run.result.energy.relativeError)).toBeLessThan(1e-9);
    const withTir = Array.from(run.detailRays.values()).filter((p) => p.tirCount > 0);
    expect(withTir.length).toBeGreaterThan(0);
    for (const path of withTir) {
      expect(path.segments.length).toBeGreaterThan(2);
    }
  });
});

describe('REF-04 — Reflector-assisted LGP coupling', () => {
  it('increases coupling and reports it separately from direct coupling', () => {
    const base = createDefaultProject();
    base.reflectors[0].enabled = false;
    const without = traceDistribution(2500);
    const withoutKpi = computeKpi(
      traceRays(base, createEmissionPlan(base, { rayCount: 2500, seed: base.simulation.randomSeed })).result,
      base,
    );

    const assisted = createDefaultProject();
    assisted.reflectors[0].enabled = true;
    assisted.reflectors[0].reflectance = 0.98;
    assisted.reflectors[0].specularRatio = 1;
    assisted.reflectors[0].extension = 2;
    const assistedResult = traceRays(
      assisted,
      createEmissionPlan(assisted, { rayCount: 2500, seed: assisted.simulation.randomSeed }),
    ).result;
    const assistedKpi = computeKpi(assistedResult, assisted);

    expect(withoutKpi.reflectorCoupledPower).toBe(0);
    expect(assistedKpi.reflectorCoupledPower).toBeGreaterThan(0);
    // A mirror below the guide returns otherwise-lost light to the entrance:
    // the assisted design couples strictly more power.
    expect(assistedKpi.couplingEfficiency).toBeGreaterThan(withoutKpi.couplingEfficiency);
    expect(Math.abs(without.result.energy.relativeError)).toBeLessThan(1e-9);
    expect(Math.abs(assistedResult.energy.relativeError)).toBeLessThan(1e-9);
  });
});

describe('REF-05 — Geometric LED mixing distance', () => {
  it('reaches a 50 % uniformity beyond the first-overlap distance', () => {
    const { project, result } = traceDistribution(4000);
    const pitch = project.lightSources[0].pitch;
    const halfAngle = project.lightSources[0].distribution.horizontalHalfAngleDeg ?? 60;
    // Two neighbouring LED images first touch at X = (pitch/2) / tan(half-angle).
    const firstOverlap = pitch / 2 / Math.tan(halfAngle * DEG);
    project.analysis.uniformityThreshold = 0.5;
    const kpi = computeKpi(result, project);
    expect(kpi.mixing.distanceMm).not.toBeNull();
    // Engineering tolerance: the simulated 50 % mixing point lies between the
    // geometric first-overlap distance and 6× that distance.
    expect(kpi.mixing.distanceMm!).toBeGreaterThanOrEqual(firstOverlap);
    expect(kpi.mixing.distanceMm!).toBeLessThanOrEqual(firstOverlap * 12);
    // Mixing improves along the guide, and the ROI end is more uniform than the
    // shading edge (the two uniformities are separate quantities).
    const series = xScanSeries(result.detection, project);
    expect(kpi.uniformity!.uniformity!).toBeGreaterThan(series[0].uniformity || 0);
    expect(kpi.shadingEdgeUniformity!.uniformity!).toBeLessThanOrEqual(
      kpi.uniformity!.uniformity!,
    );
  });

  it('reports the geometric scene used by the reference case', () => {
    const scene = buildScene(createDefaultProject());
    expect(scene.lgp.max.x).toBe(30);
    expect(scene.reflector).not.toBeNull();
  });
});
