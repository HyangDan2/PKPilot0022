import { describe, expect, it } from 'vitest';
import { beerLambert } from '../src/engine/optics';
import {
  CSV_HEADER,
  distributionFluxIntegral,
  halfAngleToExponent,
  intensityAt,
  parseDistributionCsv,
  sampleDirection,
  summarizeDistribution,
  validateCustomSamples,
} from '../src/engine/distribution';
import { createDefaultProject } from '../src/engine/project';
import type { DistributionConfig } from '../src/engine/project';
import { createEmissionPlan, createSingleRay, mulberry32 } from '../src/engine/emission';
import { traceRays, traceSingleRay } from '../src/engine/tracer';
import { DEG, RAD } from '../src/engine/vec3';
import { createFanRays } from '../src/engine/emission';

const baseDistribution = (patch: Partial<DistributionConfig> = {}): DistributionConfig => ({
  kind: 'lambertian',
  halfIntensityAngleDeg: 60,
  cutoffAngleDeg: 90,
  axis: 'both',
  custom: [],
  ...patch,
});

describe('PHY-09 Lambertian reflection distribution', () => {
  it('samples a cosine-weighted hemisphere (mean cos = 2/3)', () => {
    const rng = mulberry32(12345);
    let sum = 0;
    const n = 200_000;
    for (let i = 0; i < n; i++) {
      const d = sampleDirection(baseDistribution(), rng);
      const dx = Math.cos(d.phiDeg * DEG) * Math.cos(d.thetaDeg * DEG);
      sum += dx;
    }
    expect(sum / n).toBeCloseTo(2 / 3, 2);
  });

  it('has the analytical 25 % of the flux inside 30°', () => {
    const rng = mulberry32(999);
    let inside = 0;
    const n = 200_000;
    for (let i = 0; i < n; i++) {
      const d = sampleDirection(baseDistribution(), rng);
      const dx = Math.cos(d.phiDeg * DEG) * Math.cos(d.thetaDeg * DEG);
      if (Math.acos(Math.min(1, dx)) * RAD <= 30) inside++;
    }
    expect(inside / n).toBeCloseTo(Math.sin(30 * DEG) ** 2, 2);
  });

  it('matches the analytic hemispherical flux integral π', () => {
    expect(distributionFluxIntegral(baseDistribution(), 0.5)).toBeCloseTo(Math.PI, 2);
  });
});

describe('PHY-10 Beer–Lambert attenuation', () => {
  it('attenuates by exp(-alpha L)', () => {
    expect(beerLambert(1, 0.01, 10)).toBeCloseTo(Math.exp(-0.1), 12);
    expect(beerLambert(0.5, 0.02, 25)).toBeCloseTo(0.5 * Math.exp(-0.5), 12);
  });

  it('is lossless with zero absorption or zero length', () => {
    expect(beerLambert(1, 0, 100)).toBe(1);
    expect(beerLambert(1, 0.5, 0)).toBe(1);
  });

  it('is applied along internal segments of a traced ray', () => {
    const project = createDefaultProject();
    project.materials.lgp.absorptionCoefficient = 0.02;
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 });
    const path = traceSingleRay(project, ray);
    const internal = path.segments.find((s) => s.medium === 'lgp')!;
    expect(internal.incidentPower).toBeCloseTo(
      internal.startPower * Math.exp(-0.02 * internal.length),
      9,
    );
  });
});

