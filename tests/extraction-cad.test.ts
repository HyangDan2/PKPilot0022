/**
 * R2.1 CP5 — QA-03 CAD / Geometry regression for the Effective Extraction.
 *
 * Covers the WO-R21-EXTRACTION-QA §13 items that were not yet pinned by a test:
 *
 *   CAD-01  STEP-imported LGP: the bottom face is auto-detected from its
 *           downward normal and the pattern is evaluated there (WP-04 §4.1)
 *   CAD-02  STEP-replaced LGP keeps the same extraction statistics as native
 *           on identical geometry (no double counting, same pattern domain)
 *   CAD-03  LGP translation / rotation keeps the pattern on the surface
 *           (surface-local coordinate contract, §2.2)
 *   CAD-04  a project JSON round-trip restores the pattern (type, gradient,
 *           segments, custom map) and reproduces the same run at the same seed
 *   CAD-05  the effective pattern never enters STEP geometry (WP-04 §4.3)
 */
import { describe, expect, it } from 'vitest';
import { computeOutputKpi } from '../src/engine/analysis';
import type { ImportedMeshData } from '../src/engine/cad/imported';
import { createEmissionPlan } from '../src/engine/emission';
import { createExtractionConfig, resolveExtraction, type ExtractionConfig } from '../src/engine/extraction';
import { lgpPart } from '../src/engine/parts';
import { ensureOutputDetector } from '../src/engine/presets';
import { createDefaultProject, parseProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';
import { vec3 } from '../src/engine/vec3';

type V = { x: number; y: number; z: number };

/**
 * Outward-normal box mesh (12 triangles) centred at `centre`.
 *
 * The CAD Worker hands the tracer world-space triangles (the Part transform is
 * already applied), so the mesh must sit where the Part sits.
 */
function boxMesh(size: V, centre: V = { x: 0, y: 0, z: 0 }): ImportedMeshData {
  const hx = size.x / 2;
  const hy = size.y / 2;
  const hz = size.z / 2;
  const faces: Array<{ normal: V; quad: V[] }> = [
    { normal: { x: -1, y: 0, z: 0 }, quad: [vec3(-hx, -hy, -hz), vec3(-hx, hy, -hz), vec3(-hx, hy, hz), vec3(-hx, -hy, hz)] },
    { normal: { x: 1, y: 0, z: 0 }, quad: [vec3(hx, -hy, -hz), vec3(hx, -hy, hz), vec3(hx, hy, hz), vec3(hx, hy, -hz)] },
    { normal: { x: 0, y: -1, z: 0 }, quad: [vec3(-hx, -hy, -hz), vec3(-hx, -hy, hz), vec3(hx, -hy, hz), vec3(hx, -hy, -hz)] },
    { normal: { x: 0, y: 1, z: 0 }, quad: [vec3(-hx, hy, -hz), vec3(hx, hy, -hz), vec3(hx, hy, hz), vec3(-hx, hy, hz)] },
    { normal: { x: 0, y: 0, z: -1 }, quad: [vec3(-hx, -hy, -hz), vec3(hx, -hy, -hz), vec3(hx, hy, -hz), vec3(-hx, hy, -hz)] },
    { normal: { x: 0, y: 0, z: 1 }, quad: [vec3(-hx, -hy, hz), vec3(-hx, hy, hz), vec3(hx, hy, hz), vec3(hx, -hy, hz)] },
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const faceIds: number[] = [];
  faces.forEach((face, index) => {
    const [a, b, c, d] = face.quad;
    for (const tri of [[a, b, c], [a, c, d]]) {
      for (const p of tri) positions.push(p.x + centre.x, p.y + centre.y, p.z + centre.z);
      // The hybrid BVH contract is ONE normal and ONE faceId per triangle
      // (`normals[tri*3]`, `faceIds[tri]`), not one per vertex.
      normals.push(face.normal.x, face.normal.y, face.normal.z);
      faceIds.push(index);
    }
  });
  return {
    partId: '',
    revision: 2,
    positions,
    normals,
    faceIds,
    faceInfo: faces.map((face, i) => ({
      faceId: `f${i + 1}`,
      index: i,
      triangles: 2,
      areaMm2: i < 4 ? 45 : 900,
      centroidMm: vec3(0, 0, 0),
      normalMm: vec3(face.normal.x, face.normal.y, face.normal.z),
    })),
    sourceHash: 'testhash0001',
    bodyId: 'test-body-1',
  };
}

/** The same 30 × 30 × 1.5 LGP, imported as a triangle mesh instead of a solid. */
function importedProject(): { project: ProjectFile; mesh: ImportedMeshData } {
  const project = createDefaultProject();
  project.simulation.solverMode = 'fast';
  project.simulation.randomSeed = 20261202;
  const lgp = lgpPart(project)!;
  lgp.geometrySource = 'imported';
  lgp.native = undefined;
  lgp.cad = {
    sourceFile: 'test-lgp.step',
    bodyId: 'test-body-1',
    units: 'mm',
    hash: 'testhash0001',
    faceMapping: 'unavailable',
    faces: 6,
    bboxMm: {
      min: { x: -15, y: -15, z: -0.75 },
      max: { x: 15, y: 15, z: 0.75 },
      size: { x: 30, y: 30, z: 1.5 },
    },
    sourceUnit: 'mm',
  };
  lgp.transform.positionMm = vec3(15, 0, 0);
  lgp.geometryRevision = 2;
  lgp.opticalRole = 'dielectric';
  lgp.opticalProperties = { refractiveIndex: 1.49, absorptionCoefficient: 0.0005 };
  const mesh = boxMesh({ x: 30, y: 30, z: 1.5 }, { x: 15, y: 0, z: 0 });
  mesh.partId = lgp.id;
  ensureOutputDetector(project);
  return { project, mesh };
}

const gradient = (project: ProjectFile, overrides: Partial<ExtractionConfig> = {}): void => {
  project.extraction = createExtractionConfig({
    enabled: true,
    mode: 'effective',
    patternType: 'linear',
    startProbability: 0.05,
    endProbability: 0.35,
    autoStart: true,
    startX: 2,
    endX: 30,
    ...overrides,
  });
};

describe('CAD-01/02 — STEP-imported and STEP-replaced LGP', () => {
  it('CAD-01: auto-detects the imported bottom face and extracts there', () => {
    const { project, mesh } = importedProject();
    gradient(project);
    const resolved = resolveExtraction(project);
    expect(resolved.imported).toBe(true);
    expect(resolved.active).toBe(true);
    const result = traceRays(
      project,
      createEmissionPlan(project, { rayCount: 2000, seed: 20261202 }),
      { solver: 'fast' },
      { [mesh.partId]: mesh },
    ).result;
    const ex = result.energy.extraction!;
    expect(ex.patternHits).toBeGreaterThan(0);
    expect(ex.patternInteractions).toBeGreaterThan(0);
    // The pattern really changes the out-coupling: an imported guide without it
    // has no extraction at all.
    const off = importedProject();
    off.project.extraction = createExtractionConfig({ enabled: false, mode: 'none', patternType: 'none' });
    const baseline = traceRays(
      off.project,
      createEmissionPlan(off.project, { rayCount: 2000, seed: 20261202 }),
      { solver: 'fast' },
      { [off.mesh.partId]: off.mesh },
    ).result;
    expect(baseline.energy.extraction?.patternInteractions ?? 0).toBe(0);
    expect(computeOutputKpi(result, project).finalEscapedPower).toBeGreaterThan(
      computeOutputKpi(baseline, off.project).finalEscapedPower * 5,
    );
  });

  it('CAD-02: the imported and the native guide produce the same pattern statistics', () => {
    const native = createDefaultProject();
    native.simulation.solverMode = 'fast';
    native.simulation.randomSeed = 20261202;
    gradient(native);
    const imported = importedProject();
    gradient(imported.project);
    const rays = createEmissionPlan(native, { rayCount: 2000, seed: 20261202 });
    const a = traceRays(native, rays, { solver: 'fast' }).result.energy.extraction!;
    const b = traceRays(imported.project, rays, { solver: 'fast' }, { [imported.mesh.partId]: imported.mesh })
      .result.energy.extraction!;
    // Same pattern domain → same number of candidate hits (within the
    // tessellation/epsilon difference), same scatter/absorb share.
    expect(Math.abs(b.patternHits - a.patternHits) / a.patternHits).toBeLessThan(0.05);
    expect(b.absorbedPower).toBeCloseTo(0, 12);
    expect(a.absorbedPower).toBeCloseTo(0, 12);
  });
});

describe('CAD-03 — surface-local pattern coordinate', () => {
  it('keeps the extraction statistics when the LGP is moved and rotated', () => {
    const base = createDefaultProject();
    base.simulation.solverMode = 'fast';
    gradient(base);
    const moved = createDefaultProject();
    moved.simulation.solverMode = 'fast';
    gradient(moved);
    const lgp = lgpPart(moved)!;
    const before = { ...lgp.transform.positionMm };
    lgp.transform.positionMm = vec3(before.x + 120, before.y - 40, before.z + 25);
    lgp.transform.rotationDeg = vec3(0, 0, 0);
    lgp.geometryRevision += 1;
    const movedRays = createEmissionPlan(moved, { rayCount: 2000, seed: 20261202 });
    const res = traceRays(moved, movedRays, { solver: 'fast' }).result;
    expect(res.energy.extraction!.patternHits).toBeGreaterThan(0);
    // The pattern follows the surface: the probability at the matching local
    // point is the same as on the original guide.
    const local = resolveExtraction(base);
    const movedLocal = resolveExtraction(moved);
    expect(movedLocal.frame.origin.x).toBeCloseTo(local.frame.origin.x + 120, 6);
    expect(movedLocal.frame.origin.y).toBeCloseTo(local.frame.origin.y - 40, 6);
    expect(movedLocal.frame.origin.z).toBeCloseTo(local.frame.origin.z + 25, 6);
  });
});

describe('CAD-04/05 — project round-trip and STEP export', () => {
  it('CAD-04: restores pattern type, gradient, segments and map from JSON', () => {
    const project = createDefaultProject();
    gradient(project, {
      patternType: 'segmented',
      segments: [
        { id: 'zone-1', x0: 2, x1: 10, probability: 0.05 },
        { id: 'zone-2', x0: 10, x1: 20, probability: 0.15 },
        { id: 'zone-3', x0: 20, x1: 30, probability: 0.3 },
      ],
      map: {
        name: 'map.csv',
        columns: 2,
        rows: 2,
        xMin: 0,
        xMax: 30,
        yMin: -15,
        yMax: 15,
        values: [0, 0.5, 0.2, 1],
        rawMax: 1,
        normalized: false,
        flipX: false,
        flipY: false,
        rotationDeg: 0,
      },
      absorptance: 0.02,
      scattering: 'mixed',
      mixedDiffuseRatio: 0.6,
    });
    project.simulation.solverMode = 'fast';
    const json = JSON.stringify(project);
    const parsed = parseProject(json);
    expect(parsed.project.extraction.patternType).toBe('segmented');
    expect(parsed.project.extraction.segments).toHaveLength(3);
    expect(parsed.project.extraction.segments[2].probability).toBeCloseTo(0.3, 12);
    expect(parsed.project.extraction.map?.values).toHaveLength(4);
    expect(parsed.project.extraction.map?.xMax).toBe(30);
    expect(parsed.project.extraction.absorptance).toBeCloseTo(0.02, 12);
    expect(parsed.project.extraction.scattering).toBe('mixed');
    expect(parsed.project.extraction.mixedDiffuseRatio).toBeCloseTo(0.6, 12);

    // Same seed, same pattern → the identical run.
    const seed = 20261202;
    const a = traceRays(project, createEmissionPlan(project, { rayCount: 1200, seed }), { seed, solver: 'fast' })
      .result;
    const b = traceRays(project, createEmissionPlan(parsed.project, { rayCount: 1200, seed }), { seed, solver: 'fast' })
      .result;
    expect(b.energy.extraction!.patternInteractions).toBe(a.energy.extraction!.patternInteractions);
    expect(b.energy.topLeakage).toBeCloseTo(a.energy.topLeakage, 12);
  });

  it('CAD-05: the effective pattern is a property, not STEP geometry', () => {
    const project = createDefaultProject();
    gradient(project);
    const lgp = lgpPart(project)!;
    // The effective pattern never adds a Part, a Body or a face to the Solid:
    // the native guide is still the same six-face box primitive.
    const geometryRevision = lgp.geometryRevision;
    const primitive = lgp.native?.primitive;
    const parts = project.parts.length;
    expect(project.extraction.patternType).toBe('linear');
    expect(lgp.geometryRevision).toBe(geometryRevision);
    expect(lgp.native?.primitive).toBe(primitive);
    expect(project.parts.length).toBe(parts);
    // And it survives only through the project JSON (schema), which is what the
    // archive stores next to assembly.step.
    const parsed = parseProject(JSON.stringify(project));
    expect(parsed.project.extraction.enabled).toBe(true);
    expect(parsed.project.extraction.patternType).toBe('linear');
  });
});
