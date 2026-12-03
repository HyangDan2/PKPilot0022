import { describe, expect, it } from 'vitest';
import { computeKpi, mixingDistance, profileAlongU, profileAlongV, uniformityStats, xScanSeries } from '../src/engine/analysis';
import { detectorPower, primaryGrid } from '../src/engine/detector';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { createDefaultProject, createDefaultDetectors, parseProject, validateProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { traceRays, traceSingleRay } from '../src/engine/tracer';

const trace = (project: ProjectFile, rayCount = 4000) => {
  const rays = createEmissionPlan(project, { rayCount, seed: project.simulation.randomSeed });
  return traceRays(project, rays);
};

const detectorById = (result: ReturnType<typeof trace>['result'], id: string) =>
  result.detection.detectors.find((d) => d.id === id)!;

describe('PHY-12 detector crossing', () => {
  it('records every forward crossing exactly once per detector cell', () => {
    const project = createDefaultProject();
    project.simulation.maxBounces = 1;
    project.detectors = [
      {
        ...createDefaultDetectors()[0],
        position: 10,
        autoPosition: false,
        grid: { nu: 2, nv: 2 },
        area: { u: 30, v: 1.5 },
      },
    ];
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 });
    const result = traceRays(project, [ray]).result;
    const grid = result.detection.detectors[0];
    let forwardCount = 0;
    let power = 0;
    for (let i = 0; i < grid.count.length; i++) {
      forwardCount += grid.forwardCount[i];
      power += grid.forward[i];
    }
    // A straight axial ray crosses the X = 10 plane forwards exactly once.
    expect(forwardCount).toBe(1);
    expect(power).toBeGreaterThan(0.5);
  });

  it('separates forward and backward crossings', () => {
    const project = createDefaultProject();
    project.detectors = [
      {
        ...createDefaultDetectors()[0],
        position: 10,
        autoPosition: false,
        grid: { nu: 2, nv: 2 },
      },
    ];
    const forward = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 });
    const backward = createSingleRay(project, {
      ledIndex: 2,
      thetaDeg: 180,
      phiDeg: 0,
      power: 1,
      originOverride: { x: 20, y: 0, z: 0 },
    });
    const result = traceRays(project, [forward, backward]).result;
    const grid = result.detection.detectors[0];
    const flux = detectorPower(grid);
    expect(flux.forward).toBeGreaterThan(0);
    expect(flux.backward).toBeGreaterThan(0);
    expect(grid.forwardCount.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(grid.backwardCount.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('is non-invasive: it never changes the ray path or the energy budget', () => {
    const withDetectors = createDefaultProject();
    const without = createDefaultProject();
    without.detectors = [];
    const a = trace(withDetectors, 1500).result;
    const b = trace(without, 1500).result;
    expect(a.energy.initial).toBeCloseTo(b.energy.initial, 12);
    expect(a.energy.coupledPower).toBeCloseTo(b.energy.coupledPower, 12);
    expect(a.energy.topLeakage).toBeCloseTo(b.energy.topLeakage, 12);
    expect(a.energy.sideLeakage).toBeCloseTo(b.energy.sideLeakage, 12);
    expect(a.energy.relativeError).toBeCloseTo(b.energy.relativeError, 12);
    expect(a.summary.segments).toBe(b.summary.segments);
  });

  it('does not add observed detector flux to the energy balance', () => {
    const project = createDefaultProject();
    const result = trace(project, 1500).result;
    const grid = primaryGrid(result.detection)!;
    const flux = detectorPower(grid);
    expect(flux.forward).toBeGreaterThan(0);
    // The balance closes without the detector flux: absorbed + leakage + ...
    // already accounts for every watt once.
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    expect(result.energy.accounted).toBeCloseTo(result.energy.initial, 9);
  });

  it('reports Fresnel-transmitted entrance power, never the pre-Fresnel incident flux', () => {
    const project = createDefaultProject();
    const result = trace(project, 3000).result;
    const entrance = detectorById(result, 'det-entrance');
    const flux = detectorPower(entrance);
    // PHY-FIX-05: the entrance detector measures the transmitted power, so it
    // matches the first-entry coupled power instead of exceeding it.
    expect(result.energy.entrance.incident).toBeGreaterThan(result.energy.entrance.transmitted);
    expect(flux.forward).toBeGreaterThan(0);
    expect(flux.forward / result.energy.entrance.transmitted).toBeCloseTo(1, 6);
    expect(result.energy.coupledPower).toBeCloseTo(result.energy.entrance.firstEntry, 9);
    // Incident = reflected + transmitted at the entrance interface.
    const e = result.energy.entrance;
    expect(e.reflected + e.transmitted).toBeCloseTo(e.incident, 9);
  });

  it('applies the source-ID and classification filters', () => {
    const project = createDefaultProject();
    const result = trace(project, 2000).result;
    const grid = primaryGrid(result.detection)!;
    const total = grid.count.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(0);

    const filtered = createDefaultProject();
    filtered.detectors[0].sourceFilter = [4];
    const filteredResult = trace(filtered, 2000).result;
    const filteredGrid = primaryGrid(filteredResult.detection)!;
    expect(filteredGrid.count.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(filteredGrid.count.reduce((a, b) => a + b, 0)).toBeLessThan(total);

    const none = createDefaultProject();
    none.detectors[0].classificationFilter = ['absorbed'];
    const noneResult = trace(none, 800).result;
    const noneGrid = primaryGrid(noneResult.detection)!;
    expect(noneGrid.count.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('resolves the primary detector at X = shading length automatically', () => {
    const project = createDefaultProject();
    project.shading.length = 6.5;
    const result = trace(project, 400).result;
    expect(primaryGrid(result.detection)!.position).toBe(6.5);
  });
});

describe('WO-05 analysis KPIs', () => {
  it('reports a bounded uniformity, CV and hot-spot ratio with grid and ray count', () => {
    const project = createDefaultProject();
    const result = trace(project, 8000).result;
    const grid = primaryGrid(result.detection)!;
    const u = uniformityStats(grid, project)!;
    expect(u.cells).toBeGreaterThan(4);
    expect(u.uniformity).toBeGreaterThanOrEqual(0);
    expect(u.uniformity).toBeLessThanOrEqual(1);
    expect(u.cv).toBeGreaterThanOrEqual(0);
    expect(u.hotSpot).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(u.rays).toBeGreaterThan(0);
    expect(u.relNoise).toBeGreaterThan(0);
  });

  it('builds the X-scan profiles and a mixing distance', () => {
    const project = createDefaultProject();
    project.analysis.uniformityThreshold = 0.2;
    project.analysis.mixingConsecutive = 2;
    const result = trace(project, 8000).result;
    const series = xScanSeries(result.detection, project);
    expect(series).toHaveLength(project.analysis.xScanStations);
    expect(series[0].guidedPower).toBeGreaterThan(0);
    expect(series[series.length - 1].guidedPower).toBeLessThan(series[0].guidedPower);
    const mix = mixingDistance(result.detection, project);
    expect(mix.achieved).toBe(true);
    expect(mix.distanceMm).not.toBeNull();
    expect(mix.distanceMm!).toBeGreaterThanOrEqual(0);
    expect(mix.distanceMm!).toBeLessThanOrEqual(project.geometry.lgp.length);

    const strict = createDefaultProject();
    strict.analysis.uniformityThreshold = 0.999;
    const strictResult = trace(strict, 2000).result;
    expect(mixingDistance(strictResult.detection, strict).achieved).toBe(false);
  });

  it('produces the pitch and thickness line profiles', () => {
    const project = createDefaultProject();
    const result = trace(project, 4000).result;
    const grid = primaryGrid(result.detection)!;
    expect(profileAlongU(grid).values).toHaveLength(grid.nu);
    expect(profileAlongV(grid).values).toHaveLength(grid.nv);
    expect(profileAlongU(grid).centres[0]).toBeCloseTo(-15 + 15 / grid.nu, 6);
  });

  it('evaluates the headline uniformity at the ROI end, not at the shading edge', () => {
    const project = createDefaultProject();
    const result = trace(project, 8000).result;
    const kpi = computeKpi(result, project);
    expect(kpi.uniformityStationX).not.toBeNull();
    expect(kpi.uniformityStationX!).toBeGreaterThan(project.analysis.roiEndX - 2);
    expect(kpi.uniformityBins).toBe(project.analysis.xScanBins);
    expect(kpi.uniformity!.basis).toBe('roi-end y-scan');
    expect(kpi.uniformity!.uniformity).toBeGreaterThan(0);
    expect(kpi.uniformity!.uniformity).toBeLessThanOrEqual(1);
    // The detector itself sits at the shading edge, where uniformity is lower.
    expect(kpi.detectorUniformity).not.toBeNull();
    expect(kpi.detectorUniformity!.uniformity!).toBeLessThan(kpi.uniformity!.uniformity!);
  });

  it('summarises every mandatory KPI without double counting coupling', () => {
    const project = createDefaultProject();
    const result = trace(project, 5000).result;
    const kpi = computeKpi(result, project);
    expect(kpi.initialPower).toBeCloseTo(5, 9);
    expect(kpi.couplingEfficiency).toBeGreaterThan(0.5);
    expect(kpi.couplingEfficiency).toBeLessThanOrEqual(1);
    expect(kpi.directCoupledPower + kpi.reflectorCoupledPower).toBeCloseTo(kpi.coupledPower, 12);
    expect(kpi.guidedPower).toBeGreaterThan(0);
    expect(kpi.detector!.areaMm2).toBeCloseTo(45, 6);
    expect(kpi.leakage.top + kpi.leakage.bottom + kpi.leakage.side).toBeGreaterThan(0);
    expect(Math.abs(kpi.energyBalanceRelError)).toBeLessThan(1e-9);
  });

  it('survives a single-ray trace without fabricated statistics', () => {
    const project = createDefaultProject();
    const path = traceSingleRay(project, createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 0 }));
    expect(path.segments.length).toBeGreaterThan(1);
  });
});

describe('detector schema', () => {
  it('validates the default detector set', () => {
    const result = validateProject(createDefaultProject());
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('rejects a duplicated detector id and two primary detectors', () => {
    const project = createDefaultProject();
    project.detectors[1].id = project.detectors[0].id;
    project.detectors[1].primary = true;
    const result = validateProject(project);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('duplicated'))).toBe(true);
    expect(result.errors.some((e) => e.includes('primary'))).toBe(true);
  });

  it('round-trips detectors through project JSON', () => {
    const project = createDefaultProject();
    const parsed = parseProject(JSON.stringify(project));
    expect(parsed.validation.valid).toBe(true);
    expect(parsed.project.detectors).toHaveLength(4);
    expect(parsed.project.analysis.xScanStations).toBe(32);
  });
});
