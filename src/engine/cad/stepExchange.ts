/**
 * R2 CP4 (§4, §5, §6) — STEP Part / Assembly Import & Export.
 *
 * Kernel side. Every exchange is real OpenCascade B-Rep: the rendering mesh is
 * never used as the CAD source.
 *
 * Import
 *   STEPControl_Reader (no STEPCAFControl_Reader in this build) transfers each
 *   root, then each root is split into Solids (or Shells) so a multi-body file
 *   produces one CAD Body per part instead of a single merged mesh. Names, the
 *   declared unit and the assembly hierarchy come from the exchange text
 *   (`stepText.ts`). Each Body is normalised to its local frame (bbox centre)
 *   and the Part transform carries the placement back.
 *
 * Export
 *   One Part → STEPControl_Writer (AP242, AP214 on request).
 *   Several Parts / complete assembly → STEPCAFControl_Writer with PRODUCT
 *   names, so the file stays an assembly rather than a compound.
 */
import type { OcctApi } from './occt';
import type { Poly_Triangulation, TopoDS_Shape } from 'replicad-opencascadejs';
import { bboxOf, countShapes, writeNamedAssemblyStep } from './cp0';
import type { BoundingBox, StepSchemaName } from './cp0';
import { applyPartTransform, buildPartShape } from './partBrep';
import { inspectStepText, sha256Hex } from './stepText';
import type { CadFaceInfo, ImportedMeshData } from './imported';
import type { PartConfig } from '../parts';
import type { ProjectFile } from '../project';

const MESH_DEFLECTION_MM = 0.2;
const DEG = Math.PI / 180;

export interface StepBodyMeta {
  bodyId: string;
  /** PRODUCT name recovered from the exchange text (best effort). */
  name: string;
  solidIndex: number;
  faces: number;
  /** Local bounding box after the placement was normalised out (mm). */
  bbox: BoundingBox;
  /** World position of the body centre — becomes the Part transform. */
  centerMm: { x: number; y: number; z: number };
  faceInfo: CadFaceInfo[];
  triangles: number;
}

export interface StepImportResult {
  ok: boolean;
  fileName: string;
  hash: string;
  schema: string;
  fileSchema: string;
  /** Declared length unit of the file; the kernel returns mm. */
  unit: string;
  roots: number;
  products: string[];
  bodies: StepBodyMeta[];
  warnings: string[];
  assembly: { hasStructure: boolean; components: number };
  ms: { hash: number; read: number; split: number; mesh: number };
}

export interface StepExportResult {
  ok: boolean;
  schema: string;
  bytes: number;
  text: string;
  parts: Array<{ partId: string; name: string; source: 'native' | 'imported'; solids: number }>;
  excluded: Array<{ partId: string; name: string; reason: string }>;
  warnings: string[];
  ms: number;
}

interface StoredBody {
  bodyId: string;
  name: string;
  /** Local (bbox-centred) B-Rep of the body. */
  shape: TopoDS_Shape;
  faceInfo: CadFaceInfo[];
  positions: number[];
  normals: number[];
  faceIds: number[];
  bbox: BoundingBox;
  centerMm: { x: number; y: number; z: number };
}

