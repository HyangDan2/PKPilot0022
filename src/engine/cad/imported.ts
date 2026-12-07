/**
 * R2 CP5 (§7, §8) — Imported CAD Body → Optical Object.
 *
 * A tessellated imported Body becomes a Hybrid intersection candidate only when
 * it carries an Optical Role. A Body (or Face) with no optical assignment is
 * **excluded** from the simulation and reported as a warning: GEISLI never
 * invents a refractive index or a reflectance for imported geometry.
 */
import type { OpticalRole, PartConfig, PartSurfaceModel } from '../parts';
import type { ProjectFile } from '../project';
import type { Vec3 } from '../types';
import { TriangleBvh } from './hybrid';
import type { TriangleMesh } from './hybrid';
import { SURFACE_ID } from '../constants';

/** Metadata of one B-Rep face of an imported body (from the CAD worker). */
export interface CadFaceInfo {
  faceId: string;
  /** Kernel face index inside the body (TopExp_Explorer order). */
  index: number;
  triangles: number;
  areaMm2: number;
  centroidMm: Vec3;
  /** Area-weighted outward normal of the face (unit). */
  normalMm: Vec3;
}

/** World-space tessellation of one imported Part, tagged with its revision. */
export interface ImportedMeshData {
  partId: string;
  revision: number;
  positions: number[];
  normals: number[];
  faceIds: number[];
  faceInfo: CadFaceInfo[];
  sourceHash: string;
  bodyId: string;
}

export const ROLE_CODE: Record<OpticalRole, number> = {
  'non-optical': 0,
  dielectric: 1,
  reflector: 2,
  absorber: 3,
  guard: 4,
  'led-emitter': 5,
};

export const SURFACE_CODE: Record<PartSurfaceModel, number> = {
  planar: 0,
  serration: 1,
  lenticular: 2,
};

export interface HybridBody {
  partId: string;
  label: string;
  /** Dynamic surface id used by the render buffer / Ray Inspector. */
  surfaceId: number;
  role: OpticalRole;
  roleCode: number;
  mesh: TriangleMesh;
  bvh: TriangleBvh;
  /** Per-triangle Optical Role code (Body role unless a Face overrides it). */
  triRole: Uint8Array;
  /** Per-triangle physical surface model of the owning Face. */
  triSurface: Uint8Array;
  /** 0 = the triangle is a non-optical Face and must not interact. */
  triActive: Uint8Array;
  refractiveIndex: number;
  absorptionCoefficient: number;
  reflectance: number;
  diffuseRatio: number;
  absorptance: number;
  /** True when this body is the light guide (kind === 'lgp'). */
  waveguide: boolean;
  /** Faces that act as the waveguide entrance (outward −X at the minimum X). */
  entranceFaceIndices: Set<number>;
  faceInfo: CadFaceInfo[];
}

export interface HybridBodySet {
  bodies: HybridBody[];
  /** Imported Parts that were left out of the simulation, with the reason. */
  excluded: Array<{ partId: string; name: string; reason: string }>;
  /** Imported Parts that carry geometry but no mesh was supplied. */
  missingMesh: Array<{ partId: string; name: string }>;
}

export const IMPORTED_SURFACE_BASE = 1000;

const bvhCache = new Map<string, TriangleBvh>();

export function hybridMeshFrom(data: ImportedMeshData): TriangleMesh {
  return {
    positions: data.positions instanceof Float32Array ? data.positions : new Float32Array(data.positions),
    normals: data.normals instanceof Float32Array ? data.normals : new Float32Array(data.normals),
    faceIds: data.faceIds instanceof Uint32Array ? data.faceIds : new Uint32Array(data.faceIds),
  };
}

const roleForFace = (part: PartConfig, faceId: string): OpticalRole | null => {
  const assignment = part.faceRoles?.find((f) => f.faceId === faceId);
  return assignment ? assignment.role : null;
};

const surfaceForFace = (part: PartConfig, faceId: string): PartSurfaceModel | null => {
  const assignment = part.faceRoles?.find((f) => f.faceId === faceId);
  return assignment?.surface ?? null;
};

/**
 * Build the hybrid candidate set of a project.
 *
 * `meshes` is keyed by Part ID. A stale mesh (different Geometry Revision) is
 * ignored, so a moved/resized Part can never be traced with its old triangles.
 */
