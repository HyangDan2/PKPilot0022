/**
 * WO-R2-POC-CAD / CP1 — Part-based modeling and the single Geometry Revision.
 *
 * These tests protect the architecture, not a code path:
 *   - every optical body is an independent Part with identity and transform,
 *   - a geometry edit bumps one Part's revision and every derived view (B-Rep
 *     description, rendering mesh, optical intersection geometry) carries it,
 *   - an optical-property edit rebuilds nothing,
 *   - the legacy R1 sections and the Part model cannot drift apart.
 */
import { describe, expect, it } from 'vitest';
import {
  GUARD_KINDS,
  PartGeometryStore,
  createPart,
  deletePart,
  duplicatePart,
  ensureParts,
  guardParts,
  lgpPart,
  partById,
  partGeometryRecord,
  reconcileParts,
  renamePart,
  rotatePart,
  setPartDimensions,
  setPartOptical,
  translatePart,
} from '../src/engine/parts';
import {
  SCHEMA_VERSION,
  createDefaultProject,
  migrateProject,
  validateProject,
} from '../src/engine/project';
import { buildScene } from '../src/engine/geometry';

describe('CP1 — Part model', () => {
  it('creates an independent Part for every optical body', () => {
    const project = createDefaultProject();
    const kinds = project.parts.map((p) => p.kind);
    expect(partById(project, 'part-lgp')).toBeDefined();
    expect(partById(project, 'part-led-array')).toBeDefined();
    expect(partById(project, 'part-reflector')).toBeDefined();
    for (const kind of GUARD_KINDS) expect(kinds).toContain(kind);
    // One instance Part per LED, sharing the array geometry.
    const leds = project.parts.filter((p) => p.kind === 'led');
    expect(leds).toHaveLength(project.lightSources[0].count);
    expect(leds.every((p) => p.instanceOf === 'part-led-array')).toBe(true);
    expect(new Set(leds.map((p) => p.lightSourceId)).size).toBe(leds.length);
    // Identity is unique and the project validates.
    expect(new Set(project.parts.map((p) => p.id)).size).toBe(project.parts.length);
    const validation = validateProject(project);
    expect(validation.errors).toEqual([]);
  });

  it('carries every required Part attribute', () => {
    const part = lgpPart(createDefaultProject())!;
    expect(part.id).toBe('part-lgp');
    expect(part.name).toBe('LGP');
    expect(part.geometrySource).toBe('native');
    expect(part.native?.sizeMm).toEqual({ x: 30, y: 30, z: 1.5 });
    expect(part.transform.positionMm).toBeDefined();
    expect(part.transform.rotationDeg).toBeDefined();
    expect(part.geometryRevision).toBe(1);
    expect(part.material).toBe('pmma');
    expect(part.opticalRole).toBe('dielectric');
    expect(part.opticalProperties.refractiveIndex).toBeCloseTo(1.49, 9);
    expect(part.enabled).toBe(true);
    expect(part.visible).toBe(true);
  });

  it('migrates a 1.1.0 project by deriving the Part model once', () => {
    const legacy = createDefaultProject() as unknown as Record<string, unknown>;
    legacy.schemaVersion = '1.1.0';
    delete legacy.parts;
    delete legacy.serration;
    const { project, migration } = migrateProject(legacy);
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(project.parts.length).toBeGreaterThanOrEqual(13);
    expect(migration.applied.join(' ')).toContain('CAD Parts');
  });
});

describe('CP1 — Single Geometry Source of Truth', () => {
  it('gives B-Rep, rendering mesh and intersection geometry one revision', () => {
    const project = createDefaultProject();
    const record = partGeometryRecord(project, 'part-lgp')!;
    expect(record.revision).toBe(record.brep.revision);
    expect(record.revision).toBe(record.mesh.revision);
    expect(record.revision).toBe(record.intersection.revision);
    // The scene the tracer uses points at the same Part revision.
    const scene = buildScene(project);
    const entrance = scene.surfaces.find((s) => s.id === 1)!;
    expect(entrance.geometryRevision).toBe(record.revision);
    expect(entrance.partId).toBe('part-lgp');
  });

  it('bumps one revision for a dimension change and refreshes mesh + intersection', () => {
    const project = createDefaultProject();
    const before = partGeometryRecord(project, 'part-lgp')!;
    setPartDimensions(project, 'part-lgp', { x: 30, y: 30, z: 2.5 });
    const after = partGeometryRecord(project, 'part-lgp')!;
    expect(after.revision).toBe(before.revision + 1);
    expect(after.brep.sizeMm.z).toBe(2.5);
    expect(after.mesh.revision).toBe(after.revision);
    expect(after.intersection.revision).toBe(after.revision);
    // Rendering mesh really moved: Z extent is the new thickness.
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 2; i < after.mesh.positions.length; i += 3) {
      minZ = Math.min(minZ, after.mesh.positions[i]);
      maxZ = Math.max(maxZ, after.mesh.positions[i]);
    }
    expect(maxZ - minZ).toBeCloseTo(2.5, 6);
  });

  it('does not touch the Geometry Revision when only optics change', () => {
    const project = createDefaultProject();
    const record = partGeometryRecord(project, 'part-lgp')!;
    setPartOptical(project, 'part-lgp', { refractiveIndex: 1.52, absorptionCoefficient: 0.001 });
    const after = partGeometryRecord(project, 'part-lgp')!;
    expect(after.revision).toBe(record.revision);
    expect(Array.from(after.mesh.positions.slice(0, 8))).toEqual(
      Array.from(record.mesh.positions.slice(0, 8)),
    );
  });

  it('rebuilds only the Part whose revision changed', () => {
    const project = createDefaultProject();
    const store = new PartGeometryStore();
    const first = store.sync(project);
    expect(first.rebuilt).toContain('part-lgp');
    const second = store.sync(project);
    expect(second.rebuilt).toEqual([]);
    expect(second.reused.length).toBe(project.parts.length);
    setPartDimensions(project, 'part-lgp', { x: 32, y: 30, z: 1.5 });
    const third = store.sync(project);
    expect(third.rebuilt).toEqual(['part-lgp']);
  });
});