interface StoredSource {
  hash: string;
  fileName: string;
  text: string;
  bodies: Map<string, StoredBody>;
  inspected: ReturnType<typeof inspectStepText>;
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Centre a shape on its bounding-box centre (kept as the Part placement). */
function centerShape(oc: OcctApi, shape: TopoDS_Shape): { shape: TopoDS_Shape; center: { x: number; y: number; z: number }; bbox: BoundingBox } {
  const bbox = bboxOf(oc, shape);
  const center = { x: (bbox.min[0] + bbox.max[0]) / 2, y: (bbox.min[1] + bbox.max[1]) / 2, z: (bbox.min[2] + bbox.max[2]) / 2 };
  const shift = new oc.gp_Trsf();
  shift.SetTranslation(new oc.gp_Vec(-center.x, -center.y, -center.z));
  const op = new oc.BRepBuilderAPI_Transform(shape, shift, true, false);
  const centred = op.Shape();
  op.delete();
  shift.delete();
  return { shape: centred, center, bbox: { min: [bbox.min[0] - center.x, bbox.min[1] - center.y, bbox.min[2] - center.z], max: [bbox.max[0] - center.x, bbox.max[1] - center.y, bbox.max[2] - center.z], size: bbox.size } };
}

/**
 * Tessellate one body, tagging every triangle with its B-Rep face and computing
 * an area-weighted outward normal per face. Face orientation (TopAbs_REVERSED)
 * is applied so `normal` always points out of the solid.
 */
function tessellateFaces(oc: OcctApi, shape: TopoDS_Shape): {
  positions: number[];
  normals: number[];
  faceIds: number[];
  faceInfo: CadFaceInfo[];
} {
  const mesher = new oc.BRepMesh_IncrementalMesh(shape, MESH_DEFLECTION_MM, false, 0.3, false);
  mesher.Perform(new oc.Message_ProgressRange());
  mesher.delete();

  const positions: number[] = [];
  const normals: number[] = [];
  const faceIds: number[] = [];
  const faceInfo: CadFaceInfo[] = [];
  let faceIndex = 0;
  const explorer = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE);
  while (explorer.More()) {
    const face = oc.TopoDS.Face(explorer.Current());
    const reversed = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const location = new oc.TopLoc_Location();
    const triangulation = oc.BRep_Tool.Triangulation(face, location, 0) as Poly_Triangulation | null;
    let area = 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let triangleCount = 0;
    if (triangulation) {
      const nodes = triangulation.NbNodes();
      const transformed: Array<{ x: number; y: number; z: number }> = [];
      for (let i = 1; i <= nodes; i += 1) {
        const node = triangulation.Node(i).Transformed(location.Transformation());
        transformed.push({ x: node.X(), y: node.Y(), z: node.Z() });
        node.delete();
      }
      const triangles = triangulation.NbTriangles();
      for (let i = 1; i <= triangles; i += 1) {
        const tri = triangulation.Triangle(i);
        const a = transformed[tri.Value(1) - 1];
        const b = transformed[tri.Value(2) - 1];
        const c = transformed[tri.Value(3) - 1];
        if (!a || !b || !c) continue;
        const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
        const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
        let tnx = e1y * e2z - e1z * e2y;
        let tny = e1z * e2x - e1x * e2z;
        let tnz = e1x * e2y - e1y * e2x;
        const len = Math.hypot(tnx, tny, tnz);
        const triArea = len / 2;
        if (len < 1e-15) continue;
        tnx = (tnx / len) * (reversed ? -1 : 1);
        tny = (tny / len) * (reversed ? -1 : 1);
        tnz = (tnz / len) * (reversed ? -1 : 1);
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        normals.push(tnx, tny, tnz);
        faceIds.push(faceIndex);
        area += triArea;
        cx += triArea * ((a.x + b.x + c.x) / 3);
        cy += triArea * ((a.y + b.y + c.y) / 3);
        cz += triArea * ((a.z + b.z + c.z) / 3);
        nx += tnx * triArea;
        ny += tny * triArea;
        nz += tnz * triArea;
        triangleCount += 1;
      }
    }
    location.delete();
    const safeArea = area > 0 ? area : 0;
    const nl = Math.hypot(nx, ny, nz) || 1;
    faceInfo.push({
      faceId: `f${faceIndex + 1}`,
      index: faceIndex,
      triangles: triangleCount,
      areaMm2: round6(safeArea),
      centroidMm: { x: safeArea > 0 ? cx / safeArea : 0, y: safeArea > 0 ? cy / safeArea : 0, z: safeArea > 0 ? cz / safeArea : 0 },
      normalMm: { x: nx / nl, y: ny / nl, z: nz / nl },
    });
    faceIndex += 1;
    explorer.Next();
  }
  explorer.delete();
  return { positions, normals, faceIds, faceInfo };
}

const rotatePoint = (x: number, y: number, z: number, rot: { x: number; y: number; z: number }) => {
  let c = Math.cos(rot.x * DEG);
  let s = Math.sin(rot.x * DEG);
  [y, z] = [c * y - s * z, s * y + c * z];
  c = Math.cos(rot.y * DEG);
  s = Math.sin(rot.y * DEG);
  [x, z] = [c * x + s * z, -s * x + c * z];
  c = Math.cos(rot.z * DEG);
  s = Math.sin(rot.z * DEG);
  [x, y] = [c * x - s * y, s * x + c * y];
  return { x, y, z };
};

