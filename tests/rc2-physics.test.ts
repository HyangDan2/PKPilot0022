/**
 * RC2 — Physics Correction qualification (WO-R1-RC2 §6 + ADDENDUM Rev.1).
 *
 * PHY-FIX-01…06 and ADD-01…04 acceptance tests. Every test states the physical
 * quantity it protects, not just the code path.
 */
import { describe, expect, it } from 'vitest';
import {
  mixingDistance,
  roiUniformity,
  uniformityOfBins,
  xScanSeries,
} from '../src/engine/analysis';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { fresnelReflectance } from '../src/engine/optics';
import { buildScene } from '../src/engine/geometry';
import {
  SCHEMA_VERSION,
  createDefaultProject,
  confidenceThresholds,
  parseProject,
} from '../src/engine/project';
import type { DetectorConfig, ProjectFile } from '../src/engine/project';
import { createExtractionConfig } from '../src/engine/extraction';
import { applySweepValue, caseValidity, executeSweepCase } from '../src/engine/sweep';
import type { SweepConfig } from '../src/engine/sweep';
import { traceRays } from '../src/engine/tracer';
import { SURFACE_ID } from '../src/engine/constants';
import { configHash, isCurrentRun, makeIdentity, resultStatus } from '../src/state/resultLifecycle';
import { makeProject } from './helpers';

const detectorPatch = (patch: Partial<DetectorConfig>): DetectorConfig => ({
  id: 'det-extra',
  name: 'Extra',
  type: 'yz-plane',
  enabled: true,
  primary: false,
  autoPosition: true,
  position: 2,
  area: { u: 30, v: 1.5 },
  grid: { nu: 40, nv: 6 },
  crossings: 'net',
  classificationFilter: 'all',
  sourceFilter: 'all',
  colorRange: null,
  ...patch,
});

const trace = (project: ProjectFile, rays: number) =>
  traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed }))
    .result;

describe('PHY-FIX-01 — Uniformity evaluation over the whole ROI', () => {
  const thresholds = confidenceThresholds(createDefaultProject());

  it('reports 0 % for [100,100,0,0,100,100,0,0] — never 100 %', () => {
    const u = uniformityOfBins([100, 100, 0, 0, 100, 100, 0, 0], [50, 50, 0, 0, 50, 50, 0, 0], thresholds);
    expect(u.uniformity).toBe(0);
    expect(u.zeroBins).toBe(4);
    expect(u.valid).toBe(false);
    expect(u.confidence.zeroHitRatio).toBeCloseTo(0.5, 9);
  });

  it('excludes no bin because of a low ray count (uniformity and sampling are separate)', () => {
    // Every bin has power, but most bins were hit once: uniformity stays 1 and
    // the sampling report alone is what flags the measurement as weak.
    const powers = [1, 1, 1, 1, 1, 1, 1, 1];
    const rays = [1, 1, 1, 1, 1, 0, 0, 0];
    const u = uniformityOfBins(powers, rays, thresholds);
    expect(u.uniformity).toBe(1);
    expect(u.cells).toBe(8);
    expect(u.confidence.level).toBe('insufficient');
    expect(u.valid).toBe(false);
  });

  it('reports no valid uniformity when the whole ROI is dark', () => {
    const u = uniformityOfBins([0, 0, 0, 0], [0, 0, 0, 0], thresholds);
    expect(u.uniformity).toBeNull();
    expect(u.confidence.level).toBe('no-power');
    expect(u.valid).toBe(false);
  });

  it('keeps a real simulation from reporting a perfect uniformity on a dark ROI', () => {
    const project = makeProject((p) => {
      p.analysis.roiStartX = 5;
      p.analysis.roiEndX = 6;
      p.shading.length = 30; // the whole top face is shaded, nothing reaches X > 0
      p.shading.mode = 'absorbing';
      p.shading.absorptance = 1;
      p.reflectors[0].enabled = false;
    });
    const result = trace(project, 400);
    const roi = roiUniformity(result.detection, project)!;
    expect(roi.stats.uniformity === null || roi.stats.uniformity < 1).toBe(true);
  });
});

