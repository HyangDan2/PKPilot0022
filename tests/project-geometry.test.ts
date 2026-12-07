import { describe, expect, it } from 'vitest';
import { buildScene, ledCenter } from '../src/engine/geometry';
import { SURFACE_ID } from '../src/engine/constants';
import {
  activeLed,
  activeReflector,
  createDefaultProject,
  parseProject,
  validateProject,
} from '../src/engine/project';
import { createEmissionPlan } from '../src/engine/emission';
import { traceRays } from '../src/engine/tracer';

describe('WO-01 geometry kernel', () => {
  it('registers unique surface IDs on every LGP face', () => {
    const scene = buildScene(createDefaultProject());
    const ids = scene.surfaces.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      SURFACE_ID.LGP_ENTRANCE,
      SURFACE_ID.LGP_EXIT,
      SURFACE_ID.LGP_TOP,
      SURFACE_ID.LGP_BOTTOM,
      SURFACE_ID.LGP_SIDE_POS_Y,
      SURFACE_ID.LGP_SIDE_NEG_Y,
      SURFACE_ID.REFLECTOR,
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('places the LGP entrance at X = 0 and the LEDs at X < 0', () => {
    const project = createDefaultProject();
    const scene = buildScene(project);
    expect(scene.lgp.min.x).toBe(0);
    expect(scene.lgp.max.x).toBe(30);
    for (let i = 0; i < 5; i++) expect(ledCenter(project, i).x).toBeCloseTo(-0.2, 12);
  });

  it('spreads 5 LEDs at 5 mm pitch centred on Y = 0', () => {
    const project = createDefaultProject();
    const ys = [0, 1, 2, 3, 4].map((i) => ledCenter(project, i).y);
    expect(ys).toEqual([-10, -5, 0, 5, 10]);
  });

  it('puts the reflector one air gap below the LGP bottom face', () => {
    const project = createDefaultProject();
    const scene = buildScene(project);
    expect(scene.reflector).not.toBeNull();
    expect(scene.reflector!.z).toBeCloseTo(-0.75 - 0.05, 12);
  });

  it('Reference shading mode never changes ray propagation surfaces', () => {
    const project = createDefaultProject();
    project.shading.mode = 'reference';
    const scene = buildScene(project);
    expect(scene.surfaces.some((s) => s.id === SURFACE_ID.SHADING_ABSORBER)).toBe(false);
    // The top face is the LGP Part's B-Rep face: its origin is the face centre,
    // so the exposed span is read in world space (origin + extent).
    const top = scene.surfaces.find((s) => s.id === SURFACE_ID.LGP_TOP)!;
    expect(top.origin.x + top.uMin).toBeCloseTo(0, 9);
    expect(top.origin.x + top.uMax).toBeCloseTo(project.geometry.lgp.length, 9);
  });

  it('Physical shading mode masks the top face and adds an absorber', () => {
    const project = createDefaultProject();
    project.shading.mode = 'absorbing';
    project.shading.length = 6;
    const scene = buildScene(project);
    const top = scene.surfaces.find((s) => s.id === SURFACE_ID.LGP_TOP)!;
    expect(top.origin.x + top.uMin).toBeCloseTo(6, 9);
    expect(top.origin.x + top.uMax).toBeCloseTo(project.geometry.lgp.length, 9);
    expect(scene.surfaces.some((s) => s.id === SURFACE_ID.SHADING_ABSORBER)).toBe(true);
  });

  it('absorbs light under a physical shading boundary', () => {
    const project = createDefaultProject();
    project.shading.mode = 'absorbing';
    project.shading.length = 25;
    const rays = createEmissionPlan(project, { rayCount: 400, seed: 9 });
    const { result } = traceRays(project, rays);
    expect(result.energy.absorbed).toBeGreaterThan(0);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
  });

  it('extends the reflector towards the LEDs independently of the LGP', () => {
    const project = createDefaultProject();
    const reflector = activeReflector(project);
    reflector.extension = 4;
    reflector.length = 36;
    const scene = buildScene(project);
    expect(scene.reflector!.xMin).toBeCloseTo(-4, 12);
    expect(scene.reflector!.xMax).toBeCloseTo(32, 12);
  });
});

describe('P0 project schema', () => {
  it('matches the section 16 default demo project exactly', () => {
    const p = createDefaultProject();
    expect(p.geometry.lgp).toEqual({ length: 30, width: 30, thickness: 1.5 });
    expect(p.materials.lgp.refractiveIndex).toBe(1.49);
    const led = activeLed(p);
    expect(led.count).toBe(5);
    expect(led.pitch).toBe(5);
    expect(led.emittingWidth).toBe(2);
    expect(led.emittingHeight).toBe(1);
    expect(led.gap).toBe(0.2);
    expect(led.offsetZ).toBe(0);
    expect(led.distribution.kind).toBe('lambertian');
    const r = activeReflector(p);
    expect(r.airGap).toBe(0.05);
    expect(r.reflectance).toBe(0.98);
    expect(p.shading.length).toBe(2);
    expect(p.simulation.rayCount).toBe(10000);
    expect(p.schemaVersion).toBe('1.3.0');
    expect(p.parts.length).toBeGreaterThanOrEqual(1);
    expect(p.parts.find((part) => part.kind === 'lgp')?.id).toBe('part-lgp');
    expect(p.metadata.engine).toBe('GEISLI Engine v2.0');
  });

  it('validates the demo project without errors or warnings', () => {
    const v = validateProject(createDefaultProject());
    expect(v.errors).toEqual([]);
    expect(v.valid).toBe(true);
  });

  it('rejects invalid geometry, material and source values', () => {
    const p = createDefaultProject();
    p.geometry.lgp.length = 0;
    p.materials.lgp.refractiveIndex = 0.5;
    p.lightSources[0].count = 0;
    p.reflectors[0].reflectance = 1.4;
    p.simulation.maxBounces = 0;
    const v = validateProject(p);
    expect(v.valid).toBe(false);
    expect(v.errors.length).toBeGreaterThanOrEqual(5);
  });

  it('reports an unsupported schema version', () => {
    const p = createDefaultProject();
    p.schemaVersion = '2.0.0';
    expect(validateProject(p).errors[0]).toMatch(/Unsupported schemaVersion/);
  });

  it('round-trips through JSON export/import', () => {
    const p = createDefaultProject();
    const text = JSON.stringify(p);
    const { project, validation } = parseProject(text);
    expect(validation.valid).toBe(true);
    expect(project.geometry.lgp.length).toBe(30);
    expect(project.lightSources[0].count).toBe(5);
  });

  it('falls back to the demo baseline for broken JSON', () => {
    const { project, validation } = parseProject('{ not json');
    expect(validation.valid).toBe(false);
    expect(project.geometry.lgp.thickness).toBe(1.5);
  });
});
