import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../src/engine/project';
import {
  SWEEP_PARAMS,
  axisValues,
  caseCount,
  createBeamCaseRays,
  defaultSweepConfig,
  executeSweepCase,
  runSweep,
  sweepCsv,
  sweepParam,
} from '../src/engine/sweep';
import type { SweepConfig } from '../src/engine/sweep';

const config = (patch: Partial<SweepConfig> = {}): SweepConfig => ({
  axes: [{ param: 'pitch', start: 3, end: 6, step: 1 }],
  rayCount: 400,
  seed: 20261202,
  objective: 'balanced',
  constraints: { minUniformity: 0, maxMixingMm: null },
  ...patch,
});

describe('WO-06 parameter sweep', () => {
  it('generates inclusive axis values for every parameter definition', () => {
    expect(axisValues({ param: 'pitch', start: 4, end: 6, step: 0.5 })).toEqual([4, 4.5, 5, 5.5, 6]);
    expect(axisValues({ param: 'pitch', start: 6, end: 4, step: 1 })).toEqual([4, 5, 6]);
    for (const def of SWEEP_PARAMS) {
      const values = axisValues({ param: def.id, start: def.start, end: def.end, step: def.step });
      expect(values.length).toBeGreaterThan(1);
      expect(values[0]).toBeCloseTo(Math.min(def.start, def.end), 6);
    }
  });

  it('counts 1D and 2D cases', () => {
    expect(caseCount(config())).toBe(4);
    expect(
      caseCount(
        config({
          axes: [
            { param: 'pitch', start: 3, end: 5, step: 1 },
            { param: 'shadingLength', start: 0, end: 4, step: 2 },
          ],
        }),
      ),
    ).toBe(9);
  });

  it('keeps the input flux identical in every case', () => {
    const project = createDefaultProject();
    const result = runSweep(project, config(), {});
    expect(result.cases).toHaveLength(4);
    const initial = result.cases.map((c) => c.kpi.initialPower);
    for (const value of initial) expect(value).toBeCloseTo(5, 9);
    expect(result.totalRays).toBe(1600);
    expect(result.throughput).toBeGreaterThan(0);
  });

  it('ranks 1D cases and identifies a best feasible case', () => {
    const result = runSweep(createDefaultProject(), config({ objective: 'coupling' }), {});
    const ranks = result.cases.map((c) => c.rank).sort((a, b) => a - b);
    expect(ranks).toEqual([1, 2, 3, 4]);
    expect(result.bestIndex).not.toBeNull();
    const best = result.cases.find((c) => c.index === result.bestIndex)!;
    expect(best.feasible).toBe(true);
    expect(best.kpi.couplingEfficiency).toBeGreaterThan(0);
    expect(best.profile.length).toBeGreaterThan(4);
  });

  it('runs a 2D sweep with row-major case order', () => {
    const result = runSweep(
      createDefaultProject(),
      config({
        axes: [
          { param: 'pitch', start: 3, end: 5, step: 1 },
          { param: 'shadingLength', start: 1, end: 3, step: 1 },
        ],
        rayCount: 300,
      }),
      {},
    );
    expect(result.cases).toHaveLength(9);
    expect(result.cases[0].a).toBe(3);
    expect(result.cases[0].b).toBe(1);
    expect(result.cases[1].a).toBe(4);
    expect(result.cases[1].b).toBe(1);
    expect(result.cases[3].a).toBe(3);
    expect(result.cases[3].b).toBe(2);
    expect(result.cases[8].a).toBe(5);
    expect(result.cases[8].b).toBe(3);
  });

  it('marks every case infeasible when the constraint cannot be met', () => {
    const result = runSweep(
      createDefaultProject(),
      config({ constraints: { minUniformity: 1, maxMixingMm: null } }),
      {},
    );
    expect(result.cases.every((c) => !c.feasible)).toBe(true);
    expect(result.bestIndex).toBeNull();
    expect(result.cases.every((c) => c.score === 0 || !c.feasible)).toBe(true);
  });

  it('is reproducible for the same seed', () => {
    const project = createDefaultProject();
    const a = runSweep(project, config({ rayCount: 300 }), {});
    const b = runSweep(project, config({ rayCount: 300 }), {});
    for (let i = 0; i < a.cases.length; i++) {
      expect(a.cases[i].kpi.coupledPower).toBeCloseTo(b.cases[i].kpi.coupledPower, 12);
      expect(a.cases[i].kpi.guidedPower).toBeCloseTo(b.cases[i].kpi.guidedPower, 12);
    }
  });

  it('cancels between cases and keeps the completed cases', () => {
    let done = 0;
    const result = runSweep(createDefaultProject(), config({ rayCount: 200 }), {
      shouldCancel: () => done >= 2,
      onCase: () => {
        done++;
      },
    });
    expect(result.cancelled).toBe(true);
    expect(result.cases.length).toBe(2);
  });

  it('sweeps the individual beam angle with a normalised fan', () => {
    const project = createDefaultProject();
    const rays = createBeamCaseRays(project, 'theta', 20, 400, 1234);
    expect(rays).toHaveLength(400);
    const totalPower = rays.reduce((a, r) => a + r.power, 0);
    expect(totalPower).toBeCloseTo(5, 9);
    const angles = new Set(rays.map((r) => Math.round(r.thetaDeg)));
    expect([...angles]).toEqual([20]);

    const result = runSweep(
      project,
      config({ axes: [{ param: 'theta', start: 0, end: 30, step: 15 }], rayCount: 300 }),
      {},
    );
    for (const c of result.cases) expect(c.kpi.initialPower).toBeCloseTo(5, 9);
    expect(new Set(result.cases.map((c) => c.kpi.guidedPower)).size).toBeGreaterThan(1);
  });

  it('sweeps the distribution half-angle and keeps flux fixed', () => {
    const project = createDefaultProject();
    const result = runSweep(
      project,
      config({ axes: [{ param: 'halfH', start: 40, end: 70, step: 30 }], rayCount: 300 }),
      {},
    );
    expect(result.cases).toHaveLength(2);
    for (const c of result.cases) expect(c.kpi.initialPower).toBeCloseTo(5, 9);
  });

  it('exports a CSV with the KPI comparison columns', () => {
    const result = runSweep(createDefaultProject(), config({ rayCount: 200 }), {});
    const csv = sweepCsv(result);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('coupling_efficiency');
    expect(lines[0]).toContain('uniformity_min_max');
    expect(lines[0]).toContain('mixing_distance_mm');
    expect(lines[0]).toContain('var_a_pitch');
    expect(lines[1]).toContain('0.000000');
    expect(lines[1]).toContain('var_a_unit'.length > 0 ? 'mm' : '');
  });

  it('runs a single case directly through the API', () => {
    const project = createDefaultProject();
    const c = executeSweepCase(project, config({ rayCount: 200 }), 0, 5, null);
    expect(c.kpi.rayCount).toBe(200);
    expect(c.label).toContain('LED Pitch 5mm');
    expect(c.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('offers a default sweep config based on the project', () => {
    const project = createDefaultProject();
    project.simulation.rayCount = 1000;
    const cfg = defaultSweepConfig(project);
    expect(cfg.axes[0].param).toBe(sweepParam('pitch').id);
    expect(cfg.rayCount).toBe(1000);
    expect(cfg.seed).toBe(project.simulation.randomSeed);
  });
});