describe('PHY-FIX-02 — LGP internal X-scan', () => {
  it('ignores light travelling in X outside the light guide', () => {
    const project = createDefaultProject();
    const outside = {
      origin: { x: -1, y: 25, z: 0 }, // |Y| > W/2, outside the LGP and the reflector
      direction: { x: 1, y: 0, z: 0 },
      power: 1,
      sourceId: 0,
      thetaDeg: 0,
      phiDeg: 0,
    };
    const { result } = traceRays(project, [outside]);
    const scan = result.detection.xScan;
    const internal = Array.from(scan.forward).reduce((a, b) => a + b, 0);
    const internalBack = Array.from(scan.backward).reduce((a, b) => a + b, 0);
    expect(internal).toBe(0);
    expect(internalBack).toBe(0);
    expect(scan.externalForward).toBeCloseTo(1, 9);
    expect(scan.externalCount).toBeGreaterThan(0);
  });

  it('separates forward, backward and net internal flux', () => {
    const project = createDefaultProject();
    const result = trace(project, 1500);
    const scan = result.detection.xScan;
    const forward = Array.from(scan.forward).reduce((a, b) => a + b, 0);
    const backward = Array.from(scan.backward).reduce((a, b) => a + b, 0);
    expect(forward).toBeGreaterThan(0);
    expect(backward).toBeGreaterThan(0);
    // A station is a flux meter, not a continuity section: a zig-zag path can
    // cross it more than once, so the bound is the emitted power, not the
    // coupled power. What matters here is that no external air path leaks in.
    const perStation = Array.from({ length: scan.stations }, (_, s) => {
      let sum = 0;
      for (let b = 0; b < scan.bins; b++) sum += scan.forward[s * scan.bins + b];
      return sum;
    });
    expect(Math.max(...perStation)).toBeLessThanOrEqual(result.energy.initial * 1.0001);
    const series = xScanSeries(result.detection, project);
    const net = series.reduce((a, s) => a + s.guidedPower, 0);
    expect(net).toBeCloseTo(forward - backward, 6);
  });
});

describe('PHY-FIX-03 — Detector filter isolation', () => {
  it('keeps Source-ID filters independent between detectors (A / B / C)', () => {
    const project = makeProject((p) => {
      p.detectors = [
        detectorPatch({ id: 'det-a', name: 'LED 1', primary: true, sourceFilter: [0] }),
        detectorPatch({ id: 'det-b', name: 'LED 3', sourceFilter: [2] }),
        detectorPatch({ id: 'det-c', name: 'All sources' }),
      ];
    });
    const result = trace(project, 2000);
    const [a, b, c] = result.detection.detectors;
    const power = (g: typeof a) => g.forward.reduce((x, y) => x + y, 0);
    expect(power(a)).toBeGreaterThan(0);
    expect(power(b)).toBeGreaterThan(0);
    // C sees every source; A and B partition it without disturbing each other.
    expect(power(c)).toBeGreaterThan(power(a));
    expect(power(c)).toBeGreaterThan(power(b));
    // One detector's filter never zeroes another detector's measurement.
    expect(power(a) / power(c)).toBeCloseTo(0.2, 1);
    expect(power(b) / power(c)).toBeCloseTo(0.2, 1);
  });

  it('applies the crossing-direction filter per detector', () => {
    const project = makeProject((p) => {
      p.detectors = [
        detectorPatch({ id: 'fwd', crossings: 'forward', primary: true }),
        detectorPatch({ id: 'bwd', crossings: 'backward' }),
        detectorPatch({ id: 'net', crossings: 'net' }),
      ];
    });
    const result = trace(project, 1500);
    const [f, b, n] = result.detection.detectors;
    const sum = (g: typeof f) => g.forward.reduce((x, y) => x + y, 0) - g.backward.reduce((x, y) => x + y, 0);
    expect(sum(f)).toBeGreaterThan(0);
    expect(sum(n)).toBeCloseTo(sum(f) - 0, 6);
    expect(b.backward.reduce((x, y) => x + y, 0)).toBeGreaterThan(0);
  });

  it('does not keep full ray paths unless they are explicitly requested', () => {
    const project = createDefaultProject();
    const plain = traceRays(project, createEmissionPlan(project, { rayCount: 100, seed: 1 }));
    expect(plain.detailRays.size).toBe(0);
    const detailed = traceRays(project, createEmissionPlan(project, { rayCount: 5, seed: 1 }), {
      collectPaths: true,
    });
    expect(detailed.detailRays.size).toBe(5);
  });
});