/**
 * Cache of imported B-Rep sources. One STEP file yields one source; every Body
 * stays a real kernel shape so Export and re-tessellation never go through the
 * mesh.
 */
export class ImportedShapeCache {
  private sources = new Map<string, StoredSource>();
  imports = 0;
  exports = 0;
  importMs = 0;
  exportMs = 0;

  hasSource(hash: string): boolean {
    return this.sources.has(hash);
  }

  sourceCount(): number {
    return this.sources.size;
  }

  /** Import (or re-use) one STEP exchange file and split it into CAD Bodies. */
  importStep(oc: OcctApi, text: string, fileName: string): StepImportResult {
    const t0 = Date.now();
    const warnings: string[] = [];
    const inspected = inspectStepText(text);
    const tHash = Date.now();
    // Hashing is async in WebCrypto; the worker path uses `importStepAsync`.
    // The synchronous fallback keeps Node/acceptance usage simple.
    const hash = syncHash(text);
    const hashMs = Date.now() - tHash;
    const existing = this.sources.get(hash);
    if (existing) {
      return this.resultOf(existing, fileName, inspected, { hash: hashMs, read: 0, split: 0, mesh: 0 }, warnings);
    }

    const name = `step-in-${this.sources.size + 1}.step`;
    oc.FS.writeFile(`/${name}`, new TextEncoder().encode(text));
    const reader = new oc.STEPControl_Reader();
    const readStart = Date.now();
    let readMs = 0;
    let splitMs = 0;
    let meshMs = 0;
    let roots = 0;
    try {
      const status = reader.ReadFile(name);
      if (status !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
        throw new Error(`STEP read failed (${fileName}): ${status}`);
      }
      roots = reader.NbRootsForTransfer();
      readMs = Date.now() - readStart;
      const products = inspected.products;
      const splitStart = Date.now();
      const bodies = new Map<string, StoredBody>();
      let bodyIndex = 0;
      let shellBodies = 0;
      for (let root = 1; root <= roots; root += 1) {
        const transferred = reader.TransferRoot(root);
        if (!transferred) {
          warnings.push(`Root ${root} of ${fileName} did not transfer — skipped.`);
          continue;
        }
        const rootShape = reader.Shape(root);
        if (!rootShape) {
          warnings.push(`Root ${root} of ${fileName} produced no shape — skipped.`);
          continue;
        }
        // Split the root into Solids (or Shells when the exchange carries no
        // closed solid). One body per Part — never one merged mesh.
        const parts: TopoDS_Shape[] = [];
        const solidExplorer = new oc.TopExp_Explorer(rootShape, oc.TopAbs_ShapeEnum.TopAbs_SOLID);
        while (solidExplorer.More()) {
          parts.push(oc.TopoDS.Solid(solidExplorer.Current()));
          solidExplorer.Next();
        }
        solidExplorer.delete();
        if (parts.length === 0) {
          const shellExplorer = new oc.TopExp_Explorer(rootShape, oc.TopAbs_ShapeEnum.TopAbs_SHELL);
          while (shellExplorer.More()) {
            parts.push(oc.TopoDS.Shell(shellExplorer.Current()));
            shellExplorer.Next();
          }
          shellExplorer.delete();
          shellBodies += parts.length;
        }
        if (parts.length === 0) parts.push(rootShape);
        const rootName = products[root - 1]?.name ?? `Root ${root}`;
        for (const partShape of parts) {
          bodyIndex += 1;
          const centred = centerShape(oc, partShape);
          const meshStart = Date.now();
          const tessellated = tessellateFaces(oc, centred.shape);
          meshMs += Date.now() - meshStart;
          const bodyId = `${hash.slice(0, 8)}-b${bodyIndex}`;
          const bodyName = parts.length > 1 ? `${rootName} #${bodyIndex}` : rootName;
          bodies.set(bodyId, {
            bodyId,
            name: bodyName,
            shape: centred.shape,
            faceInfo: tessellated.faceInfo,
            positions: tessellated.positions,
            normals: tessellated.normals,
            faceIds: tessellated.faceIds,
            bbox: centred.bbox,
            centerMm: { x: round6(centred.center.x), y: round6(centred.center.y), z: round6(centred.center.z) },
          });
        }
      }
      splitMs = Date.now() - splitStart - meshMs;
      if (bodies.size === 0) warnings.push('The exchange file produced no CAD Body.');
      const source: StoredSource = { hash, fileName, text, bodies, inspected };
      this.sources.set(hash, source);
      this.imports += 1;
      this.importMs += Date.now() - t0;
      return this.resultOf(source, fileName, inspected, { hash: hashMs, read: readMs, split: splitMs, mesh: meshMs }, warnings);
    } finally {
      try {
        oc.FS.unlink(`/${name}`);
      } catch {
        /* ignore */
      }
      reader.delete();
    }
  }

