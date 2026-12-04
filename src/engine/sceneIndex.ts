/**
 * WO-R2-POC-CORRECTION §5.6 — Geometry intersection acceleration.
 *
 * The analytical solver of a native BLU assembly tests a handful of planes per
 * segment. That is cheap in isolation and expensive at ~10⁶ segments, because the
 * old path allocated a `Hit`, a `Vec3` and a point object per surface test. This
 * module builds an allocation-free index over the very same `SurfaceDef`s of the
 * Scene:
 *
 *   - one flat Float64Array per geometric quantity (origin, normal, u/v axes,
 *     extents) — no object dereference inside the loop,
 *   - a per-Surface id/kind table so the tracer can branch without a map lookup,
 *   - an LGP box fast path: the six B-Rep faces of an axis-aligned light guide
 *     are solved as ONE slab test instead of six plane tests (§5.6 “CAD-derived
 *     Analytical Fast Path”),
 *   - the index is cached per Scene object, so a chunked run builds it once.
 *
 * Intersection semantics are unchanged: the nearest hit with `t > minT` whose
 * in-plane coordinates fall inside the rectangle wins, exactly as
 * `intersectScene` defined it. `intersectScene` itself is now implemented on top
 * of this index, so both solvers share one implementation.
 */
import { NUMERIC, SURFACE_ID } from './constants';
import type { Scene, SurfaceDef } from './geometry';

const EPS = NUMERIC.PARALLEL_EPS;

interface LgpBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  /** Surface id of each of the six box faces. */
  idXMin: number;
  idXMax: number;
  idYMin: number;
  idYMax: number;
  idZMin: number;
  idZMax: number;
  /** Index in `surfaces` of each face (for extents / shading masks). */
  idxXMin: number;
  idxXMax: number;
  idxYMin: number;
  idxYMax: number;
  idxZMin: number;
  idxZMax: number;
}

export class SceneIndex {
  readonly scene: Scene;
  readonly surfaces: SurfaceDef[];
  readonly count: number;
  private readonly ox: Float64Array;
  private readonly oy: Float64Array;
  private readonly oz: Float64Array;
  private readonly nx: Float64Array;
  private readonly ny: Float64Array;
  private readonly nz: Float64Array;
  private readonly uxx: Float64Array;
  private readonly uxy: Float64Array;
  private readonly uxz: Float64Array;
  private readonly vxx: Float64Array;
  private readonly vxy: Float64Array;
  private readonly vxz: Float64Array;
  private readonly uMin: Float64Array;
  private readonly uMax: Float64Array;
  private readonly vMin: Float64Array;
  private readonly vMax: Float64Array;
  /** Stable surface id per entry (same value as `surfaces[i].id`). */
  readonly ids: Int32Array;
  /** Index of the surface in `surfaces` that was hit last, or -1. */
  hitIndex = -1;
  /** Distance of the last hit. */
  hitT = Infinity;
  /** True when the LGP slab fast path is used for this scene. */
  readonly hasBox: boolean;
  private readonly box: LgpBox | null = null;
  /** Index of the shading absorber surface, or -1. */
  private readonly shadingSurfaceIndex: number;