export function buildHybridBodies(
  project: ProjectFile,
  meshes: Record<string, ImportedMeshData | undefined>,
  options: { bvhCache?: boolean } = {},
): HybridBodySet {
  const bodies: HybridBody[] = [];
  const excluded: HybridBodySet['excluded'] = [];
  const missingMesh: HybridBodySet['missingMesh'] = [];
  let slot = 0;
  for (const part of project.parts) {
    if (part.geometrySource !== 'imported' || !part.cad) continue;
    if (!part.enabled) {
      excluded.push({ partId: part.id, name: part.name, reason: 'Part is switched OFF' });
      continue;
    }
    const role = part.opticalRole;
    if (role === 'non-optical') {
      excluded.push({
        partId: part.id,
        name: part.name,
        reason: 'no Optical Role assigned — imported body excluded (no default index/reflectance is applied)',
      });
      continue;
    }
    if (role === 'led-emitter') {
      excluded.push({ partId: part.id, name: part.name, reason: 'LED Emitter is an emission body, not an intersection target' });
      continue;
    }
    const data = meshes[part.id];
    if (!data || data.revision !== part.geometryRevision) {
      missingMesh.push({ partId: part.id, name: part.name });
      continue;
    }
    const mesh = hybridMeshFrom(data);
    const key = `${part.id}:${part.geometryRevision}`;
    let bvh = options.bvhCache === false ? undefined : bvhCache.get(key);
    if (!bvh) {
      bvh = new TriangleBvh(mesh);
      if (options.bvhCache !== false) bvhCache.set(key, bvh);
    }
    const triangles = mesh.positions.length / 9;
    const triRole = new Uint8Array(triangles).fill(ROLE_CODE[role]);
    const triSurface = new Uint8Array(triangles);
    const triActive = new Uint8Array(triangles).fill(1);
    const faceById = new Map(data.faceInfo.map((f) => [f.faceId, f.index]));
    for (let tri = 0; tri < triangles; tri += 1) {
      const faceIndex = mesh.faceIds[tri];
      const face = data.faceInfo[faceIndex];
      if (!face) continue;
      const override = roleForFace(part, face.faceId);
      if (override) {
        triRole[tri] = ROLE_CODE[override];
        if (override === 'non-optical') triActive[tri] = 0;
      }
      const surface = surfaceForFace(part, face.faceId);
      if (surface) triSurface[tri] = SURFACE_CODE[surface];
    }
    const props = part.opticalProperties;
    // The waveguide entrance is the −X face at the minimum X of the body. It is
    // detected once from the B-Rep faces so couplant bookkeeping is not applied
    // to light re-entering through a top/side/far face (WO §5 entrance semantics).
    const entranceFaceIndices = new Set<number>();
    if (part.kind === 'lgp') {
      const negativeX = data.faceInfo.filter((f) => f.normalMm.x < -0.9);
      const pool = negativeX.length > 0 ? negativeX : data.faceInfo;
      const minX = Math.min(...pool.map((f) => f.centroidMm.x));
      for (const face of pool) {
        if (Math.abs(face.centroidMm.x - minX) < 1e-3) entranceFaceIndices.add(face.index);
      }
    }
    bodies.push({
      partId: part.id,
      label: part.name,
      surfaceId: IMPORTED_SURFACE_BASE + slot,
      role,
      roleCode: ROLE_CODE[role],
      mesh,
      bvh,
      triRole,
      triSurface,
      triActive,
      refractiveIndex: props.refractiveIndex ?? 1.49,
      absorptionCoefficient: props.absorptionCoefficient ?? 0,
      reflectance: props.reflectance ?? 0.98,
      diffuseRatio: props.diffuseRatio ?? 0,
      absorptance: props.absorptance ?? 0,
      waveguide: part.kind === 'lgp',
      entranceFaceIndices,
      faceInfo: data.faceInfo,
    });
    slot += 1;
    void faceById;
  }
  return { bodies, excluded, missingMesh };
}

export function clearBvhCache(partId?: string): void {
  if (!partId) {
    bvhCache.clear();
    return;
  }
  for (const key of [...bvhCache.keys()]) if (key.startsWith(`${partId}:`)) bvhCache.delete(key);
}

/** Dynamic label of an imported surface (Ray Inspector / diagnostics). */
export function importedSurfaceLabel(bodies: HybridBody[], surfaceId: number): string | null {
  const body = bodies.find((b) => b.surfaceId === surfaceId);
  return body ? `${body.label} (CAD)` : null;
}

export const isImportedSurfaceId = (id: number): boolean => id >= IMPORTED_SURFACE_BASE;

/** Surface kind used for ray classification of an imported waveguide exit. */
export function importedExitSurface(body: HybridBody, normal: Vec3): number {
  if (body.waveguide) {
    if (normal.z > 0.7) return SURFACE_ID.LGP_TOP;
    if (normal.z < -0.7) return SURFACE_ID.LGP_BOTTOM;
  }
  return body.surfaceId;
}