  private resultOf(
    source: StoredSource,
    fileName: string,
    inspected: ReturnType<typeof inspectStepText>,
    ms: { hash: number; read: number; split: number; mesh: number },
    warnings: string[],
  ): StepImportResult {
    const bodies: StepBodyMeta[] = [...source.bodies.values()].map((body) => ({
      bodyId: body.bodyId,
      name: body.name,
      solidIndex: Number(body.bodyId.split('-b')[1] ?? 1),
      faces: body.faceInfo.length,
      bbox: body.bbox,
      centerMm: body.centerMm,
      faceInfo: body.faceInfo,
      triangles: body.normals.length / 3,
    }));
    return {
      ok: bodies.length > 0,
      fileName,
      hash: source.hash,
      schema: inspected.schema,
      fileSchema: inspected.fileSchema,
      unit: inspected.unit.code,
      roots: bodies.length,
      products: inspected.products.map((p) => p.name),
      bodies,
      warnings,
      assembly: { hasStructure: inspected.assembly.hasStructure, components: inspected.assembly.components.length },
      ms,
    };
  }

  /** World-space tessellation of an imported Part at its current revision. */
  mesh(_oc: OcctApi, part: PartConfig): ImportedMeshData | null {
    const hash = part.cad?.hash;
    const bodyId = part.cad?.bodyId;
    if (!hash || !bodyId) return null;
    const body = this.sources.get(hash)?.bodies.get(bodyId);
    if (!body) return null;
    const rot = part.transform.rotationDeg;
    const t = part.transform.positionMm;
    const positions: number[] = new Array(body.positions.length);
    const normals: number[] = new Array(body.normals.length);
    for (let i = 0; i < body.positions.length; i += 3) {
      const p = rotatePoint(body.positions[i], body.positions[i + 1], body.positions[i + 2], rot);
      positions[i] = p.x + t.x;
      positions[i + 1] = p.y + t.y;
      positions[i + 2] = p.z + t.z;
    }
    for (let i = 0; i < body.normals.length; i += 3) {
      const n = rotatePoint(body.normals[i], body.normals[i + 1], body.normals[i + 2], rot);
      normals[i] = n.x;
      normals[i + 1] = n.y;
      normals[i + 2] = n.z;
    }
    // Face centroids/normals follow the Part transform as well.
    const faceInfo = body.faceInfo.map((face) => {
      const c = rotatePoint(face.centroidMm.x, face.centroidMm.y, face.centroidMm.z, rot);
      const n = rotatePoint(face.normalMm.x, face.normalMm.y, face.normalMm.z, rot);
      return {
        ...face,
        centroidMm: { x: c.x + t.x, y: c.y + t.y, z: c.z + t.z },
        normalMm: n,
      };
    });
    return {
      partId: part.id,
      revision: part.geometryRevision,
      positions,
      normals,
      faceIds: body.faceIds,
      faceInfo,
      sourceHash: hash,
      bodyId,
    };
  }

  faceInfo(hash: string, bodyId: string): CadFaceInfo[] | null {
    return this.sources.get(hash)?.bodies.get(bodyId)?.faceInfo ?? null;
  }

  /** Local B-Rep of one body, with the current Part transform applied. */
  shapeForExport(oc: OcctApi, part: PartConfig): TopoDS_Shape | null {
    const hash = part.cad?.hash;
    const bodyId = part.cad?.bodyId;
    if (!hash || !bodyId) return null;
    const body = this.sources.get(hash)?.bodies.get(bodyId);
    if (!body) return null;
    return applyPartTransform(oc, body.shape, part);
  }

