/**
 * R2.1 CP5 — Monte Carlo energy conservation & estimator weight ledger.
 *
 * The CP1~CP4 report left one open defect: Effective Serration + Fast Monte
 * Carlo at 5 W input reported a −1.1e−5 relative energy-balance residual
 * (2,000 rays). CP5 established that the physics conserves energy exactly and
 * that the residual is the Russian Roulette weight re-normalisation of the
 * Fast estimator: a surviving branch is divided by its survival probability
 * while a killed branch simply stops carrying power, so a single run's raw
 * ledger differs from the emitted power by the weight it gained or lost.
 *
 * These tests pin the diagnosis and the fix:
 *
 *   EST-01  the residual reproduces on the demo and equals the RR weight gain
 *   EST-02  switching RR off removes the residual entirely (same scene, same seed)
 *   EST-03  the booked identity initial + gained − killed − accounted ≈ 0 holds
 *   EST-04  a deterministic (branch-splitting) run needs no estimator ledger
 *   EST-05  RR never lifts a branch above weightFloor × ray power
 *   EST-06  RR keeps the estimator unbiased: the seed-mean ledger returns to the
 *           emitted power while individual runs scatter around it
 *   EST-07  the chunked Worker merge reconstructs the same ledger (additivity)
 *   EST-08  the sweep validity gate no longer discards a well-conserving case
 */
import { describe, expect, it } from 'vitest';
import { computeKpi, computeOutputKpi } from '../src/engine/analysis';
import { createEmissionPlan } from '../src/engine/emission';
import { createExtractionConfig } from '../src/engine/extraction';
import { applyBluPreset, createDemoProject, ensureOutputDetector } from '../src/engine/presets';
import type { ProjectFile } from '../src/engine/project';
import { caseValidity, type SweepCaseResult } from '../src/engine/sweep';
import { traceRays, type TraceOptions } from '../src/engine/tracer';

const demo = (rayCount = 2000, seed = 20261202): ProjectFile => {
  const project = createDemoProject();
  applyBluPreset(project, 'entrance-shielded-blu');
  ensureOutputDetector(project);
  project.simulation.solverMode = 'fast';
  project.simulation.rayCount = rayCount;
  project.simulation.randomSeed = seed;
  project.geometry.lgp = { length: 30, width: 30, thickness: 1.5 };
  project.shading.length = 2;
  project.analysis.roiStartX = 2;
  project.analysis.roiEndX = 30;
  project.extraction = createExtractionConfig({ enabled: false, mode: 'none', patternType: 'none' });
  return project;
};

const run = (project: ProjectFile, options: TraceOptions = {}) =>
  traceRays(
    project,
    createEmissionPlan(project, {
      rayCount: project.simulation.rayCount,
      seed: project.simulation.randomSeed,
    }),
    { seed: project.simulation.randomSeed, solver: 'fast', ...options },
  ).result;

/** The demo scene with the serrated entrance that exposed the defect. */
const serrated = (rayCount = 2000): ProjectFile => {
  const project = demo(rayCount);
  project.serration.enabled = true;
  return project;
};

describe('EST-01/02 — root cause of the −1.1e−5 Fast MC residual', () => {
  it('EST-01: the demo residual is exactly the Russian Roulette weight gain', () => {
    const result = run(serrated());
    const e = result.energy;
    // The defect left by CP1~CP4: a non-zero raw ledger difference.
    expect(Math.abs(e.relativeError)).toBeGreaterThan(1e-7);
    // It is an energy *surplus* created by re-weighted (surviving) branches.
    expect(e.estimator).toBeDefined();
    expect(e.estimator!.rrSurvived).toBeGreaterThan(0);
    expect(e.estimator!.killedPower).toBe(0);
    expect(e.estimator!.gainedPower).toBeGreaterThan(0);
    // balanceError = killed − gained, up to the float rounding of the sum.
    expect(e.balanceError + e.estimator!.gainedPower - e.estimator!.killedPower).toBeCloseTo(0, 12);
  });

  it('EST-02: with RR disabled the same scene conserves to 1e-12 relative', () => {
    const withRr = run(serrated());
    const withoutRr = run(serrated(), { rrStartBounce: 1e9 });
    expect(withRr.energy.estimator!.rrSurvived).toBeGreaterThan(0);
    expect(withoutRr.energy.estimator).toBeUndefined();
    expect(Math.abs(withoutRr.energy.relativeError)).toBeLessThan(1e-12);
    // Identical optics: the residual was never a geometry or serration effect.
    expect(withoutRr.energy.initial).toBeCloseTo(withRr.energy.initial, 12);
    expect(withoutRr.summary.segments).toBeGreaterThan(0);
    // Bounce/segment statistics stay in the same family (no ray was dropped).
    expect(withoutRr.summary.rays).toBe(withRr.summary.rays);
  });
});