describe('PHY-13 energy conservation', () => {
  it('closes the deterministic single-ray budget to 1e-12', () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 25, power: 1 });
    const { result } = traceRays(project, [ray]);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-12);
    expect(result.energy.accounted).toBeCloseTo(1, 12);
  });

  it('closes a full Monte-Carlo simulation to 0.1 % (measured 1e-9)', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 2000, seed: 2026 });
    const { result } = traceRays(project, rays);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-3);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    expect(result.energy.accounted).toBeCloseTo(result.energy.initial, 9);
  });

  it('includes terminated and residual flux in the balance', () => {
    const project = createDefaultProject();
    // Force early termination with a very low bounce budget.
    project.simulation.maxBounces = 2;
    const rays = createEmissionPlan(project, { rayCount: 200, seed: 3 });
    const { result } = traceRays(project, rays);
    expect(result.energy.terminated).toBeGreaterThan(0);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('conserves energy when the reflector absorbs part of the flux', () => {
    const project = createDefaultProject();
    project.reflectors[0].reflectance = 0.5;
    project.reflectors[0].specularRatio = 0.5;
    project.simulation.bulkAbsorption = false;
    const rays = createEmissionPlan(project, { rayCount: 400, seed: 11 });
    const { result } = traceRays(project, rays);
    expect(result.energy.absorbed).toBeGreaterThan(0);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('keeps energy closed when only a fraction of the rays is rendered (bufferStride)', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 600, seed: 21 });
    const full = traceRays(project, rays);
    const strided = traceRays(project, rays, { bufferStride: 7 });
    expect(Math.abs(strided.result.energy.relativeError)).toBeLessThan(1e-9);
    expect(strided.result.energy.absorbed).toBeCloseTo(full.result.energy.absorbed, 12);
    expect(strided.result.energy.coupledPower).toBeCloseTo(full.result.energy.coupledPower, 12);
    expect(strided.result.buffer.count).toBeLessThan(full.result.buffer.count / 5);
  });

  it('keeps every measured ray in the render buffer without a stride', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 120, seed: 4 });
    const { result } = traceRays(project, rays);
    const indices = new Set<number>();
    for (let i = 0; i < result.buffer.count; i++) indices.add(result.buffer.rayIndex[i]);
    expect(indices.size).toBe(120);
  });

  it('keeps energy closed in physical shading mode', () => {
    const project = createDefaultProject();
    project.shading.mode = 'absorbing';
    project.shading.length = 8;
    const rays = createEmissionPlan(project, { rayCount: 500, seed: 5 });
    const { result } = traceRays(project, rays);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });
});

describe('PHY-14 angular distribution normalisation', () => {
  it('Generalized Lambertian reaches exactly half intensity at its half-angle', () => {
    const spec = baseDistribution({
      kind: 'generalized-lambertian',
      halfIntensityAngleDeg: 35,
      cutoffAngleDeg: 90,
    });
    const peak = intensityAt(spec, 0, 0);
    expect(intensityAt(spec, 35, 0) / peak).toBeCloseTo(0.5, 10);
    expect(halfAngleToExponent(35)).toBeGreaterThan(0);
  });

  it('applies the cut-off angle as a hard zero', () => {
    const spec = baseDistribution({
      kind: 'generalized-lambertian',
      halfIntensityAngleDeg: 30,
      cutoffAngleDeg: 45,
    });
    expect(intensityAt(spec, 44, 0)).toBeGreaterThan(0);
    expect(intensityAt(spec, 46, 0)).toBe(0);
  });

  it('normalises every distribution to unit hemispherical flux', () => {
    for (const kind of ['lambertian', 'generalized-lambertian', 'uniform'] as const) {
      const spec = baseDistribution({ kind, halfIntensityAngleDeg: 30, cutoffAngleDeg: 80 });
      const integral = distributionFluxIntegral(spec, 0.5);
      let quad = 0;
      const step = 2;
      for (let phi = -80 + step / 2; phi < 80; phi += step) {
        const cosPhi = Math.cos(phi * DEG);
        for (let theta = -180 + step / 2; theta < 180; theta += step) {
          quad += (intensityAt(spec, theta, phi) / integral) * cosPhi * (step * DEG) ** 2;
        }
      }
      expect(integral).toBeGreaterThan(0);
      expect(quad).toBeCloseTo(1, 2);
    }
  });

  it('keeps the total input flux fixed when the distribution changes', () => {
    const totals = (['lambertian', 'generalized-lambertian', 'uniform'] as const).map((kind) => {
      const project = createDefaultProject();
      project.lightSources[0].distribution = baseDistribution({
        kind,
        halfIntensityAngleDeg: 25,
        cutoffAngleDeg: 70,
      });
      const rays = createEmissionPlan(project, { rayCount: 1000, seed: 42 });
      return rays.reduce((a, r) => a + r.power, 0);
    });
    for (const t of totals) expect(t).toBeCloseTo(5, 12);
  });

  it('samples a generalized Lambertian with the analytical flux fraction inside the half-angle', () => {
    const spec = baseDistribution({ kind: 'generalized-lambertian', halfIntensityAngleDeg: 30 });
    const m = halfAngleToExponent(30);
    const expected = 1 - Math.pow(0.5, 1 + 1 / m);
    const rng = mulberry32(77);
    let inside = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const d = sampleDirection(spec, rng);
      const alpha =
        Math.acos(
          Math.cos(d.phiDeg * DEG) * Math.cos(d.thetaDeg * DEG),
        ) * RAD;
      if (alpha <= 30) inside++;
    }
    expect(inside / n).toBeCloseTo(expected, 2);
  });

  it('reports the flux fraction inside the half-angle in the summary', () => {
    const summary = summarizeDistribution(
      baseDistribution({ kind: 'lambertian', halfIntensityAngleDeg: 45 }),
    );
    expect(summary.fluxWithinHalfAngle).toBeCloseTo(1 - Math.cos(45 * DEG) ** 2, 2);
    expect(summary.cutoffAngleDeg).toBe(90);
  });

  it('parses and validates custom CSV distributions with solid-angle weights', () => {
    const csv = `${CSV_HEADER}\n0,0,1.0\n10,0,0.95\n20,0,0.87\n0,20,0.9\n10,20,0.8\n20,20,0.6\n`;
    const { samples, validation } = parseDistributionCsv(csv);
    expect(validation.valid).toBe(true);
    expect(samples).toHaveLength(6);
    const spec = baseDistribution({ kind: 'custom', custom: samples, cutoffAngleDeg: 90 });
    const integral = distributionFluxIntegral(spec, 0.5);
    expect(integral).toBeGreaterThan(0);
    const grid = summarizeDistribution(spec);
    expect(grid.peakIntensity).toBeCloseTo(1, 6);
    expect(grid.normalizedPeak).toBeGreaterThan(0);
  });

  it('flags duplicates, out-of-range rows and missing cells', () => {
    const bad = validateCustomSamples([
      { thetaDeg: 0, phiDeg: 0, relativeIntensity: 1 },
      { thetaDeg: 0, phiDeg: 0, relativeIntensity: 0.9 },
      { thetaDeg: 190, phiDeg: 0, relativeIntensity: 0.5 },
      { thetaDeg: 20, phiDeg: 95, relativeIntensity: -1 },
    ]);
    expect(bad.duplicateKeys.length).toBe(1);
    expect(bad.outOfRange).toBe(2);
    expect(bad.negativeOrNaN).toBe(1);
    expect(bad.warnings.length).toBeGreaterThan(0);
  });

  it('rejects a CSV with the wrong header', () => {
    expect(() => parseDistributionCsv('angle,intensity\n0,1\n')).toThrow(/header/i);
  });
});

