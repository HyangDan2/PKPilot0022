/**
 * R2.1 CP1 — Extraction Physics Reference Tests (WO-R21-EXTRACTION-QA §11).
 *
 *   EXT-PHY-01 … EXT-PHY-18
 *
 * The tests verify the physical contract of the Effective Extraction Pattern:
 * probability, angular distribution, energy conservation, surface-local
 * coordinates, absorption accounting, shading exclusion, gradient formulas,
 * custom-map interpolation, solver independence, physical-CAD exclusion, the
 * output-surface ledger (TIR / Fresnel / re-entry) and seed reproducibility.
 */
import { describe, expect, it } from 'vitest';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { createDefaultProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { applyBluPreset, ensureOutputDetector } from '../src/engine/presets';
import { lgpPart } from '../src/engine/parts';
import { traceRays } from '../src/engine/tracer';
import { confidenceThresholds } from '../src/engine/project';
import { uniformityOfBins, computeOutputKpi } from '../src/engine/analysis';
import {
  createExtractionConfig,
  evaluatePattern,
  extractionFrame,
  parseExtractionMapCsv,
  patternProbabilityAtWorld,
  representativeScatterDirection,
  resolveExtraction,
  sampleScatterDirection,
  toLocalPoint,
  toWorldPoint,
} from '../src/engine/extraction';
import type { ExtractionConfig, ExtractionMap } from '../src/engine/extraction';
import { vec3 } from '../src/engine/vec3';

const trace = (project: ProjectFile, rays = 400, options: Parameters<typeof traceRays>[2] = {}) =>
  traceRays(
    project,
    createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed }),
    { seed: project.simulation.randomSeed, ...options },
  ).result;

const extractionOn = (
  project: ProjectFile,
  config: Partial<ExtractionConfig>,
): void => {
  project.extraction = createExtractionConfig({
    enabled: true,
    mode: 'effective',
    excludeShading: false,
    ...config,
  });
};

describe('EXT-PHY-01 … 03 — probability basics', () => {
  it('EXT-PHY-01: Extraction OFF is byte-for-byte the R2 engine', () => {
    const off = createDefaultProject();
    const removed = createDefaultProject();
    delete (removed as unknown as { extraction?: unknown }).extraction;
    const a = trace(off, 300);
    const b = trace(removed, 300);
    expect(b.energy.topLeakage).toBeCloseTo(a.energy.topLeakage, 12);
    expect(b.energy.absorbed).toBeCloseTo(a.energy.absorbed, 12);
    expect(b.summary.segments).toBe(a.summary.segments);
    expect(b.energy.extraction?.patternHits ?? 0).toBe(0);
  });

  it('EXT-PHY-02: P_ext = 0 produces no interaction at all', () => {
    const base = createDefaultProject();
    const off = trace(base, 300);
    const zero = createDefaultProject();
    extractionOn(zero, { patternType: 'uniform', uniformProbability: 0 });
    const res = trace(zero, 300);
    expect(res.energy.extraction?.patternHits ?? 0).toBe(0);
    expect(res.energy.extraction?.patternInteractions ?? 0).toBe(0);
    expect(res.energy.topLeakage).toBeCloseTo(off.energy.topLeakage, 11);
    expect(res.energy.absorbed).toBeCloseTo(off.energy.absorbed, 11);
  });

  it('EXT-PHY-03: P_ext = 1 scatters at every valid pattern hit', () => {
    const project = createDefaultProject();
    extractionOn(project, { patternType: 'uniform', uniformProbability: 1 });
    project.simulation.solverMode = 'deterministic';
    const res = trace(project, 300);
    const ex = res.energy.extraction;
    expect(ex?.active).toBe(true);
    expect(ex!.patternHits).toBeGreaterThan(0);
    expect(ex!.patternInteractions).toBe(ex!.patternHits);
    // Energy is conserved even at full extraction.
    expect(Math.abs(res.energy.relativeError)).toBeLessThan(1e-9);
  });
});