  constructor(scene: Scene) {
    this.scene = scene;
    this.surfaces = scene.surfaces;
    this.count = scene.surfaces.length;
    const n = this.count;
    this.ox = new Float64Array(n);
    this.oy = new Float64Array(n);
    this.oz = new Float64Array(n);
    this.nx = new Float64Array(n);
    this.ny = new Float64Array(n);
    this.nz = new Float64Array(n);
    this.uxx = new Float64Array(n);
    this.uxy = new Float64Array(n);
    this.uxz = new Float64Array(n);
    this.vxx = new Float64Array(n);
    this.vxy = new Float64Array(n);
    this.vxz = new Float64Array(n);
    this.uMin = new Float64Array(n);
    this.uMax = new Float64Array(n);
    this.vMin = new Float64Array(n);
    this.vMax = new Float64Array(n);
    this.ids = new Int32Array(n);
    const indexOf = new Map<number, number>();
    for (let i = 0; i < n; i += 1) {
      const s = scene.surfaces[i];
      this.ox[i] = s.origin.x;
      this.oy[i] = s.origin.y;
      this.oz[i] = s.origin.z;
      this.nx[i] = s.normal.x;
      this.ny[i] = s.normal.y;
      this.nz[i] = s.normal.z;
      this.uxx[i] = s.uAxis.x;
      this.uxy[i] = s.uAxis.y;
      this.uxz[i] = s.uAxis.z;
      this.vxx[i] = s.vAxis.x;
      this.vxy[i] = s.vAxis.y;
      this.vxz[i] = s.vAxis.z;
      this.uMin[i] = s.uMin;
      this.uMax[i] = s.uMax;
      this.vMin[i] = s.vMin;
      this.vMax[i] = s.vMax;
      this.ids[i] = s.id;
      indexOf.set(s.id, i);
    }

    // ---- LGP box fast path -------------------------------------------------
    const idx = (id: number): number => indexOf.get(id) ?? -1;
    const required = [
      SURFACE_ID.LGP_ENTRANCE,
      SURFACE_ID.LGP_EXIT,
      SURFACE_ID.LGP_TOP,
      SURFACE_ID.LGP_BOTTOM,
      SURFACE_ID.LGP_SIDE_POS_Y,
      SURFACE_ID.LGP_SIDE_NEG_Y,
    ];
    if (required.every((id) => idx(id) >= 0)) {
      const entrance = this.surfaces[idx(SURFACE_ID.LGP_ENTRANCE)];
      const exit = this.surfaces[idx(SURFACE_ID.LGP_EXIT)];
      const top = this.surfaces[idx(SURFACE_ID.LGP_TOP)];
      const bottom = this.surfaces[idx(SURFACE_ID.LGP_BOTTOM)];
      const sidePos = this.surfaces[idx(SURFACE_ID.LGP_SIDE_POS_Y)];
      const sideNeg = this.surfaces[idx(SURFACE_ID.LGP_SIDE_NEG_Y)];
      const axisAligned =
        Math.abs(entrance.normal.x) > 0.999 &&
        Math.abs(exit.normal.x) > 0.999 &&
        Math.abs(top.normal.z) > 0.999 &&
        Math.abs(bottom.normal.z) > 0.999 &&
        Math.abs(sidePos.normal.y) > 0.999 &&
        Math.abs(sideNeg.normal.y) > 0.999;
      if (axisAligned) {
        this.box = {
          minX: entrance.origin.x,
          maxX: exit.origin.x,
          minY: sideNeg.origin.y,
          maxY: sidePos.origin.y,
          minZ: bottom.origin.z,
          maxZ: top.origin.z,
          idXMin: entrance.id,
          idXMax: exit.id,
          idYMin: sideNeg.id,
          idYMax: sidePos.id,
          idZMin: bottom.id,
          idZMax: top.id,
          idxXMin: idx(SURFACE_ID.LGP_ENTRANCE),
          idxXMax: idx(SURFACE_ID.LGP_EXIT),
          idxYMin: idx(SURFACE_ID.LGP_SIDE_NEG_Y),
          idxYMax: idx(SURFACE_ID.LGP_SIDE_POS_Y),
          idxZMin: idx(SURFACE_ID.LGP_BOTTOM),
          idxZMax: idx(SURFACE_ID.LGP_TOP),
        };
      }
    }
    this.hasBox = this.box != null;
    this.shadingSurfaceIndex = indexOf.get(SURFACE_ID.SHADING_ABSORBER) ?? -1;
  }

