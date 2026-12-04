/**
 * WO-R2-POC-CAD / CP5 — Optical Object Assignment and the GEISLI Hybrid
 * Mesh/BVH Intersection Engine.
 *
 * The imported light guide is built here as a plain 12-triangle box mesh, so the
 * hybrid solver is compared with the analytical solver on identical geometry
 * without any kernel dependency in this file.
 */
import { describe, expect, it } from 'vitest';
import { TriangleBvh } from '../src/engine/cad/hybrid';
import type { TriangleMesh } from '../src/engine/cad/hybrid';
import { buildHybridBodies } from '../src/engine/cad/imported';
import type { ImportedMeshData } from '../src/engine/cad/imported';
import { createDefaultProject } from '../src/engine/project';
import { lgpPart } from '../src/engine/parts';
import { createEmissionPlan } from '../src/engine/emission';
import { traceRays } from '../src/engine/tracer';
import { effectiveSerration } from '../src/engine/serration';
import { vec3 } from '../src/engine/vec3';
import type { ProjectFile } from '../src/engine/project';

type V = { x: number; y: number; z: number };

/** Outward-normal box mesh (12 triangles) centred at `centre`. */
function boxMesh(size: V, centre: V): TriangleMesh {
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
    const [a, b, c, d] = face.quad.map((p) => ({ x: p.x + centre.x, y: p.y + centre.y, z: p.z + centre.z }));
    for (const tri of [[a, b, c], [a, c, d]]) {
      const e1 = { x: tri[1].x - tri[0].x, y: tri[1].y - tri[0].y, z: tri[1].z - tri[0].z };
      const e2 = { x: tri[2].x - tri[0].x, y: tri[2].y - tri[0].y, z: tri[2].z - tri[0].z };
      let n = { x: e1.y * e2.z - e1.z * e2.y, y: e1.z * e2.x - e1.x * e2.z, z: e1.x * e2.y - e1.y * e2.x };
      const len = Math.hypot(n.x, n.y, n.z) || 1;
      n = { x: n.x / len, y: n.y / len, z: n.z / len };
      if (n.x * face.normal.x + n.y * face.normal.y + n.z * face.normal.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
      // Hybrid BVH contract: one normal / one faceId per triangle.
      for (const p of tri) positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      faceIds.push(index);
    }
  });
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), faceIds: new Uint32Array(faceIds) };
}

function importedLgpProject(options: { role?: boolean } = {}): { project: ProjectFile; mesh: ImportedMeshData } {
  const project = createDefaultProject();
  const lgp = lgpPart(project)!;
  const size = { x: 30, y: 30, z: 1.5 };
  const centre = { x: 15, y: 0, z: 0 };
  const mesh = boxMesh(size, centre);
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
      size,
    },
    sourceUnit: 'mm',
  };
  lgp.transform.positionMm = vec3(centre.x, centre.y, centre.z);
  lgp.geometryRevision = 2;
  lgp.opticalRole = options.role === false ? 'non-optical' : 'dielectric';
  lgp.opticalProperties = { refractiveIndex: 1.49, absorptionCoefficient: 0.0005 };
  const faceInfo = Array.from({ length: 6 }, (_, i) => ({
    faceId: `f${i + 1}`,
    index: i,
    triangles: 2,
    areaMm2: i < 2 ? 45 : i < 4 ? 45 : 900,
    centroidMm: vec3(0, 0, 0),
    normalMm: vec3(
      i === 0 ? -1 : i === 1 ? 1 : 0,
      i === 2 ? -1 : i === 3 ? 1 : 0,
      i === 4 ? -1 : i === 5 ? 1 : 0,
    ),
  }));
  const data: ImportedMeshData = {
    partId: lgp.id,
    revision: lgp.geometryRevision,
    positions: Array.from(mesh.positions),
    normals: Array.from(mesh.normals),
    faceIds: Array.from(mesh.faceIds),
    faceInfo,
    sourceHash: lgp.cad.hash,
    bodyId: lgp.cad.bodyId,
  };
  return { project, mesh: data };
}

describe('CP5 — BVH intersection solver', () => {
  it('finds the nearest triangle and respects the rectangle bounds', () => {
    const mesh = boxMesh({ x: 30, y: 30, z: 1.5 }, { x: 15, y: 0, z: 0 });
    const bvh = new TriangleBvh(mesh);
    expect(bvh.stats.triangles).toBe(12);
    const hit = bvh.intersect(-5, 0.2, 0.1, 1, 0, 0);
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(5, 6);
    expect(hit!.normal.x).toBeCloseTo(-1, 6);
    // Misses beside the body.
    expect(bvh.intersect(-5, 20, 0.1, 1, 0, 0)).toBeNull();
    expect(bvh.intersect(-5, 0.2, 3, 1, 0, 0)).toBeNull();
    // A ray leaving from inside returns the far face only when it crosses it.
    const fromInside = bvh.intersect(15, 0, 0, 1, 0, 0);
    expect(Math.abs(fromInside!.t - 15)).toBeLessThan(1e-6);
    expect(fromInside!.normal.x).toBeCloseTo(1, 6);
  });
});

