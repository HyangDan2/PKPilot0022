/**
 * R2 CP5 (§8) — GEISLI Hybrid Intersection Engine: mesh / BVH solver for
 * arbitrary CAD B-Rep geometry.
 *
 * Native Parts keep their analytical surfaces (a plane is exactly a plane, and
 * the solver stays the reference the CAD import is compared against). An
 * imported CAD Body has no primitive description, so its tessellated triangles
 * are indexed in a BVH and intersected directly:
 *
 *   - BVH built over world-space triangles, cached per (Part, Geometry Revision)
 *   - nearest valid impact wins across analytical and mesh candidates
 *   - refractive index / absorption / reflectance come from the Optical Role of
 *     the Body (and its Face overrides), never from a default guess
 *
 * The module is pure TypeScript: Node tests build a BVH from hand-made
 * triangles and compare it with the analytical plane solution.
 */

export interface TriangleMesh {
  /** World-space vertices, 9 floats per triangle. */
  positions: Float32Array;
  /** Unit outward normal per triangle, 3 floats per triangle. */
  normals: Float32Array;
  /** Source CAD face index per triangle. */
  faceIds: Uint32Array;
}

export interface BvhHit {
  t: number;
  triangle: number;
  point: { x: number; y: number; z: number };
  /** Outward normal of the hit triangle (unit). */
  normal: { x: number; y: number; z: number };
}

interface BvhBuildNode {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  left: number;
  right: number;
  start: number;
  count: number;
}

const LEAF_TRIANGLES = 8;

export interface BvhStats {
  triangles: number;
  nodes: number;
  leaves: number;
  maxDepth: number;
  buildMs: number;
}

/**
 * Bounding-volume hierarchy over triangles.
 *
 * Nodes live in flat typed arrays; a leaf has `left === -1` and indexes
 * `[start, start + count)` of the triangle order array.
 */
export class TriangleBvh {
  readonly mesh: TriangleMesh;
  readonly stats: BvhStats;
  private readonly order: Uint32Array;
  private readonly nodes: Float32Array; // 6 bounds + left + right + start + count
  private readonly nodeCount: number;
  private maxDepth = 0;

