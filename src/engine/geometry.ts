import { GUARD_SURFACE_ID, NUMERIC, SURFACE_ID, SURFACE_LABEL } from './constants';
import type { ProjectFile } from './project';
import { activeLed, activeReflector, activeShading } from './project';
import { enabledGuardParts, guardSurface, lgpPart } from './parts';
import { buildHybridBodies } from './cad/imported';
import type { HybridBody, ImportedMeshData } from './cad/imported';
import type { Vec3 } from './types';
import { vec3 } from './vec3';

export interface SurfaceDef {
  id: number;
  label: string;
  kind: 'lgp' | 'reflector' | 'shading' | 'guard' | 'imported';
  /** A point on the plane. */
  origin: Vec3;
  /** Outward normal (unit). */
  normal: Vec3;
  /** In-plane axis u (unit). */
  uAxis: Vec3;
  vAxis: Vec3;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** Geometry Revision of the Part this surface belongs to (CP1 §2). */
  geometryRevision: number;
  /** Part that owns the surface. */
  partId?: string;
}

/** Optical guard present in the scene (CP2 §7). */
export interface GuardDef {
  partId: string;
  surfaceId: number;
  label: string;
  reflectance: number;
  diffuseRatio: number;
  absorptance: number;
}

export interface BoxBounds {
  min: Vec3;
  max: Vec3;
  center: Vec3;
}

export interface Scene {
  lgp: BoxBounds;
  surfaces: SurfaceDef[];
  reflector: { z: number; xMin: number; xMax: number; yMin: number; yMax: number } | null;
  shading: { xMin: number; xMax: number; z: number; yMin: number; yMax: number } | null;
  /** Effective top-face start along X (shading masks the top face in physical mode). */
  topFaceStartX: number;
  bounds: { min: Vec3; max: Vec3; center: Vec3; radius: number };
  /** CP2 — enabled Guards and their optical coefficients. */
  guards: GuardDef[];
  /** CP5 — imported CAD Bodies as mesh/BVH intersection candidates. */
  imported: HybridBody[];
  /** CP5 — imported Parts left out of the simulation, with the reason. */
  hybridExcluded: Array<{ partId: string; name: string; reason: string }>;
}

export interface HybridHit {
  t: number;
  body: HybridBody;
  triangle: number;
  point: Vec3;
  normal: Vec3;
}

export interface Hit {
  t: number;
  surface: SurfaceDef;
  point: Vec3;
}

/**
 * Build the optical scene from the project model. The 3D viewport consumes the
 * very same Scene, so the rendered geometry and the physics geometry cannot
 * diverge.
 */