describe('CP5 — imported CAD body optics', () => {
  const trapezoid = (n: number) => createEmissionPlan(createDefaultProject(), { rayCount: n, seed: 20261202 });

  it('matches the analytical LGP solution on identical geometry', () => {
    const native = createDefaultProject();
    const imported = importedLgpProject();
    const rays = trapezoid(2000);
    const a = traceRays(native, rays).result.energy;
    const b = traceRays(imported.project, rays, {}, { [imported.project.parts[0].id]: imported.mesh }).result.energy;
    expect(b.coupledPower).toBeCloseTo(a.coupledPower, 4);
    expect(b.topLeakage).toBeCloseTo(a.topLeakage, 3);
    expect(b.bottomLeakage).toBeCloseTo(a.bottomLeakage, 3);
    expect(b.sideLeakage).toBeCloseTo(a.sideLeakage, 2);
    expect(b.relativeError).toBeLessThan(1e-10);
    expect(b.entrance.transmitted).toBeCloseTo(a.entrance.transmitted, 4);
  });

  it('excludes an imported body without an Optical Role instead of guessing optics', () => {
    const { project, mesh } = importedLgpProject({ role: false });
    const scene = buildHybridBodies(project, { [project.parts[0].id]: mesh });
    expect(scene.bodies).toHaveLength(0);
    expect(scene.excluded[0].reason).toMatch(/no Optical Role/);
  });

  it('applies a per-Face absorber role (Face overrides the Body role)', () => {
    const { project, mesh } = importedLgpProject();
    const lgp = lgpPart(project)!;
    lgp.faceRoles = [{ faceId: 'f2', role: 'absorber' }]; // +X exit face
    const rays = trapezoid(2000);
    const absorbed = traceRays(project, rays, {}, { [lgp.id]: mesh }).result.energy.absorbed;
    const base = traceRays(createDefaultProject(), rays).result.energy.absorbed;
    expect(absorbed).toBeGreaterThan(base + 1);
  });

  it('disables the equivalent serration when the imported entrance is a physical surface', () => {
    const { project, mesh } = importedLgpProject();
    const lgp = lgpPart(project)!;
    project.serration.enabled = true;
    lgp.faceRoles = [{ faceId: 'f1', role: 'dielectric', surface: 'serration' }];
    const state = effectiveSerration(project);
    expect(state.active).toBe(false);
    expect(state.reason).toMatch(/physical serration/);
    // The face role is what the hybrid solver uses; nothing double counts it.
    const bodies = buildHybridBodies(project, { [lgp.id]: mesh });
    expect(bodies.bodies[0].triSurface[0]).toBe(1);
  });

  it('emits from an imported LED Emitter Face with power-proportional ray split', () => {
    const project = createDefaultProject();
    project.parts.push({
      id: 'part-emitter',
      name: 'Emitter Face',
      kind: 'imported',
      geometrySource: 'imported',
      cad: {
        sourceFile: 'emitter.step',
        bodyId: 'emitter-b1',
        units: 'mm',
        hash: 'emitterhash',
        faceMapping: 'unavailable',
        faces: 1,
        bboxMm: { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 1, z: 1 }, size: { x: 2, y: 2, z: 2 } },
        sourceUnit: 'mm',
      },
      transform: { positionMm: vec3(-1, 0, 0), rotationDeg: vec3(0, 0, 0) },
      geometryRevision: 1,
      material: 'custom',
      opticalRole: 'led-emitter',
      opticalProperties: {},
      enabled: true,
      visible: true,
      emitters: [
        {
          faceId: 'f1',
          enabled: true,
          powerW: 5,
          origin: vec3(-1, 0, 0),
          direction: vec3(1, 0, 0),
          uAxis: vec3(0, 1, 0),
          vAxis: vec3(0, 0, 1),
          uSizeMm: 2,
          vSizeMm: 1,
          halfAngleDeg: 60,
        },
      ],
    });
    const plan = createEmissionPlan(project, { rayCount: 1000, seed: 7 });
    const ledCount = project.lightSources[0].count;
    const emitterRays = plan.filter((r) => r.sourceId >= ledCount);
    expect(emitterRays.length).toBeGreaterThan(30);
    const totalPower = plan.reduce((sum, r) => sum + r.power, 0);
    // LED 5 × 1 W + emitter 5 W = 10 W, whatever the ray split.
    expect(totalPower).toBeCloseTo(10, 6);
  });
});