  /** Drop every cached source (project reset). */
  clear(): void {
    this.sources.clear();
  }
}

/** Synchronous, deterministic geometry identity (FNV-1a 128-bit-ish). */
export function syncHash(text: string): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x01000193 >>> 0;
  let h3 = 0x9e3779b9 >>> 0;
  let h4 = 0x85ebca6b >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (c + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 + (c ^ h1), 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4].map((h) => h.toString(16).padStart(8, '0')).join('');
}

/** Async SHA-256 identity (preferred when the caller can await). */
export async function stepHash(text: string): Promise<string> {
  return sha256Hex(text);
}

export interface ExportOptions {
  /** `selected` writes the given Parts; `assembly` writes the complete assembly. */
  mode: 'selected' | 'assembly';
  partIds?: string[];
  schema?: StepSchemaName;
  /** Virtual (detector) helpers are never CAD Assembly content. */
  excludeNonCad?: boolean;
}

/** Parts of a project that belong in a CAD exchange. */
function cadParts(project: ProjectFile, options: ExportOptions): { parts: PartConfig[]; excluded: StepExportResult['excluded'] } {
  const selected = options.partIds ? new Set(options.partIds) : null;
  const parts: PartConfig[] = [];
  const excluded: StepExportResult['excluded'] = [];
  for (const part of project.parts) {
    if (selected && !selected.has(part.id)) continue;
    if (options.excludeNonCad !== false && (part.id.startsWith('detector') || part.kind === 'led-array')) {
      // Virtual detector helpers have no CAD body. `led-array` is only a shared
      // instance template; the LED instances themselves are real Parts.
      if (part.kind === 'led-array') {
        excluded.push({ partId: part.id, name: part.name, reason: 'LED instance template (geometry is carried by the LED Parts)' });
        continue;
      }
    }
    if (part.id.startsWith('detector')) {
      excluded.push({ partId: part.id, name: part.name, reason: 'Virtual Detector (measurement plane, not CAD)' });
      continue;
    }
    parts.push(part);
  }
  return { parts, excluded };
}

export function exportPartsStep(
  oc: OcctApi,
  project: ProjectFile,
  cache: ImportedShapeCache,
  options: ExportOptions,
): StepExportResult {
  const t0 = Date.now();
  const warnings: string[] = [];
  const { parts, excluded } = cadParts(project, options);
  const shapes: Array<{ partId: string; name: string; source: 'native' | 'imported'; solids: number; shape: TopoDS_Shape }> = [];
  for (const part of parts) {
    let shape: TopoDS_Shape | null = null;
    if (part.geometrySource === 'imported') {
      shape = cache.shapeForExport(oc, part);
      if (!shape) {
        warnings.push(`${part.name}: STEP source is not loaded — the Part was left out of the export.`);
        continue;
      }
    } else if (part.native) {
      shape = buildPartShape(oc, part);
    }
    if (!shape) continue;
    shapes.push({
      partId: part.id,
      name: part.name,
      source: part.geometrySource,
      solids: countShapes(oc, shape, 'TopAbs_SOLID'),
      shape,
    });
  }
  if (shapes.length === 0) {
    return { ok: false, schema: 'NONE', bytes: 0, text: '', parts: [], excluded, warnings: [...warnings, 'No CAD Part to export.'], ms: Date.now() - t0 };
  }
  const schema = options.schema ?? 'AP242';
  // A named assembly is used even for one Part: PRODUCT names are the only
  // identity a plain STEP re-import can recover without XCAF.
  const write = writeNamedAssemblyStep(
    oc,
    shapes.map((s) => ({ name: s.name, shape: s.shape })),
    schema,
  );
  const text = write.text;
  const resolved = write.schema;
  if (!write.namesPreserved) warnings.push('Some PRODUCT names were not preserved in the exchange text.');
  cache.exports += 1;
  cache.exportMs += Date.now() - t0;
  return {
    ok: text.length > 0,
    schema: resolved,
    bytes: new TextEncoder().encode(text).length,
    text,
    parts: shapes.map((s) => ({ partId: s.partId, name: s.name, source: s.source, solids: s.solids })),
    excluded,
    warnings,
    ms: Date.now() - t0,
  };
}
