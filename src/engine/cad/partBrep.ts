/**
 * R2 CP1 (§2, §3) — native Part B-Rep in the CAD kernel.
 *
 * The B-Rep of a native Part is built once from its dimensions and transform and
 * kept in the kernel. Editing a dimension rebuilds *that* Part only; editing a
 * material or an optical property rebuilds nothing. STEP is never generated or
 * re-parsed to model natively — it is only a geometry exchange format (CP4).
 *
 * Every entry carries the Part Geometry Revision it was built from, so the
 * renderer, the intersection geometry and the kernel shape can be compared.
 */
import type { OcctApi } from './occt';
import type { Poly_Triangulation, TopoDS_Shape } from 'replicad-opencascadejs';
import type { PartConfig } from '../parts';
import { bboxOf, countShapes } from './cp0';
import type { BoundingBox } from './cp0';

export interface PartBrepEntry {
  partId: string;
  revision: number;
  shape: TopoDS_Shape;
  solids: number;
  faces: number;
  bbox: BoundingBox;
}

export interface PartBrepInfo {
  partId: string;
  revision: number;
  solids: number;
  faces: number;
  bbox: BoundingBox;
}

export interface PartMeshData {
  partId: string;
  revision: number;
  /** World-space triangle vertices, 9 floats per triangle. */
  positions: number[];
  /** Triangle indices (0,1,2, …). */
  indices: number[];
}

const DEG = Math.PI / 180;

export function applyPartTransform(oc: OcctApi, shape: TopoDS_Shape, part: PartConfig): TopoDS_Shape {
  let current = shape;
  const rot = part.transform.rotationDeg;
  const axes: Array<[number, number, number, number]> = [
    [1, 0, 0, rot.x],
    [0, 1, 0, rot.y],
    [0, 0, 1, rot.z],
  ];
  for (const [ax, ay, az, deg] of axes) {
    if (!deg) continue;
    const axis = new oc.gp_Ax1(new oc.gp_Pnt(0, 0, 0), new oc.gp_Dir(ax, ay, az));
    const trsf = new oc.gp_Trsf();
    trsf.SetRotation(axis, deg * DEG);
    const op = new oc.BRepBuilderAPI_Transform(current, trsf, true, false);
    current = op.Shape();
    op.delete();
    trsf.delete();
    axis.delete();
  }
  const t = part.transform.positionMm;
  const trsf = new oc.gp_Trsf();
  trsf.SetTranslation(new oc.gp_Vec(t.x, t.y, t.z));
  const op = new oc.BRepBuilderAPI_Transform(current, trsf, true, false);
  const moved = op.Shape();
  op.delete();
  trsf.delete();
  return moved;
}

/** Build the B-Rep of one native Part: a centred box + its transform. */
export function buildPartShape(oc: OcctApi, part: PartConfig): TopoDS_Shape {
  const size = part.native?.sizeMm ?? { x: 1, y: 1, z: 1 };
  const box = new oc.BRepPrimAPI_MakeBox(size.x, size.y, size.z).Shape();
  const shift = new oc.gp_Trsf();
  shift.SetTranslation(new oc.gp_Vec(-size.x / 2, -size.y / 2, -size.z / 2));
  const centredOp = new oc.BRepBuilderAPI_Transform(box, shift, true, false);
  const centred = centredOp.Shape();
  centredOp.delete();
  shift.delete();
  return applyPartTransform(oc, centred, part);
}

/**
 * Per-Part kernel cache. `sync` rebuilds only the Parts whose Geometry Revision
 * changed; reused shapes keep their kernel identity. Nothing here writes STEP.
 */
export class PartBrepCache {
  private entries = new Map<string, PartBrepEntry>();
  /** Diagnostics — evidence that native modeling never round-trips STEP. */
  builds = 0;
  reuses = 0;
  removals = 0;
  stepWrites = 0;
  stepReads = 0;

  sync(oc: OcctApi, parts: PartConfig[]): { built: string[]; reused: string[]; removed: string[] } {
    const built: string[] = [];
    const reused: string[] = [];
    const removed: string[] = [];
    const alive = new Set<string>();
    for (const part of parts) {
      if (part.geometrySource !== 'native' || !part.native) continue;
      alive.add(part.id);
      const existing = this.entries.get(part.id);
      if (existing && existing.revision === part.geometryRevision) {
        reused.push(part.id);
        this.reuses += 1;
        continue;
      }
      const shape = buildPartShape(oc, part);
      this.entries.set(part.id, {
        partId: part.id,
        revision: part.geometryRevision,
        shape,
        solids: countShapes(oc, shape, 'TopAbs_SOLID'),
        faces: countShapes(oc, shape, 'TopAbs_FACE'),
        bbox: bboxOf(oc, shape),
      });
      built.push(part.id);
      this.builds += 1;
    }
    for (const id of [...this.entries.keys()]) {
      if (!alive.has(id)) {
        this.entries.delete(id);
        removed.push(id);
        this.removals += 1;
      }
    }
    return { built, reused, removed };
  }

  info(): PartBrepInfo[] {
    return [...this.entries.values()].map((e) => ({
      partId: e.partId,
      revision: e.revision,
      solids: e.solids,
      faces: e.faces,
      bbox: e.bbox,
    }));
  }

  get(partId: string): PartBrepEntry | undefined {
    return this.entries.get(partId);
  }

  clear(): void {
    this.entries.clear();
  }

  /**
   * Tessellate one cached Part and return world-space triangles.
   *
   * WO-R2-POC-CORRECTION §8 — the deflection is the user's Tessellation Quality
   * (Fast 0.2 / Standard 0.05 / Fine 0.01 mm), applied identically to the render
   * mesh and (through the same Part revision) to the optical mesh.
   */
  mesh(oc: OcctApi, partId: string, linearDeflection = 0.05, angularDeflection = 0.3): PartMeshData | null {
    const entry = this.entries.get(partId);
    if (!entry) return null;
    const mesher = new oc.BRepMesh_IncrementalMesh(entry.shape, linearDeflection, false, angularDeflection, false);
    mesher.Perform(new oc.Message_ProgressRange());
    mesher.delete();

    const positions: number[] = [];
    const indices: number[] = [];
    const explorer = new oc.TopExp_Explorer(entry.shape, oc.TopAbs_ShapeEnum.TopAbs_FACE);
    while (explorer.More()) {
      const face = oc.TopoDS.Face(explorer.Current());
      const location = new oc.TopLoc_Location();
      const triangulation = oc.BRep_Tool.Triangulation(face, location, 0) as Poly_Triangulation | null;
      if (triangulation) {
        const base = positions.length / 3;
        const nodes = triangulation.NbNodes();
        for (let i = 1; i <= nodes; i++) {
          const node = triangulation.Node(i).Transformed(location.Transformation());
          positions.push(node.X(), node.Y(), node.Z());
          node.delete();
        }
        const triangles = triangulation.NbTriangles();
        for (let i = 1; i <= triangles; i++) {
          const tri = triangulation.Triangle(i);
          const a = tri.Value(1) - 1;
          const b = tri.Value(2) - 1;
          const c = tri.Value(3) - 1;
          indices.push(base + a, base + b, base + c);
        }
      }
      location.delete();
      explorer.Next();
    }
    explorer.delete();
    return {
      partId,
      revision: entry.revision,
      positions,
      indices,
    };
  }
}