describe('EST-03/04 — the booked conservation identity', () => {
  it('EST-03: initial + gained − killed − accounted ≈ 0 for every Fast scene', () => {
    const scenes: Array<[string, ProjectFile]> = [
      ['serration only', serrated()],
      ['serration + linear extraction', (() => {
        const p = serrated();
        p.extraction = createExtractionConfig({
          enabled: true,
          mode: 'effective',
          patternType: 'linear',
          startProbability: 0.05,
          endProbability: 0.35,
          autoStart: true,
          startX: 2,
          endX: 30,
        });
        return p;
      })()],
      ['guard + extraction + serration', (() => {
        const p = serrated();
        p.extraction = createExtractionConfig({
          enabled: true,
          mode: 'effective',
          patternType: 'nonlinear',
          startProbability: 0.05,
          endProbability: 0.35,
          gamma: 2,
          autoStart: true,
          startX: 2,
          endX: 30,
        });
        p.serration.enabled = true;
        return p;
      })()],
    ];
    for (const [name, project] of scenes) {
      const e = run(project).energy;
      expect(Math.abs(e.conservationRelError), name).toBeLessThan(1e-12);
      expect(e.conservationError, name).toBeCloseTo(0, 12);
    }
  });

  it('EST-04: the deterministic solver needs no estimator ledger and conserves exactly', () => {
    const project = serrated();
    project.simulation.solverMode = 'deterministic';
    const result = run(project, { solver: 'deterministic' });
    expect(result.energy.estimator).toBeUndefined();
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-12);
    expect(Math.abs(result.energy.conservationRelError)).toBeLessThan(1e-12);
  });
});

describe('EST-05/06 — Russian Roulette stays a bounded, unbiased estimator', () => {
  it('EST-05: a survival never lifts a branch above weightFloor × ray power', () => {
    const project = serrated();
    // A low floor forces many survivals; the bound must still hold.
    const result = run(project, { rrWeightFloor: 0.2, rrStartBounce: 4 });
    const e = result.energy;
    expect(e.estimator).toBeDefined();
    expect(e.estimator!.rrSurvived).toBeGreaterThan(0);
    const rayPower = e.initial / result.summary.rays;
    const floor = 0.2 * rayPower;
    // gained ≤ survivals × floor (each survival adds at most floor − w).
    expect(e.estimator!.gainedPower).toBeLessThanOrEqual(e.estimator!.rrSurvived * floor + 1e-15);
    // And the per-run weight never exceeds the ray's own emitted power.
    expect(e.estimator!.netAdjustment).toBeLessThan(e.initial);
  });

  it('EST-06: the seed-mean ledger returns to the emitted power', () => {
    const seeds = [11, 77, 202, 404, 909, 1234, 20261202, 20261203];
    const ratios: number[] = [];
    for (const seed of seeds) {
      const project = serrated(1200);
      project.simulation.randomSeed = seed;
      const e = run(project).energy;
      expect(Math.abs(e.conservationRelError)).toBeLessThan(1e-12);
      ratios.push(e.balanceError / e.initial);
    }
    const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    const variance = ratios.reduce((a, b) => a + (b - mean) ** 2, 0) / ratios.length;
    const sd = Math.sqrt(variance);
    // Individual runs scatter (the estimator's variance), the mean is unbiased.
    expect(sd).toBeGreaterThan(0);
    expect(Math.abs(mean)).toBeLessThan(Math.max(4 * sd, 2e-6));
  });
});

describe('EST-07/08 — consumers of the ledger', () => {
  it('EST-07: chunked runs merge additively (worker path)', () => {
    const project = serrated(2000);
    const rays = createEmissionPlan(project, { rayCount: 2000, seed: project.simulation.randomSeed });
    const whole = traceRays(project, rays, { seed: project.simulation.randomSeed, solver: 'fast' }).result;
    const halves = [0, 1000].map((offset) =>
      traceRays(project, rays.slice(offset, offset + 1000), {
        seed: project.simulation.randomSeed,
        solver: 'fast',
        rayIndexOffset: offset,
      }).result,
    );
    const gained = halves.reduce((a, h) => a + (h.energy.estimator?.gainedPower ?? 0), 0);
    const killed = halves.reduce((a, h) => a + (h.energy.estimator?.killedPower ?? 0), 0);
    const survived = halves.reduce((a, h) => a + (h.energy.estimator?.rrSurvived ?? 0), 0);
    const accounted = halves.reduce((a, h) => a + h.energy.accounted, 0);
    const initial = halves.reduce((a, h) => a + h.energy.initial, 0);
    expect(initial).toBeCloseTo(whole.energy.initial, 12);
    expect(accounted).toBeCloseTo(whole.energy.accounted, 9);
    expect(gained).toBeCloseTo(whole.energy.estimator?.gainedPower ?? 0, 9);
    expect(killed).toBeCloseTo(whole.energy.estimator?.killedPower ?? 0, 12);
    expect(survived).toBe(whole.energy.estimator?.rrSurvived ?? 0);
    expect(Math.abs(initial + gained - killed - accounted)).toBeLessThan(1e-9);
  });

  it('EST-08: a legitimately conserving Fast case is not invalidated', () => {
    const project = serrated();
    const result = run(project);
    const kpi = computeKpi(result, project);
    const output = computeOutputKpi(result, project);
    expect(Math.abs(kpi.energyBalanceRelError)).toBeGreaterThan(1e-7); // raw ledger
    expect(Math.abs(kpi.energyConservationRelError)).toBeLessThan(1e-12); // physics
    expect(kpi.estimatorAdjustmentPower).toBeCloseTo(result.energy.estimator!.netAdjustment, 12);
    expect(Math.abs(output.energyConservationRelError)).toBeLessThan(1e-12);

    const fake = {
      kpi,
      output,
    } as unknown as SweepCaseResult;
    const validity = caseValidity(fake);
    expect(validity.note).not.toContain('balance');
    // Only the sampling gate may reject it, never a fake energy-balance error.
    expect(validity.note === '' || validity.validity === 'insufficient-sampling').toBe(true);
  });
});