export function buildScene(
  project: ProjectFile,
  importedMeshes: Record<string, ImportedMeshData | undefined> = {},
): Scene {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const hw = W / 2;
  const ht = T / 2;
  type SurfaceSeed = Omit<SurfaceDef, 'geometryRevision' | 'partId'>;
  const surf: SurfaceSeed[] = [];
  const lgpPartConfig = lgpPart(project);
  const lgpRevision = lgpPartConfig?.geometryRevision ?? 1;
  const reflectorPart = project.parts.find((p) => p.kind === 'reflector');
  const reflectorRevision = reflectorPart?.geometryRevision ?? 1;
  // CP4 §5 — a Part replaced by STEP geometry is traced by the hybrid solver,
  // so its analytical surfaces must leave the scene (they would double-hit at
  // the same coordinates). Shading / Reflector boundary conditions stay as they
  // describe a plane, not a Part body.
  const lgpImported = lgpPartConfig?.geometrySource === 'imported';
  const reflectorImported = reflectorPart?.geometrySource === 'imported';

  // 1 — entrance face X = 0 (outward normal -X)
  surf.push({
    id: SURFACE_ID.LGP_ENTRANCE,
    label: SURFACE_LABEL[SURFACE_ID.LGP_ENTRANCE],
    kind: 'lgp',
    origin: vec3(0, 0, 0),
    normal: vec3(-1, 0, 0),
    uAxis: vec3(0, 1, 0),
    vAxis: vec3(0, 0, 1),
    uMin: -hw,
    uMax: hw,
    vMin: -ht,
    vMax: ht,
  });

  // 2 — exit end X = L (outward normal +X)
  surf.push({
    id: SURFACE_ID.LGP_EXIT,
    label: SURFACE_LABEL[SURFACE_ID.LGP_EXIT],
    kind: 'lgp',
    origin: vec3(L, 0, 0),
    normal: vec3(1, 0, 0),
    uAxis: vec3(0, 1, 0),
    vAxis: vec3(0, 0, 1),
    uMin: -hw,
    uMax: hw,
    vMin: -ht,
    vMax: ht,
  });

  // 3 — top face Z = +T/2 (outward normal +Z); masked by a physical shading
  // boundary (absorbing / reflecting). "reference" leaves the top face intact.
  const shadingConfig = activeShading(project);
  const physicalShading = shadingConfig.mode !== 'reference' && shadingConfig.length > 0;
  const topStart = physicalShading ? Math.min(shadingConfig.length, L) : 0;
  surf.push({
    id: SURFACE_ID.LGP_TOP,
    label: SURFACE_LABEL[SURFACE_ID.LGP_TOP],
    kind: 'lgp',
    origin: vec3(0, 0, ht),
    normal: vec3(0, 0, 1),
    uAxis: vec3(1, 0, 0),
    vAxis: vec3(0, 1, 0),
    uMin: topStart,
    uMax: L,
    vMin: -hw,
    vMax: hw,
  });

  // 4 — bottom face Z = -T/2 (outward normal -Z)
  surf.push({
    id: SURFACE_ID.LGP_BOTTOM,
    label: SURFACE_LABEL[SURFACE_ID.LGP_BOTTOM],
    kind: 'lgp',
    origin: vec3(0, 0, -ht),
    normal: vec3(0, 0, -1),
    uAxis: vec3(1, 0, 0),
    vAxis: vec3(0, 1, 0),
    uMin: 0,
    uMax: L,
    vMin: -hw,
    vMax: hw,
  });

  // 5 — side +Y (outward normal +Y)
  surf.push({
    id: SURFACE_ID.LGP_SIDE_POS_Y,
    label: SURFACE_LABEL[SURFACE_ID.LGP_SIDE_POS_Y],
    kind: 'lgp',
    origin: vec3(0, hw, 0),
    normal: vec3(0, 1, 0),
    uAxis: vec3(1, 0, 0),
    vAxis: vec3(0, 0, 1),
    uMin: 0,
    uMax: L,
    vMin: -ht,
    vMax: ht,
  });

  // 6 — side -Y (outward normal -Y)
  surf.push({
    id: SURFACE_ID.LGP_SIDE_NEG_Y,
    label: SURFACE_LABEL[SURFACE_ID.LGP_SIDE_NEG_Y],
    kind: 'lgp',
    origin: vec3(0, -hw, 0),
    normal: vec3(0, -1, 0),
    uAxis: vec3(1, 0, 0),
    vAxis: vec3(0, 0, 1),
    uMin: 0,
    uMax: L,
    vMin: -ht,
    vMax: ht,
  });

  // 7 — reflector plane below the LGP
  const reflConfig = activeReflector(project);
  let reflector: Scene['reflector'] = null;
  if (reflConfig.enabled && reflConfig.reflectance > 0) {
    const gap = Math.max(reflConfig.airGap, 1e-5);
    const z = -ht - gap;
    const xMin = -reflConfig.extension;
    const xMax = -reflConfig.extension + reflConfig.length;
    const yMax = reflConfig.width / 2;
    reflector = { z, xMin, xMax, yMin: -yMax, yMax };
    surf.push({
      id: SURFACE_ID.REFLECTOR,
      label: SURFACE_LABEL[SURFACE_ID.REFLECTOR],
      kind: 'reflector',
      origin: vec3(0, 0, z),
      normal: vec3(0, 0, 1),
      uAxis: vec3(1, 0, 0),
      vAxis: vec3(0, 1, 0),
      uMin: xMin,
      uMax: xMax,
      vMin: -yMax,
      vMax: yMax,
    });
  }

  // 8 — physical shading boundary over the top face, X in [0, Ls]
  let shading: Scene['shading'] = null;
  if (physicalShading) {
    const xMax = Math.min(shadingConfig.length, L);
    shading = { xMin: 0, xMax, z: ht, yMin: -hw, yMax: hw };
    surf.push({
      id: SURFACE_ID.SHADING_ABSORBER,
      label: SURFACE_LABEL[SURFACE_ID.SHADING_ABSORBER],
      kind: 'shading',
      origin: vec3(0, 0, ht),
      normal: vec3(0, 0, 1),
      uAxis: vec3(1, 0, 0),
      vAxis: vec3(0, 1, 0),
      uMin: 0,
      uMax: xMax,
      vMin: -hw,
      vMax: hw,
    });
  }

  const led = activeLed(project);
  const ledX = -(led.gap + Math.max(0, led.offsetX));
  const minX = Math.min(-reflConfig.extension - 1, ledX - led.emittingHeight, 0);
  const maxX = Math.max(L, reflector ? reflector.xMax : L);
  const yExtent = Math.max(W / 2, reflConfig.width / 2, (led.count * led.pitch) / 2 + led.emittingWidth / 2);
  const zMin = Math.min(-ht - (reflConfig.enabled ? reflConfig.airGap : 0), -ht);
  const zMax = Math.max(ht, ht);

  // CP2 — Optical Guards (§7). Only enabled Guards enter the optical scene;
  // a disabled Guard is absent from both the renderer and the intersection solver.
  const guards: GuardDef[] = [];
  const guardSurfaces: SurfaceDef[] = [];
  const guardBounds: Vec3[] = [];
  for (const part of enabledGuardParts(project)) {
    const plane = guardSurface(part);
    const surfaceId = GUARD_SURFACE_ID[part.kind];
    if (!plane || surfaceId == null) continue;
    const props = part.opticalProperties;
    const reflectance = Math.max(0, Math.min(1, props.reflectance ?? 0.85));
    const diffuseRatio = Math.max(0, Math.min(1, props.diffuseRatio ?? 0));
    guards.push({
      partId: part.id,
      surfaceId,
      label: part.name,
      reflectance,
      diffuseRatio,
      absorptance: Math.max(0, 1 - reflectance),
    });
    guardSurfaces.push({
      id: surfaceId,
      label: part.name,
      kind: 'guard',
      ...plane,
      geometryRevision: part.geometryRevision,
      partId: part.id,
    });
    guardBounds.push(
      vec3(plane.origin.x - Math.abs(plane.uAxis.x) * plane.uMax, plane.origin.y - Math.abs(plane.vAxis.y) * plane.vMax, plane.origin.z),
      vec3(plane.origin.x + Math.abs(plane.uAxis.x) * plane.uMax, plane.origin.y + Math.abs(plane.vAxis.y) * plane.vMax, plane.origin.z),
    );
  }

  const bmin = vec3(minX, -yExtent, zMin);
  const bmax = vec3(maxX, yExtent, zMax);  for (const g of guardBounds) {
    if (g.x < bmin.x) bmin.x = g.x;
    if (g.y < bmin.y) bmin.y = g.y;
    if (g.z < bmin.z) bmin.z = g.z;
    if (g.x > bmax.x) bmax.x = g.x;
    if (g.y > bmax.y) bmax.y = g.y;
    if (g.z > bmax.z) bmax.z = g.z;
  }
  // CP5 — imported Bodies enlarge the scene bound and the escape box.
  const hybrid = buildHybridBodies(project, importedMeshes);
  for (const body of hybrid.bodies) {
    for (let i = 0; i < body.mesh.positions.length; i += 3) {
      const x = body.mesh.positions[i];
      const y = body.mesh.positions[i + 1];
      const z = body.mesh.positions[i + 2];
      if (x < bmin.x) bmin.x = x;
      if (y < bmin.y) bmin.y = y;
      if (z < bmin.z) bmin.z = z;
      if (x > bmax.x) bmax.x = x;
      if (y > bmax.y) bmax.y = y;
      if (z > bmax.z) bmax.z = z;
    }
  }
  const center = vec3((bmin.x + bmax.x) / 2, 0, (bmin.z + bmax.z) / 2);
  const radius =
    0.5 * Math.hypot(bmax.x - bmin.x, bmax.y - bmin.y, bmax.z - bmin.z) || 20;

  const surfaces: SurfaceDef[] = [
    ...surf
      .filter((s) => !(lgpImported && s.kind === 'lgp') && !(reflectorImported && s.kind === 'reflector'))
      .map((s) => ({
      ...s,
      geometryRevision: s.id === SURFACE_ID.REFLECTOR ? reflectorRevision : lgpRevision,
      partId: s.id === SURFACE_ID.REFLECTOR ? 'part-reflector' : 'part-lgp',
    })),
    ...guardSurfaces,
  ];

  return {
    lgp: {
      min: vec3(0, -hw, -ht),
      max: vec3(L, hw, ht),
      center: vec3(L / 2, 0, 0),
    },
    surfaces,
    reflector,
    shading,
    topFaceStartX: topStart,
    bounds: { min: bmin, max: bmax, center, radius },
    guards,
    imported: hybrid.bodies,
    hybridExcluded: hybrid.excluded,
  };
}