describe('PHY-15 random seed reproducibility', () => {
  it('produces byte-identical results for the same seed', () => {
    const project = createDefaultProject();
    project.lightSources[0].distribution = baseDistribution({
      kind: 'generalized-lambertian',
      halfIntensityAngleDeg: 45,
    });
    const a = traceRays(project, createEmissionPlan(project, { rayCount: 300, seed: 777 }));
    const b = traceRays(project, createEmissionPlan(project, { rayCount: 300, seed: 777 }));
    expect(a.result.energy.accounted).toBe(b.result.energy.accounted);
    expect(a.result.summary.byClassification).toEqual(b.result.summary.byClassification);
    expect(Array.from(a.result.buffer.positions)).toEqual(Array.from(b.result.buffer.positions));
  });

  it('produces different results for a different seed', () => {
    const project = createDefaultProject();
    const a = traceRays(project, createEmissionPlan(project, { rayCount: 300, seed: 1 }));
    const b = traceRays(project, createEmissionPlan(project, { rayCount: 300, seed: 2 }));
    expect(Array.from(a.result.buffer.positions)).not.toEqual(Array.from(b.result.buffer.positions));
  });

  it('traces a ray identically alone or inside a batch (order independence)', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 50, seed: 31 });
    const batch = traceRays(project, rays, { collectPaths: true });
    const alone = traceSingleRay(project, rays[17]);
    const fromBatch = batch.detailRays.get(17)!;
    expect(alone.classification).toBe(fromBatch.classification);
    expect(alone.segments.length).toBe(fromBatch.segments.length);
    expect(alone.finalPower).toBeCloseTo(fromBatch.finalPower, 15);
  });

  it('is deterministic for fan rays too', () => {
    const project = createDefaultProject();
    const fan = createFanRays(project, {
      axis: 'combined',
      ledIndex: 1,
      startDeg: -30,
      endDeg: 30,
      stepDeg: 10,
      phiStartDeg: -20,
      phiEndDeg: 20,
      phiStepDeg: 10,
    });
    const a = traceRays(project, fan);
    const b = traceRays(project, fan);
    expect(Array.from(a.result.buffer.positions)).toEqual(Array.from(b.result.buffer.positions));
    expect(fan.length).toBe(7 * 5);
  });
});
