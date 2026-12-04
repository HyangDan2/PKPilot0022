import { GUARD_SURFACE_ID, NUMERIC, SURFACE_ID, SURFACE_LABEL } from './constants';
import type { ProjectFile } from './project';
import { activeLed, activeReflector, activeShading } from './project';
import { enabledGuardParts, guardSurface, lgpPart, partFaces, partMesh } from './parts';
import type { PartFace } from './parts';
import { buildHybridBodies } from './cad/imported';
import type { HybridBody, ImportedMeshData } from './cad/imported';
import type { Vec3 } from './types';
import { vec3 } from './vec3';
import { sceneIndex } from './sceneIndex';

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

/** Locate the B-Rep face of a Part that carries a given outward normal. */
const faceByNormal = (faces: PartFace[], axis: Vec3, sign: number): PartFace | null => {
  for (const face of faces) {
    const d = face.normal.x * axis.x + face.normal.y * axis.y + face.normal.z * axis.z;
    if (d * sign > 0.999999) return face;
  }
  return null;
};

/** Convert a Part B-Rep face into the analytical optical surface it defines. */
const surfaceFromFace = (
  face: PartFace,
  id: number,
  label: string,
  kind: SurfaceDef['kind'],
): SurfaceDef => ({
  id,
  label,
  kind,
  origin: face.origin,
  normal: face.normal,
  uAxis: face.uAxis,
  vAxis: face.vAxis,
  uMin: face.uMin,
  uMax: face.uMax,
  vMin: face.vMin,
  vMax: face.vMax,
  geometryRevision: face.revision,
  partId: face.partId,
});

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
  const surf: SurfaceDef[] = [];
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

  // ---------------------------------------------------------------------
  // LGP surfaces — derived from the LGP Part's B-Rep faces (§2.2, §2.4).
  // The same faces drive the render mesh (kern tessellation / partMesh),
  // the STEP export body and this analytical fast path, so CAD, rendering
  // and optics cannot disagree on position, normal or extent.
  // ---------------------------------------------------------------------
  const lgpFaces = lgpPartConfig?.native ? partFaces(lgpPartConfig) : [];
  const lgpRevisionMatches =
    lgpPartConfig?.native != null &&
    Math.abs(lgpPartConfig.native.sizeMm.x - L) < 1e-6 &&
    Math.abs(lgpPartConfig.native.sizeMm.y - W) < 1e-6 &&
    Math.abs(lgpPartConfig.native.sizeMm.z - T) < 1e-6;
  /**
   * A Part whose B-Rep disagrees with the project geometry is a stale record and
   * must not be traced (WO §2.5). The scene falls back to the declared box so the
   * caller sees the requested geometry; the app reconciles the Part on the next
   * mutation, which rebuilds it.
   */
  const lgpFaceList: PartFace[] = lgpRevisionMatches
    ? lgpFaces
    : [
        ...partFaces({
          id: 'part-lgp',
          geometryRevision: lgpRevision,
          native: { primitive: 'box', sizeMm: vec3(L, W, T), surface: 'planar' },
          transform: { positionMm: vec3(L / 2, 0, 0), rotationDeg: vec3(0, 0, 0) },
        } as unknown as Parameters<typeof partFaces>[0]),
      ];
  const shadingConfig = activeShading(project);
  const physicalShading = shadingConfig.mode !== 'reference' && shadingConfig.length > 0;
  const topStart = physicalShading ? Math.min(shadingConfig.length, L) : 0;

  const pushFace = (
    faces: PartFace[],
    axis: Vec3,
    sign: number,
    id: number,
    label: string,
    kind: SurfaceDef['kind'],
  ): SurfaceDef | null => {
    const face = faceByNormal(faces, axis, sign);
    if (!face) return null;
    const surface = surfaceFromFace(face, id, label, kind);
    surf.push(surface);
    return surface;
  };

  const axisX = vec3(1, 0, 0);
  const axisY = vec3(0, 1, 0);
  const axisZ = vec3(0, 0, 1);

  // 1 — entrance face (outward normal −X, at the minimum X of the B-Rep)
  pushFace(lgpFaceList, axisX, -1, SURFACE_ID.LGP_ENTRANCE, SURFACE_LABEL[SURFACE_ID.LGP_ENTRANCE], 'lgp');
  // 2 — exit end (outward normal +X)
  pushFace(lgpFaceList, axisX, 1, SURFACE_ID.LGP_EXIT, SURFACE_LABEL[SURFACE_ID.LGP_EXIT], 'lgp');
  // 3 — top face (outward +Z), masked by a physical shading boundary: the part
  // of the face below the shading length leaves the analytical surface.
  const topFace = pushFace(
    lgpFaceList,
    axisZ,
    1,
    SURFACE_ID.LGP_TOP,
    SURFACE_LABEL[SURFACE_ID.LGP_TOP],
    'lgp',
  );
  if (topFace && topStart > 0) {
    const uCut = (topStart - topFace.origin.x) * topFace.uAxis.x;
    if (topFace.uAxis.x >= 0) topFace.uMin = Math.max(topFace.uMin, uCut);
    else topFace.uMax = Math.min(topFace.uMax, uCut);
  }
  // 4 — bottom face (outward −Z)
  pushFace(lgpFaceList, axisZ, -1, SURFACE_ID.LGP_BOTTOM, SURFACE_LABEL[SURFACE_ID.LGP_BOTTOM], 'lgp');
  // 5, 6 — the two side faces (outward ±Y)
  pushFace(lgpFaceList, axisY, 1, SURFACE_ID.LGP_SIDE_POS_Y, SURFACE_LABEL[SURFACE_ID.LGP_SIDE_POS_Y], 'lgp');
  pushFace(lgpFaceList, axisY, -1, SURFACE_ID.LGP_SIDE_NEG_Y, SURFACE_LABEL[SURFACE_ID.LGP_SIDE_NEG_Y], 'lgp');

  // 7 — reflector plane below the LGP: the top face of the Reflector Part
  const reflConfig = activeReflector(project);
  let reflector: Scene['reflector'] = null;
  if (reflConfig.enabled && reflConfig.reflectance > 0) {
    const reflFaces = reflectorPart?.native ? partFaces(reflectorPart) : [];
    const reflTop = faceByNormal(reflFaces, axisZ, 1);
    // Use the B-Rep face only while it agrees with the project reflector block;
    // a legacy edit that has not been reconciled yet keeps the declared plane
    // (and the app reconciles the Part on the next mutation).
    const consistent =
      reflTop != null &&
      Math.abs(reflTop.uMax - reflTop.uMin - reflConfig.length) < 1e-6 &&
      Math.abs(reflTop.origin.x - reflTop.uMin + reflConfig.extension) < 1e-6 &&
      Math.abs(reflTop.origin.z - (-ht - Math.max(reflConfig.airGap, 1e-5))) < 1e-6;
    let surface: SurfaceDef | null = null;
    if (reflTop && consistent) {
      surface = surfaceFromFace(
        reflTop,
        SURFACE_ID.REFLECTOR,
        SURFACE_LABEL[SURFACE_ID.REFLECTOR],
        'reflector',
      );
      surf.push(surface);
    }
    const gap = Math.max(reflConfig.airGap, 1e-5);
    const z = surface ? surface.origin.z : -ht - gap;
    const xMin = surface ? surface.origin.x + surface.uMin : -reflConfig.extension;
    const xMax = surface ? surface.origin.x + surface.uMax : -reflConfig.extension + reflConfig.length;
    const yMax = surface ? surface.vMax : reflConfig.width / 2;
    const yMin = surface ? surface.vMin : -reflConfig.width / 2;
    reflector = { z, xMin, xMax, yMin, yMax };
    if (!surface) {
      surf.push({
        id: SURFACE_ID.REFLECTOR,
        label: SURFACE_LABEL[SURFACE_ID.REFLECTOR],
        kind: 'reflector',
        origin: vec3(0, 0, z),
        normal: vec3(0, 0, 1),
        uAxis: axisX,
        vAxis: axisY,
        uMin: xMin,
        uMax: xMax,
        vMin: yMin,
        vMax: yMax,
        geometryRevision: reflectorRevision,
        partId: 'part-reflector',
      });
    }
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
      uAxis: axisX,
      vAxis: axisY,
      uMin: 0,
      uMax: xMax,
      vMin: -hw,
      vMax: hw,
      geometryRevision: lgpRevision,
      partId: 'part-lgp',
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
  // The optical surface is the inner B-Rep face of the Guard Part (§3.2), and
  // the scene bound comes from the same Part mesh the viewport draws.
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
    const mesh = partMesh(part);
    if (mesh.positions.length > 0) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity;
      let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i];
        const y = mesh.positions[i + 1];
        const z = mesh.positions[i + 2];
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (z < z0) z0 = z;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
        if (z > z1) z1 = z;
      }
      guardBounds.push(vec3(x0, y0, z0), vec3(x1, y1, z1));
    } else {
      guardBounds.push(
        vec3(plane.origin.x - Math.abs(plane.uAxis.x) * plane.uMax, plane.origin.y - Math.abs(plane.vAxis.y) * plane.vMax, plane.origin.z),
        vec3(plane.origin.x + Math.abs(plane.uAxis.x) * plane.uMax, plane.origin.y + Math.abs(plane.vAxis.y) * plane.vMax, plane.origin.z),
      );
    }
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
        geometryRevision: s.geometryRevision ?? lgpRevision,
        partId: s.partId ?? 'part-lgp',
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

/**
 * Nearest surface hit for a ray, excluding hits closer than `minT`.
 *
 * Implemented on the allocation-free SceneIndex (WO-R2-POC-CORRECTION §5.6): the
 * LGP faces are solved as one slab test and no temporary object is created per
 * surface. The returned Hit is built only once, for the winning surface.
 */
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
  const index = sceneIndex(scene);
  const hit = index.nearest(ox, oy, oz, dx, dy, dz, minT);
  if (hit < 0) return null;
  const t = index.hitT;
  return {
    t,
    surface: scene.surfaces[hit],
    point: vec3(ox + dx * t, oy + dy * t, oz + dz * t),
  };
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