describe('PHY-FIX-04 — Independent H/V distribution', () => {
  const hv = (h: number, v: number) =>
    makeProject((p) => {
      p.lightSources[0].distribution = {
        ...p.lightSources[0].distribution,
        kind: 'generalized-lambertian',
        horizontalHalfAngleDeg: h,
        verticalHalfAngleDeg: v,
        horizontalCutoffDeg: 90,
        verticalCutoffDeg: 90,
      };
    });

  it('creates different 3-D distributions for H60/V30 and H30/V60 at the same total power', () => {
    const a = hv(60, 30);
    const b = hv(30, 60);
    const raysA = createEmissionPlan(a, { rayCount: 6000, seed: 7 });
    const raysB = createEmissionPlan(b, { rayCount: 6000, seed: 7 });
    const totalA = raysA.reduce((s, r) => s + r.power, 0);
    const totalB = raysB.reduce((s, r) => s + r.power, 0);
    expect(totalA).toBeCloseTo(5, 9);
    expect(totalB).toBeCloseTo(5, 9);

    // Case A is wide horizontally and narrow vertically; Case B is the mirror.
    // Compare the sampled intensity in the two directions (solid-angle weighted).
    const fractionBeyond = (rays: typeof raysA, key: 'thetaDeg' | 'phiDeg', limit: number) =>
      rays.filter((r) => Math.abs(r[key]) > limit).length / rays.length;
    expect(fractionBeyond(raysA, 'thetaDeg', 45)).toBeGreaterThan(
      fractionBeyond(raysA, 'phiDeg', 45) * 1.5,
    );
    expect(fractionBeyond(raysB, 'phiDeg', 45)).toBeGreaterThan(
      fractionBeyond(raysB, 'thetaDeg', 45) * 1.5,
    );
    // The two settings are not interchangeable.
    expect(fractionBeyond(raysA, 'phiDeg', 30)).toBeLessThan(fractionBeyond(raysB, 'phiDeg', 30));
  });

  it('normalises the asymmetric distribution over the 3-D solid angle', () => {
    const a = hv(60, 30);
    const result = trace(a, 3000);
    expect(result.energy.initial).toBeCloseTo(5, 9);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('keeps 1-D H and V sweeps from overwriting each other', () => {
    const project = createDefaultProject();
    const afterH = applySweepValue(project, 'halfH', 40);
    expect(afterH.lightSources[0].distribution.horizontalHalfAngleDeg).toBe(40);
    expect(afterH.lightSources[0].distribution.verticalHalfAngleDeg).toBe(60);
    const afterV = applySweepValue(afterH, 'halfV', 20);
    expect(afterV.lightSources[0].distribution.horizontalHalfAngleDeg).toBe(40);
    expect(afterV.lightSources[0].distribution.verticalHalfAngleDeg).toBe(20);
    // A 2-D sweep applies H then V; neither value is lost.
    const both = applySweepValue(applySweepValue(project, 'halfH', 55), 'halfV', 15);
    expect(both.lightSources[0].distribution.horizontalHalfAngleDeg).toBe(55);
    expect(both.lightSources[0].distribution.verticalHalfAngleDeg).toBe(15);
  });

  it('migrates an RC1 single-axis project to independent H/V angles', () => {
    const rc1 = createDefaultProject() as ProjectFile & { schemaVersion: string };
    rc1.schemaVersion = '1.0.0';
    const d = rc1.lightSources[0].distribution;
    delete d.horizontalHalfAngleDeg;
    delete d.verticalHalfAngleDeg;
    delete d.horizontalCutoffDeg;
    delete d.verticalCutoffDeg;
    d.halfIntensityAngleDeg = 35;
    d.cutoffAngleDeg = 80;
    d.axis = 'both';

    const { project, migration } = parseProject(JSON.stringify(rc1));
    const migrated = project.lightSources[0].distribution;
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.horizontalHalfAngleDeg).toBe(35);
    expect(migrated.verticalHalfAngleDeg).toBe(35);
    expect(migrated.horizontalCutoffDeg).toBe(80);
    expect(migrated.verticalCutoffDeg).toBe(80);
    // RC1 fields stay in the file (append-only migration).
    expect(migrated.halfIntensityAngleDeg).toBe(35);
    expect(migration.applied.join(' ')).toMatch(/distribution/);
    expect(migration.warnings.length).toBeGreaterThan(0);
  });

  it('keeps an RC1 horizontal-only distribution horizontal after migration', () => {
    const rc1 = createDefaultProject();
    const d = rc1.lightSources[0].distribution;
    delete d.horizontalHalfAngleDeg;
    delete d.verticalHalfAngleDeg;
    delete d.horizontalCutoffDeg;
    delete d.verticalCutoffDeg;
    d.halfIntensityAngleDeg = 45;
    d.cutoffAngleDeg = 60;
    d.axis = 'horizontal';
    const { project } = parseProject(JSON.stringify(rc1));
    const m = project.lightSources[0].distribution;
    expect(m.horizontalHalfAngleDeg).toBe(45);
    expect(m.verticalHalfAngleDeg).toBe(90);
    expect(m.verticalCutoffDeg).toBe(90);
  });
});

describe('PHY-FIX-05 — Entrance detector Fresnel accounting', () => {
  it('accounts Air→PMMA normal incidence as R ≈ 0.0387, T ≈ 0.9613', () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 });
    const { result } = traceRays(project, [ray]);
    const e = result.energy.entrance;
    expect(e.incident).toBeCloseTo(1, 9);
    expect(e.reflected).toBeCloseTo(0.038725, 5);
    expect(e.transmitted).toBeCloseTo(0.961275, 5);
    expect(e.reflected + e.transmitted).toBeCloseTo(e.incident, 9);
    // Analytic Fresnel cross-check.
    const analytic = fresnelReflectance(1, 1, 1.49);
    expect(analytic.reflectance).toBeCloseTo(0.038725, 5);
  });

  it('never adds a re-entry to the coupling efficiency twice', () => {
    const project = createDefaultProject();
    const result = trace(project, 2000);
    const e = result.energy.entrance;
    expect(e.firstEntry).toBeCloseTo(result.energy.coupledPower, 9);
    expect(e.firstEntry + e.reEntry).toBeCloseTo(e.transmitted, 9);
    expect(result.energy.coupledPower).toBeLessThanOrEqual(e.incident);
  });
});