/** Ray–plane (finite rectangle) intersection in scalar form. */
export function intersectSurface(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  s: SurfaceDef,
): Hit | null {
  const denom = dx * s.normal.x + dy * s.normal.y + dz * s.normal.z;
  if (Math.abs(denom) < NUMERIC.PARALLEL_EPS) return null;
  const t =
    ((s.origin.x - ox) * s.normal.x +
      (s.origin.y - oy) * s.normal.y +
      (s.origin.z - oz) * s.normal.z) /
    denom;
  if (!(t > NUMERIC.PARALLEL_EPS)) return null;
  const px = ox + dx * t;
  const py = oy + dy * t;
  const pz = oz + dz * t;
  const rx = px - s.origin.x;
  const ry = py - s.origin.y;
  const rz = pz - s.origin.z;
  const u = rx * s.uAxis.x + ry * s.uAxis.y + rz * s.uAxis.z;
  if (u < s.uMin || u > s.uMax) return null;
  const v = rx * s.vAxis.x + ry * s.vAxis.y + rz * s.vAxis.z;
  if (v < s.vMin || v > s.vMax) return null;
  return { t, surface: s, point: vec3(px, py, pz) };
}

/** Nearest surface hit for a ray, excluding hits closer than `minT`. */
export function intersectScene(
  scene: Scene,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minT = NUMERIC.PARALLEL_EPS,
): Hit | null {
  let best: Hit | null = null;
  const surfaces = scene.surfaces;
  for (let i = 0; i < surfaces.length; i++) {
    const h = intersectSurface(ox, oy, oz, dx, dy, dz, surfaces[i]);
    if (h && h.t > minT && (!best || h.t < best.t)) best = h;
  }
  return best;
}