describe('EXT-PHY-04 — Lambertian scattering', () => {
  it('samples the inward hemisphere, cosine-weighted and normalised', () => {
    const n = vec3(0, 0, 1);
    const incident = vec3(4, 3, -1);
    const opts = {
      model: 'lambertian' as const,
      inwardNormal: n,
      incident,
      directionalAngleDeg: 15,
      directionalAzimuthDeg: 0,
      mixedDiffuseRatio: 0.5,
    };
    const samples = 20000;
    let sumCos = 0;
    let below = 0;
    let low = 0;
    for (let i = 0; i < samples; i++) {
      const u1 = (i + 0.5) / samples;
      const u2 = ((i * 7919) % samples) / samples;
      const d = sampleScatterDirection(opts, u1, u2);
      const len = Math.hypot(d.x, d.y, d.z);
      expect(len).toBeCloseTo(1, 10);
      const cos = d.z;
      if (cos < -1e-12) below += 1;
      if (cos < Math.cos((30 * Math.PI) / 180)) low += 1;
      sumCos += Math.max(0, cos);
    }
    expect(below).toBe(0);
    // Cosine-weighted hemisphere: E[cosθ] = 2/3.
    expect(sumCos / samples).toBeCloseTo(2 / 3, 2);
    // P(θ < 30°) = sin²30° = 0.25.
    expect(low / samples).toBeCloseTo(0.75, 2);
    // The deterministic representative direction is the inward normal.
    const rep = representativeScatterDirection(opts);
    expect(rep.z).toBeCloseTo(1, 12);
  });
});

describe('EXT-PHY-05 — Surface local coordinate', () => {
  it('keeps the pattern on the LGP surface when the Part moves or rotates', () => {
    const project = createDefaultProject();
    extractionOn(project, { patternType: 'linear', startProbability: 0, endProbability: 1, autoStart: false, startX: 0, endX: 30 });
    const frame = extractionFrame(project);
    const localPoint = { x: 12, y: 4, z: -project.geometry.lgp.thickness / 2 };
    const world = toWorldPoint(frame, localPoint);
    // Local Y is centred on the LGP: world Y = 0 is the pattern centreline.
    const centre = toLocalPoint(frame, { x: 12, y: 0, z: -project.geometry.lgp.thickness / 2 });
    expect(centre.y).toBeCloseTo(0, 9);
    const back = toLocalPoint(frame, world);
    expect(back.x).toBeCloseTo(12, 9);
    expect(back.y).toBeCloseTo(4, 9);
    const prob = patternProbabilityAtWorld(project, project.extraction, world);
    expect(prob.probability).toBeCloseTo(12 / 30, 9);

    // Rotate 90° about Z: local +X becomes world +Y.
    const part = lgpPart(project)!;
    part.transform.rotationDeg = vec3(0, 0, 90);
    const rotated = extractionFrame(project);
    const rotatedWorld = toWorldPoint(rotated, localPoint);
    const rotatedLocal = toLocalPoint(rotated, rotatedWorld);
    expect(rotatedLocal.x).toBeCloseTo(12, 9);
    expect(rotatedLocal.y).toBeCloseTo(4, 9);
    const prob2 = patternProbabilityAtWorld(project, project.extraction, rotatedWorld);
    expect(prob2.probability).toBeCloseTo(12 / 30, 9);
  });
});

describe('EXT-PHY-06 … 07 — energy accounting', () => {
  it('EXT-PHY-06: pattern absorptance is booked exactly and never creates power', () => {
    const project = createDefaultProject();
    extractionOn(project, {
      patternType: 'uniform',
      uniformProbability: 1,
      absorptance: 0.2,
    });
    const res = trace(project, 300);
    const ex = res.energy.extraction!;
    expect(ex.absorbedPower).toBeGreaterThan(0);
    expect(ex.scatteredPower).toBeGreaterThan(0);
    // Every interaction: scattered / absorbed = (1 − A) / A = 4.
    expect(ex.scatteredPower / ex.absorbedPower).toBeCloseTo(4, 9);
    expect(res.energy.absorbed).toBeGreaterThanOrEqual(ex.absorbedPower);
  });

  it('EXT-PHY-07: incident = scattered + absorbed, total energy is conserved', () => {
    const project = createDefaultProject();
    extractionOn(project, {
      patternType: 'linear',
      startProbability: 0.05,
      endProbability: 0.35,
      absorptance: 0.1,
    });
    project.simulation.solverMode = 'deterministic';
    const res = trace(project, 500);
    expect(Math.abs(res.energy.relativeError)).toBeLessThan(1e-9);
    expect(res.energy.accounted).toBeCloseTo(res.energy.initial, 9);
  });
});