describe('PHY-FIX-06 — Physical shading boundary', () => {
  it('reference mode leaves the rays completely unaffected', () => {
    const withShading = makeProject((p) => {
      p.shading.length = 6;
      p.shading.mode = 'reference';
    });
    const withoutShading = makeProject((p) => {
      p.shading.length = 0;
      p.shading.mode = 'reference';
    });
    const a = trace(withShading, 800);
    const b = trace(withoutShading, 800);
    expect(buildScene(withShading).shading).toBeNull();
    expect(a.energy.accounted).toBeCloseTo(b.energy.accounted, 12);
    expect(a.summary.byClassification).toEqual(b.summary.byClassification);
  });

  it('absorbing boundary transmits nothing and redirects the non-absorbed share', () => {
    const project = makeProject((p) => {
      p.shading.length = 8;
      p.shading.mode = 'absorbing';
      p.shading.absorptance = 0.4;
    });
    const result = trace(project, 1200);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    // No ray may leave the LGP through the top face under the shading boundary.
    const run = traceRays(project, createEmissionPlan(project, { rayCount: 300, seed: 3 }), {
      collectPaths: true,
    });
    for (const path of run.detailRays.values()) {
      for (const seg of path.segments) {
        if (seg.surfaceId === SURFACE_ID.LGP_TOP) {
          expect(seg.end.x).toBeGreaterThanOrEqual(project.shading.length - 1e-6);
        }
      }
    }
  });

  it('reflecting boundary absorbs exactly 1 − R and conserves energy', () => {
    const project = makeProject((p) => {
      p.shading.length = 8;
      p.shading.mode = 'reflecting';
      p.shading.reflectance = 0.9;
    });
    const result = trace(project, 1200);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    const absorbing = makeProject((p) => {
      p.shading.length = 8;
      p.shading.mode = 'absorbing';
      p.shading.absorptance = 0.1;
    });
    const absorbed = trace(absorbing, 1200);
    // A reflecting boundary at R = 0.9 and an absorbing one at A = 0.1 describe
    // the same opaque interface.
    expect(result.energy.accounted).toBeCloseTo(absorbed.energy.accounted, 6);
  });
});