/**
 * CP5 — nearest mesh/BVH hit across every imported Body. The analytical and the
 * hybrid candidates are compared by distance in the tracer; each keeps its own
 * surface description (plane vs triangle).
 */
export function intersectImported(
  scene: Scene,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minT = NUMERIC.PARALLEL_EPS,
): HybridHit | null {
  let best: HybridHit | null = null;
  for (const body of scene.imported) {
    const hit = body.bvh.intersect(ox, oy, oz, dx, dy, dz, minT, body.triActive);
    if (!hit) continue;
    if (!best || hit.t < best.t) {
      best = {
        t: hit.t,
        body,
        triangle: hit.triangle,
        point: hit.point,
        normal: hit.normal,
      };
    }
  }
  return best;
}

export function surfaceById(scene: Scene, id: number): SurfaceDef | undefined {
  return scene.surfaces.find((s) => s.id === id);
}

/** True when the point is strictly inside the LGP box. */
export function isInsideLgp(scene: Scene, p: Vec3): boolean {
  const { min, max } = scene.lgp;
  return p.x > min.x && p.x < max.x && p.y > min.y && p.y < max.y && p.z > min.z && p.z < max.z;
}

/** Centre of LED `index` on its emitting plane (mm). */
export function ledCenter(project: ProjectFile, index: number): Vec3 {
  const led = activeLed(project);
  const y = (index - (led.count - 1) / 2) * led.pitch + led.offsetY;
  return vec3(-(led.gap + Math.max(0, led.offsetX)), y, led.offsetZ);
}

/** Axis-aligned LED emitting rectangle (centre, extents) on the emitting plane. */
export function ledAperture(project: ProjectFile, index: number): {
  center: Vec3;
  width: number;
  height: number;
} {
  const led = activeLed(project);
  return {
    center: ledCenter(project, index),
    width: led.emittingWidth,
    height: led.emittingHeight,
  };
}