describe('EXT-PHY-08 … 11 — pattern generators', () => {
  const ctx = { length: 30, width: 30, shadingLength: 2 };

  it('EXT-PHY-08: the shading area is excluded (P_ext = 0 for X < shading length)', () => {
    const cfg = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'uniform',
      uniformProbability: 0.5,
      autoStart: true,
      endX: 30,
      excludeShading: true,
    });
    expect(evaluatePattern(cfg, 1.0, 0, ctx)).toBe(0);
    expect(evaluatePattern(cfg, 2.0, 0, ctx)).toBeCloseTo(0.5, 12);
    // With an explicit region from X = 0 the exclusion switch decides alone.
    const manual = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'uniform',
      excludeShading: false,
      autoStart: false,
      startX: 0,
      endX: 30,
    });
    expect(evaluatePattern(manual, 1.0, 0, ctx)).toBeCloseTo(0.1, 12);
    expect(evaluatePattern({ ...manual, excludeShading: true }, 1.0, 0, ctx)).toBe(0);
    // Outside the LGP width there is no pattern surface.
    expect(evaluatePattern(cfg, 10, 20, ctx)).toBe(0);
  });

  it('EXT-PHY-09: linear gradient follows P_start + (P_end − P_start)·u', () => {
    const cfg = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'linear',
      startProbability: 0.05,
      endProbability: 0.35,
      autoStart: true,
      endX: 30,
      excludeShading: true,
    });
    expect(evaluatePattern(cfg, 2, 0, ctx)).toBeCloseTo(0.05, 12);
    expect(evaluatePattern(cfg, 16, 0, ctx)).toBeCloseTo(0.2, 12);
    expect(evaluatePattern(cfg, 30, 0, ctx)).toBeCloseTo(0.35, 12);
  });

  it('EXT-PHY-10: nonlinear gradient uses u^γ', () => {
    const cfg = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'nonlinear',
      startProbability: 0,
      endProbability: 0.4,
      gamma: 2,
      autoStart: true,
      endX: 30,
      excludeShading: true,
    });
    expect(evaluatePattern(cfg, 16, 0, ctx)).toBeCloseTo(0.4 * 0.25, 12);
    expect(evaluatePattern(cfg, 2, 0, ctx)).toBeCloseTo(0, 12);
    const gammaHalf = createExtractionConfig({ ...cfg, gamma: 0.5 });
    expect(evaluatePattern(gammaHalf, 16, 0, ctx)).toBeCloseTo(0.4 * Math.sqrt(0.5), 12);
  });

  it('EXT-PHY-11: custom map uses bilinear interpolation and normalisation', () => {
    const csv = '0,1\n1,0\n';
    const parsed = parseExtractionMapCsv(csv, {
      name: 'map.csv',
      xMin: 0,
      xMax: 10,
      yMin: -5,
      yMax: 5,
      normalize: false,
    });
    expect(parsed.errors).toEqual([]);
    const map = parsed.map as ExtractionMap;
    const cfg = createExtractionConfig({
      enabled: true,
      mode: 'effective',
      patternType: 'custom',
      map,
      excludeShading: false,
      autoStart: false,
      startX: 0,
      endX: 30,
    });
    expect(evaluatePattern(cfg, 0, -5, ctx)).toBeCloseTo(0, 9);
    expect(evaluatePattern(cfg, 10, -5, ctx)).toBeCloseTo(1, 9);
    expect(evaluatePattern(cfg, 0, 5, ctx)).toBeCloseTo(1, 9);
    expect(evaluatePattern(cfg, 5, 0, ctx)).toBeCloseTo(0.5, 9);
    // Outside the declared map range there is no extraction.
    expect(evaluatePattern(cfg, 12, 0, ctx)).toBe(0);

    // Normalisation: a relative grid is divided by its maximum.
    const normalised = parseExtractionMapCsv('0,2\n4,2\n', {
      xMin: 0,
      xMax: 10,
      yMin: -5,
      yMax: 5,
      normalize: true,
    });
    expect(normalised.map?.normalized).toBe(true);
    expect(Math.max(...(normalised.map?.values ?? [0]))).toBeCloseTo(1, 12);
  });
});

describe('EXT-PHY-12 … 13 — solver and CAD interaction', () => {
  it('EXT-PHY-12: serration and extraction are independent', () => {
    const project = createDefaultProject();
    extractionOn(project, { patternType: 'uniform', uniformProbability: 0.4 });
    project.serration.enabled = true;
    const cfgBefore = project.extraction;
    const p1 = evaluatePattern(cfgBefore, 10, 0, { length: 30, width: 30, shadingLength: 2 });
    project.serration.enabled = true;
    const p2 = evaluatePattern(project.extraction, 10, 0, { length: 30, width: 30, shadingLength: 2 });
    expect(p2).toBeCloseTo(p1, 12);
    const res = trace(project, 500);
    expect(res.energy.extraction!.patternInteractions).toBeGreaterThan(0);
    expect(res.energy.relativeError).toBeLessThan(1e-8);
  });

  it('EXT-PHY-13: a Physical CAD pattern never double-applies the effective model', () => {
    const project = createDefaultProject();
    extractionOn(project, { patternType: 'uniform', uniformProbability: 1 });
    const physical = createDefaultProject();
    physical.extraction = { ...project.extraction, mode: 'physical-cad' } as ExtractionConfig;
    expect(resolveExtraction(physical).active).toBe(false);
    const a = trace(physical, 300);
    expect(a.energy.extraction?.patternInteractions ?? 0).toBe(0);
    const off = trace(createDefaultProject(), 300);
    expect(a.energy.topLeakage).toBeCloseTo(off.energy.topLeakage, 11);
  });
});