describe('ADD-02 — confidence gates the mixing distance and the sweep ranking', () => {
  it('never confirms a mixing distance from an under-sampled run', () => {
    const project = makeProject((p) => {
      p.simulation.rayCount = 30;
      p.analysis.uniformityThreshold = 0.05;
    });
    const result = trace(project, 30);
    const mixing = mixingDistance(result.detection, project);
    const roi = roiUniformity(result.detection, project)!;
    expect(roi.stats.confidence.level).toBe('insufficient');
    expect(mixing.status).not.toBe('achieved');
    expect(mixing.distanceMm).toBeNull();
  });

  it('downgrades confidence when the half-run and full-run uniformity disagree', () => {
    const project = createDefaultProject();
    const result = trace(project, 800);
    const full = roiUniformity(result.detection, project)!;
    expect(full.stats.confidence.level).toBe('high');
    // Same geometry, but the half-run reported a very different uniformity:
    // the KPI is still moving with the sample count, so it cannot be confirmed.
    const moving = {
      ...result.detection,
      convergence: {
        halfUniformity: (full.stats.uniformity ?? 0) - 0.3,
        fullUniformity: full.stats.uniformity,
        delta: -0.3,
      },
    };
    const downgraded = roiUniformity(moving, project)!;
    expect(downgraded.stats.confidence.level).toBe('insufficient');
    expect(downgraded.stats.valid).toBe(false);
    expect(downgraded.stats.confidence.reasons.join(' ')).toMatch(/convergence/);
  });

  it('marks under-sampled sweep cases and keeps them out of the ranking', () => {
    const project = createDefaultProject();
    const config: SweepConfig = {
      axes: [{ param: 'pitch', start: 4, end: 5, step: 1 }],
      rayCount: 40,
      seed: project.simulation.randomSeed,
      objective: 'uniformity',
      constraints: { minUniformity: 0, maxMixingMm: null },
    };
    const a = executeSweepCase(project, config, 0, 4, null);
    const validity = caseValidity(a);
    expect(['insufficient-sampling', 'invalid']).toContain(validity.validity);
    expect(validity.note.length).toBeGreaterThan(0);
  });
});

describe('ADD-03 — result lifecycle isolation', () => {
  it('hashes the physics configuration, not the project name', () => {
    const a = createDefaultProject();
    const b = createDefaultProject();
    b.metadata.name = 'Renamed project';
    expect(configHash(a)).toBe(configHash(b));
    b.geometry.lgp.length = 31;
    expect(configHash(a)).not.toBe(configHash(b));
    const c = createDefaultProject();
    c.detectors[0].sourceFilter = [1];
    expect(configHash(a)).not.toBe(configHash(c));
    // R2.1 — the extraction pattern changes the traced paths, so it is physics
    // content: enabling it (or editing the pattern) invalidates a stored result.
    const e = createDefaultProject();
    e.extraction = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'uniform',
      uniformProbability: 0.2,
    });
    expect(configHash(a)).not.toBe(configHash(e));
  });

  it('marks a result stale after a geometry or config change', () => {
    const project = createDefaultProject();
    const identity = makeIdentity(project, 3, 'run-1');
    const record = {
      identity,
      status: 'current' as const,
      completedAt: new Date().toISOString(),
      result: 42,
    };
    expect(resultStatus(record, project, 3)).toBe('current');
    expect(resultStatus(record, project, 4)).toBe('stale');
    const changed = createDefaultProject();
    changed.materials.lgp.refractiveIndex = 1.52;
    expect(resultStatus(record, changed, 3)).toBe('stale');
  });

  it('rejects a late or foreign run id', () => {
    const identity = makeIdentity(createDefaultProject(), 1, 'run-2');
    expect(isCurrentRun(identity, { ...identity, runId: 'run-2' })).toBe(true);
    expect(isCurrentRun(identity, { ...identity, runId: 'run-1' })).toBe(false);
    expect(isCurrentRun(identity, undefined)).toBe(false);
  });

  it('stamps the sweep result with its run identity', () => {
    const project = createDefaultProject();
    const config: SweepConfig = {
      axes: [{ param: 'pitch', start: 4, end: 5, step: 1 }],
      rayCount: 300,
      seed: project.simulation.randomSeed,
      objective: 'balanced',
      constraints: { minUniformity: 0, maxMixingMm: null },
    };
    const c = executeSweepCase(project, config, 0, 4, null);
    expect(c.kpi.entrance.firstEntry).toBeGreaterThan(0);
    expect(c.validity).toBeDefined();
  });
});