  constructor(mesh: TriangleMesh) {
    this.mesh = mesh;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const triangles = mesh.positions.length / 9;
    this.order = new Uint32Array(triangles);
    for (let i = 0; i < triangles; i += 1) this.order[i] = i;
    const centroids = new Float32Array(triangles * 3);
    const bounds = new Float32Array(triangles * 6);
    for (let i = 0; i < triangles; i += 1) {
      const o = i * 9;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let k = 0; k < 3; k += 1) {
        const x = mesh.positions[o + k * 3];
        const y = mesh.positions[o + k * 3 + 1];
        const z = mesh.positions[o + k * 3 + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      centroids[i * 3] = (minX + maxX) / 2;
      centroids[i * 3 + 1] = (minY + maxY) / 2;
      centroids[i * 3 + 2] = (minZ + maxZ) / 2;
      bounds[i * 6] = minX;
      bounds[i * 6 + 1] = minY;
      bounds[i * 6 + 2] = minZ;
      bounds[i * 6 + 3] = maxX;
      bounds[i * 6 + 4] = maxY;
      bounds[i * 6 + 5] = maxZ;
    }

    const nodeList: BvhBuildNode[] = [];
    const build = (start: number, count: number, depth: number): number => {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = start; i < start + count; i += 1) {
        const b = this.order[i] * 6;
        if (bounds[b] < minX) minX = bounds[b];
        if (bounds[b + 1] < minY) minY = bounds[b + 1];
        if (bounds[b + 2] < minZ) minZ = bounds[b + 2];
        if (bounds[b + 3] > maxX) maxX = bounds[b + 3];
        if (bounds[b + 4] > maxY) maxY = bounds[b + 4];
        if (bounds[b + 5] > maxZ) maxZ = bounds[b + 5];
      }
      const index = nodeList.length;
      nodeList.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, start, count });
      if (depth > this.maxDepth) this.maxDepth = depth;
      if (count <= LEAF_TRIANGLES) return index;
      const ex = maxX - minX;
      const ey = maxY - minY;
      const ez = maxZ - minZ;
      const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
      // Median split on the centroid of the widest axis (deterministic).
      const slice = Array.from(this.order.subarray(start, start + count));
      slice.sort((a, b) => centroids[a * 3 + axis] - centroids[b * 3 + axis]);
      this.order.set(slice, start);
      const half = Math.floor(count / 2);
      const left = build(start, half, depth + 1);
      const right = build(start + half, count - half, depth + 1);
      nodeList[index].left = left;
      nodeList[index].right = right;
      nodeList[index].count = 0;
      return index;
    };
    if (triangles > 0) build(0, triangles, 0);
    this.nodeCount = nodeList.length;
    this.nodes = new Float32Array(this.nodeCount * 10);
    for (let i = 0; i < this.nodeCount; i += 1) {
      const n = nodeList[i];
      const o = i * 10;
      this.nodes[o] = n.minX;
      this.nodes[o + 1] = n.minY;
      this.nodes[o + 2] = n.minZ;
      this.nodes[o + 3] = n.maxX;
      this.nodes[o + 4] = n.maxY;
      this.nodes[o + 5] = n.maxZ;
      this.nodes[o + 6] = n.left;
      this.nodes[o + 7] = n.right;
      this.nodes[o + 8] = n.start;
      this.nodes[o + 9] = n.count;
    }
    this.stats = {
      triangles,
      nodes: this.nodeCount,
      leaves: nodeList.filter((n) => n.left < 0).length,
      maxDepth: this.maxDepth,
      buildMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
    };
  }

  /** Nearest triangle hit with `t > minT`; inactive triangles are skipped. */
  intersect(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    minT = 1e-9,
    active?: Uint8Array,
  ): BvhHit | null {
    if (this.nodeCount === 0) return null;
    const invX = Math.abs(dx) > 1e-15 ? 1 / dx : Infinity;
    const invY = Math.abs(dy) > 1e-15 ? 1 / dy : Infinity;
    const invZ = Math.abs(dz) > 1e-15 ? 1 / dz : Infinity;
    const stack = new Int32Array(64);
    let sp = 0;
    stack[sp++] = 0;
    let bestT = Infinity;
    let bestTri = -1;
    while (sp > 0) {
      const node = stack[--sp];
      const o = node * 10;
      // Slab test.
      let tmin = 0;
      let tmax = bestT;
      const minX = this.nodes[o], minY = this.nodes[o + 1], minZ = this.nodes[o + 2];
      const maxX = this.nodes[o + 3], maxY = this.nodes[o + 4], maxZ = this.nodes[o + 5];
      const tx1 = (minX - ox) * invX;
      const tx2 = (maxX - ox) * invX;
      const ty1 = (minY - oy) * invY;
      const ty2 = (maxY - oy) * invY;
      const tz1 = (minZ - oz) * invZ;
      const tz2 = (maxZ - oz) * invZ;
      const tenter = Math.max(
        Math.min(tx1, tx2) || -Infinity,
        Math.min(ty1, ty2) || -Infinity,
        Math.min(tz1, tz2) || -Infinity,
        tmin,
      );
      const texit = Math.min(
        Math.max(tx1, tx2) || Infinity,
        Math.max(ty1, ty2) || Infinity,
        Math.max(tz1, tz2) || Infinity,
        tmax,
      );
      if (tenter > texit || texit < minT) continue;
      if (this.nodes[o + 6] < 0) {
        const start = this.nodes[o + 8] | 0;
        const count = this.nodes[o + 9] | 0;
        for (let i = start; i < start + count; i += 1) {
          const tri = this.order[i];
          if (active && active[tri] === 0) continue;
          const hit = this.intersectTriangle(tri, ox, oy, oz, dx, dy, dz, minT, bestT);
          if (hit != null && hit < bestT) {
            bestT = hit;
            bestTri = tri;
          }
        }
        continue;
      }
      // Push the farther child first so the nearer one is tested first.
      const left = this.nodes[o + 6] | 0;
      const right = this.nodes[o + 7] | 0;
      if (sp + 2 > stack.length) break;
      stack[sp++] = right;
      stack[sp++] = left;
    }
    if (bestTri < 0) return null;
    const n = this.mesh.normals;
    return {
      t: bestT,
      triangle: bestTri,
      point: { x: ox + dx * bestT, y: oy + dy * bestT, z: oz + dz * bestT },
      normal: { x: n[bestTri * 3], y: n[bestTri * 3 + 1], z: n[bestTri * 3 + 2] },
    };
  }

  /** Möller–Trumbore triangle intersection (front and back face). */
  private intersectTriangle(
    tri: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    minT: number,
    maxT: number,
  ): number | null {
    const p = this.mesh.positions;
    const o = tri * 9;
    const ax = p[o], ay = p[o + 1], az = p[o + 2];
    const bx = p[o + 3], by = p[o + 4], bz = p[o + 5];
    const cx = p[o + 6], cy = p[o + 7], cz = p[o + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) return null;
    const inv = 1 / det;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) return null;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) return null;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t <= minT || t >= maxT) return null;
    return t;
  }

  /** Every triangle hit along the ray, sorted by distance (diagnostics only). */
  intersectAll(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    minT = 1e-9,
  ): Array<BvhHit & { triangle: number }> {
    const hits: Array<BvhHit & { triangle: number }> = [];
    const p = this.mesh.positions;
    const n = this.mesh.normals;
    const count = p.length / 9;
    for (let tri = 0; tri < count; tri += 1) {
      const t = this.intersectTriangle(tri, ox, oy, oz, dx, dy, dz, minT, Infinity);
      if (t == null) continue;
      hits.push({
        t,
        triangle: tri,
        point: { x: ox + dx * t, y: oy + dy * t, z: oz + dz * t },
        normal: { x: n[tri * 3], y: n[tri * 3 + 1], z: n[tri * 3 + 2] },
      });
    }
    return hits.sort((a, b) => a.t - b.t);
  }
}

/** Area-weighted triangle centroid + mean normal helper (Face metadata). */
export function triangleNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): { normal: { x: number; y: number; z: number }; area: number } {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  const area = len / 2;
  if (len > 0) {
    nx /= len;
    ny /= len;
    nz /= len;
  }
  return { normal: { x: nx, y: ny, z: nz }, area };
}

/** Rotate a direction by XYZ Euler angles in degrees (same order as parts.ts). */
export function rotateVec(x: number, y: number, z: number, rotationDeg: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const rx = (rotationDeg.x * Math.PI) / 180;
  const ry = (rotationDeg.y * Math.PI) / 180;
  const rz = (rotationDeg.z * Math.PI) / 180;
  let c = Math.cos(rx);
  let s = Math.sin(rx);
  [y, z] = [c * y - s * z, s * y + c * z];
  c = Math.cos(ry);
  s = Math.sin(ry);
  [x, z] = [c * x + s * z, -s * x + c * z];
  c = Math.cos(rz);
  s = Math.sin(rz);
  [x, y] = [c * x - s * y, s * x + c * y];
  return { x, y, z };
}

/** Bounding box of a triangle mesh. */
export function meshBounds(mesh: TriangleMesh): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i];
    const y = mesh.positions[i + 1];
    const z = mesh.positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  }
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}