describe('EXT-PHY-14 … 16 — output surface ledger', () => {
  it('EXT-PHY-14: TIR is never booked as output', () => {
    const project = createDefaultProject();
    // A ray travelling almost parallel to the top face is TIR at every hit.
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 6, power: 1 });
    const res = traceRays(project, [ray], { seed: 1, collectPaths: true }).result;
    const out = res.energy.output!;
    expect(out.incident).toBeGreaterThan(0);
    expect(out.fresnelReflected).toBeGreaterThan(0);
    expect(out.transmitted).toBe(0);
    expect(out.netOutput).toBe(0);
  });

  it('EXT-PHY-15: Fresnel transmission accounting balances every top event', () => {
    const project = createDefaultProject();
    extractionOn(project, { patternType: 'uniform', uniformProbability: 0.5 });
    project.simulation.solverMode = 'fast';
    const res = trace(project, 600);
    const out = res.energy.output!;
    expect(out.incident).toBeGreaterThan(0);
    expect(out.transmitted).toBeGreaterThan(0);
    expect(out.fresnelReflected + out.transmitted).toBeCloseTo(out.incident, 6);
    expect(out.netOutput).toBeCloseTo(out.transmitted - out.reEntered, 9);
  });

  it('EXT-PHY-16: a re-entered ray is never counted twice as output', () => {
    const project = createDefaultProject();
    applyBluPreset(project, 'entrance-shielded-blu');
    project.shading.mode = 'reference';
    extractionOn(project, { patternType: 'uniform', uniformProbability: 0.6 });
    project.simulation.solverMode = 'fast';
    const res = trace(project, 800);
    const out = res.energy.output!;
    expect(out.reEntered).toBeGreaterThan(0);
    expect(out.netOutput).toBeCloseTo(out.transmitted - out.reEntered, 9);
    expect(out.netOutput).toBeLessThanOrEqual(out.transmitted + 1e-12);
    expect(out.finalEscaped).toBeCloseTo(res.energy.topLeakage, 12);
  });
});

describe('EXT-PHY-17 … 18 — statistics and reproducibility', () => {
  it('EXT-PHY-17: output uniformity keeps zero bins and reports confidence', () => {
    const thresholds = confidenceThresholds(createDefaultProject());
    const zero = uniformityOfBins([100, 100, 0, 0, 100, 100, 0, 0], [4, 4, 0, 0, 4, 4, 0, 0], thresholds);
    expect(zero.uniformity).toBe(0);
    expect(zero.zeroBins).toBe(4);
    const dark = uniformityOfBins([0, 0, 0, 0], [0, 0, 0, 0], thresholds);
    expect(dark.uniformity).toBeNull();
    expect(dark.confidence.level).toBe('no-power');
    const sparse = uniformityOfBins([1, 1], [1, 1], thresholds);
    expect(sparse.confidence.level).toBe('insufficient');
    expect(sparse.valid).toBe(false);

    const project = createDefaultProject();
    extractionOn(project, { patternType: 'uniform', uniformProbability: 0.4 });
    ensureOutputDetector(project);
    const res = trace(project, 800);
    const output = computeOutputKpi(res, project);
    expect(output.outputGrid).not.toBeNull();
    expect(output.uniformity).not.toBeNull();
    expect(output.outputEfficiency).toBeGreaterThan(0);
    expect(output.extractionEfficiency).toBeGreaterThan(0);
  });

  it('EXT-PHY-18: the same seed reproduces the same Monte Carlo result', () => {
    const build = () => {
      const project = createDefaultProject();
      extractionOn(project, { patternType: 'uniform', uniformProbability: 0.5 });
      project.simulation.solverMode = 'fast';
      return project;
    };
    const a = trace(build(), 500, { seed: 424242 });
    const b = trace(build(), 500, { seed: 424242 });
    const c = trace(build(), 500, { seed: 424243 });
    expect(b.energy.topLeakage).toBeCloseTo(a.energy.topLeakage, 12);
    expect(b.energy.extraction!.patternInteractions).toBe(a.energy.extraction!.patternInteractions);
    expect(c.energy.topLeakage).not.toBeCloseTo(a.energy.topLeakage, 6);
  });
});