  /**
   * Nearest analytical hit of the ray, with the same semantics as
   * `intersectScene`. Returns the index into `surfaces`, or -1.
   * `hitT` carries the distance, `hitIndex` the same index (no allocation).
   */
  nearest(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    minT: number = EPS,
  ): number {
    let bestT = Infinity;
    let best = -1;
    const box = this.box;
    let boxFaceIndex = -1;
    let boxT = Infinity;
    if (box) {
      // ---- one slab test for the six LGP faces -----------------------------
      let tNear = -Infinity;
      let tFar = Infinity;
      let nearAxis = -1;
      let nearSign = 0;
      if (Math.abs(dx) > EPS) {
        const t1 = (box.minX - ox) / dx;
        const t2 = (box.maxX - ox) / dx;
        const lo = t1 < t2 ? t1 : t2;
        const hi = t1 < t2 ? t2 : t1;
        if (lo > tNear) {
          tNear = lo;
          nearAxis = 0;
          nearSign = dx > 0 ? -1 : 1;
        }
        if (hi < tFar) tFar = hi;
      } else if (ox < box.minX || ox > box.maxX) {
        tNear = Infinity;
      }
      if (Math.abs(dy) > EPS) {
        const t1 = (box.minY - oy) / dy;
        const t2 = (box.maxY - oy) / dy;
        const lo = t1 < t2 ? t1 : t2;
        const hi = t1 < t2 ? t2 : t1;
        if (lo > tNear) {
          tNear = lo;
          nearAxis = 1;
          nearSign = dy > 0 ? -1 : 1;
        }
        if (hi < tFar) tFar = hi;
      } else if (oy < box.minY || oy > box.maxY) {
        tNear = Infinity;
      }
      if (Math.abs(dz) > EPS) {
        const t1 = (box.minZ - oz) / dz;
        const t2 = (box.maxZ - oz) / dz;
        const lo = t1 < t2 ? t1 : t2;
        const hi = t1 < t2 ? t2 : t1;
        if (lo > tNear) {
          tNear = lo;
          nearAxis = 2;
          nearSign = dz > 0 ? -1 : 1;
        }
        if (hi < tFar) tFar = hi;
      } else if (oz < box.minZ || oz > box.maxZ) {
        tNear = Infinity;
      }
      const inside = tNear < 0 && tFar > 0;
      if (tFar > tNear) {
        if (!inside && tNear > minT) {
          boxT = tNear;
          boxFaceIndex =
            nearAxis === 0 ? (nearSign < 0 ? box.idxXMin : box.idxXMax)
              : nearAxis === 1 ? (nearSign < 0 ? box.idxYMin : box.idxYMax)
                : nearSign < 0 ? box.idxZMin : box.idxZMax;
        } else if (inside) {
          // Exit face: first boundary the ray reaches from inside.
          let tExit = Infinity;
          let exitIdx = -1;
          if (Math.abs(dx) > EPS) {
            const t = ((dx > 0 ? box.maxX : box.minX) - ox) / dx;
            if (t > 0 && t < tExit) {
              tExit = t;
              exitIdx = dx > 0 ? box.idxXMax : box.idxXMin;
            }
          }
          if (Math.abs(dy) > EPS) {
            const t = ((dy > 0 ? box.maxY : box.minY) - oy) / dy;
            if (t > 0 && t < tExit) {
              tExit = t;
              exitIdx = dy > 0 ? box.idxYMax : box.idxYMin;
            }
          }
          if (Math.abs(dz) > EPS) {
            const t = ((dz > 0 ? box.maxZ : box.minZ) - oz) / dz;
            if (t > 0 && t < tExit) {
              tExit = t;
              exitIdx = dz > 0 ? box.idxZMax : box.idxZMin;
            }
          }
          if (exitIdx >= 0 && tExit > minT) {
            boxT = tExit;
            boxFaceIndex = exitIdx;
          }
        }
      }
    }

    // ---- remaining analytical surfaces (reflector, guards, shading) --------
    bestT = boxT;
    const { ox: OX, oy: OY, oz: OZ, nx: NX, ny: NY, nz: NZ } = this;
    const { uxx: UX, uxy: UY, uxz: UZ, vxx: VX, vxy: VY, vxz: VZ } = this;
    const { uMin: UMIN, uMax: UMAX, vMin: VMIN, vMax: VMAX } = this;
    const start = 0;
    const count = this.count;
    for (let i = start; i < count; i += 1) {
      if (box && (this.ids[i] === box.idXMin || this.ids[i] === box.idXMax || this.ids[i] === box.idYMin ||
        this.ids[i] === box.idYMax || this.ids[i] === box.idZMin || this.ids[i] === box.idZMax)) {
        continue;
      }
      const denom = dx * NX[i] + dy * NY[i] + dz * NZ[i];
      if (denom > -EPS && denom < EPS) continue;
      const t =
        ((OX[i] - ox) * NX[i] + (OY[i] - oy) * NY[i] + (OZ[i] - oz) * NZ[i]) / denom;
      if (!(t > minT) || t >= bestT) continue;
      const px = ox + dx * t;
      const py = oy + dy * t;
      const pz = oz + dz * t;
      const rx = px - OX[i];
      const ry = py - OY[i];
      const rz = pz - OZ[i];
      const u = rx * UX[i] + ry * UY[i] + rz * UZ[i];
      if (u < UMIN[i] || u > UMAX[i]) continue;
      const v = rx * VX[i] + ry * VY[i] + rz * VZ[i];
      if (v < VMIN[i] || v > VMAX[i]) continue;
      bestT = t;
      best = i;
    }

    if (best >= 0) {
      this.hitT = bestT;
      this.hitIndex = best;
      return best;
    }
    if (boxFaceIndex >= 0) {
      const shading = this.shadingMask(boxFaceIndex, ox + dx * boxT, oy + dy * boxT, oz + dz * boxT);
      this.hitT = boxT;
      this.hitIndex = shading ?? boxFaceIndex;
      return this.hitIndex;
    }
    this.hitT = Infinity;
    this.hitIndex = -1;
    return -1;
  }

  /**
   * A hit on the LGP top face inside the shading length is the absorbing (or
   * reflecting) boundary, not the bare top face: the same rule the two separate
   * surfaces expressed before, applied without a second plane test.
   */
  private shadingMask(boxFaceIndex: number, px: number, py: number, pz: number): number | null {
    const shading = this.scene.shading;
    const box = this.box;
    if (!shading || !box) return null;
    if (boxFaceIndex !== box.idxZMax) return null;
    if (px < shading.xMin || px > shading.xMax) return null;
    if (py < shading.yMin || py > shading.yMax) return null;
    void pz;
    return this.shadingSurfaceIndex >= 0 ? this.shadingSurfaceIndex : null;
  }
}

const cache = new WeakMap<Scene, SceneIndex>();

/** Index of a Scene, built once per Scene instance. */
export function sceneIndex(scene: Scene): SceneIndex {
  let index = cache.get(scene);
  if (!index) {
    index = new SceneIndex(scene);
    cache.set(scene, index);
  }
  return index;
}