describe('CP1 — Part CRUD', () => {
  it('creates, renames, duplicates and deletes Parts', () => {
    const project = createDefaultProject();
    const created = createPart(project, 'imported');
    expect(partById(project, created.id)).toBeDefined();
    renamePart(project, created.id, 'Imported LGP variant');
    expect(partById(project, created.id)?.name).toBe('Imported LGP variant');
    const copy = duplicatePart(project, created.id)!;
    expect(copy.id).not.toBe(created.id);
    expect(copy.geometryRevision).toBe(created.geometryRevision);
    expect(deletePart(project, created.id)).toBe(true);
    expect(partById(project, created.id)).toBeUndefined();
    // The LGP is structural and can never be deleted.
    expect(deletePart(project, 'part-lgp')).toBe(false);
  });

  it('translates and rotates a Part by bumping its revision', () => {
    const project = createDefaultProject();
    const before = partById(project, 'part-reflector')!;
    const revision = before.geometryRevision;
    translatePart(project, 'part-reflector', { x: 0, y: 0, z: -0.2 });
    expect(partById(project, 'part-reflector')!.geometryRevision).toBe(revision + 1);
    rotatePart(project, 'part-reflector', { x: 0, y: 0, z: 90 });
    expect(partById(project, 'part-reflector')!.geometryRevision).toBe(revision + 2);
  });
});

describe('CP1 — legacy mirror reconciliation', () => {
  it('pushes a legacy dimension edit into the Part and bumps it', () => {
    const project = createDefaultProject();
    const before = createDefaultProject();
    const revision = lgpPart(project)!.geometryRevision;
    project.geometry.lgp.thickness = 2;
    const report = reconcileParts(project, before);
    expect(report.legacyToParts).toContain('geometry.lgp → part-lgp');
    expect(lgpPart(project)!.native!.sizeMm.z).toBe(2);
    expect(lgpPart(project)!.geometryRevision).toBe(revision + 1);
    // The tracer scene uses the new thickness.
    expect(buildScene(project).lgp.max.z).toBeCloseTo(1, 9);
  });

  it('writes a Part dimension change back to the legacy mirror', () => {
    const project = createDefaultProject();
    const before = JSON.parse(JSON.stringify(project)) as typeof project;
    setPartDimensions(project, 'part-lgp', { x: 30, y: 30, z: 2 });
    const report = reconcileParts(project, before);
    expect(report.partsToLegacy).toContain('part-lgp → geometry.lgp');
    expect(project.geometry.lgp.thickness).toBe(2);
  });

  it('keeps a deleted Part deleted through reconciliation', () => {
    const project = createDefaultProject();
    expect(deletePart(project, 'part-guard-end')).toBe(true);
    const before = JSON.parse(JSON.stringify(project)) as typeof project;
    project.geometry.lgp.length = 31;
    reconcileParts(project, before);
    expect(partById(project, 'part-guard-end')).toBeUndefined();
  });

  it('adds an LED instance Part when the LED count grows', () => {
    const project = createDefaultProject();
    const before = JSON.parse(JSON.stringify(project)) as typeof project;
    project.lightSources[0].count = 7;
    reconcileParts(project, before);
    expect(project.parts.filter((p) => p.kind === 'led')).toHaveLength(7);
    expect(partById(project, 'part-led-7')).toBeDefined();
  });

  it('keeps one guard Part per side and follows the LGP extents', () => {
    const project = createDefaultProject();
    expect(guardParts(project)).toHaveLength(6);
    // Guards are shipped disabled so the R1 baseline is unchanged.
    expect(guardParts(project).every((g) => !g.enabled)).toBe(true);
    const before = createDefaultProject();
    project.geometry.lgp.length = 40;
    reconcileParts(project, before);
    const upper = partById(project, 'part-guard-upper')!;
    expect(upper.native!.sizeMm.x).toBe(40);
    expect(upper.transform.positionMm.x).toBe(20);
    expect(ensureParts(project)).toBe(0);
  });
});
