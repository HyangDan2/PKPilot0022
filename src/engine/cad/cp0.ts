/**
 * WO-R2-POC-CAD / CP0 — CAD Kernel STEP Read/Write proof of concept.
 *
 * Pure kernel work: no React, no DOM, no UI. The same function runs headless in
 * Vitest (Node) and inside the browser Web Worker, so a CP0 verdict can be
 * compared between the two environments without duplicated logic.
 *
 * Scenario (millimetres, deterministic):
 *   1. native B-Rep   — solid box 30 x 20 x 10  (BRepPrimAPI_MakeBox)
 *   2. profile extrusion — 12 x 8 rectangle wire -> planar face -> prism dz 6
 *                          (BRepBuilderAPI_MakeEdge/MakeWire/MakeFace + MakePrism)
 *   3. placement      — translation +40 mm X, rotation 30° about +Z (gp_Trsf)
 *   4. compound       — three solids as one assembly-less compound
 *                      (TopoDS_Builder MakeCompound)
 *   5. tessellation   — BRepMesh_IncrementalMesh + BRep_Tool.Triangulation
 *   6. STEP write     — STEPControl_Writer, AP242 (fallback AP214)
 *   7. STEP read      — STEPControl_Reader round-trip, counts and bbox compare
 */
import type { OcctApi } from './occt';
import type { Poly_Triangulation, TopoDS_Shape } from 'replicad-opencascadejs';

export type Vec3 = [number, number, number];
export interface BoundingBox {
  min: Vec3;
  max: Vec3;
  size: Vec3;
}

export type ShapeKind = 'solid' | 'shell' | 'face' | 'edge' | 'vertex';

export interface ShapeStats {
  solids: number;
  shells: number;
  faces: number;
  edges: number;
  vertices: number;
  bbox: BoundingBox;
}

export interface MeshStats {
  meshedFaces: number;
  triangles: number;
  vertices: number;
  linearDeflection: number;
  /** First extracted triangle, to prove real geometry came out, not just counts. */
  sampleTriangle: Vec3[] | null;
}

export interface StepDocument {
  schema: 'AP242' | 'AP214' | 'OTHER';
  /** The Interface_Static schema code that OCCT actually reported as accepted (0 = not accepted). */
  schemaCode: number;
  fileSchema: string;
  bytes: number;
  entities: number;
  text: string;
}

export interface StepReadResult {
  roots: number;
  stats: ShapeStats;
}

export interface NamedAssemblyWrite {
  ok: boolean;
  schema: StepDocument['schema'];
  bytes: number;
  names: string[];
  /** Every part name appears as a STEP PRODUCT id/name in the written file. */
  namesPreserved: boolean;
  /** The exchange text (CP4 Export returns it to the app for download). */
  text: string;
}

export interface Cp0Check {
  id: string;
  pass: boolean;
  detail: string;
}

export interface Cp0Report {
  ok: boolean;
  units: 'mm';
  kernel: string;
  scenario: { box: Vec3; profile: [number, number]; extrusion: number; rotationDeg: number; translation: Vec3 };
  built: StepStats;
  mesh: MeshStats;
  stepWrite: Omit<StepDocument, 'text'> & { header: string };
  stepRead: StepReadResult;
  assembly: NamedAssemblyWrite;
  roundTrip: { solidsMatch: boolean; facesMatch: boolean; bboxMaxDelta: number; tolerance: number };
  checks: Cp0Check[];
  timingsMs: Record<string, number>;
  /** Filled by the browser worker (WASM fetch + instantiate); 0 in Node. */
  kernelLoadMs?: number;
}

interface StepStats extends ShapeStats {
  label: string;
}

/** OCCT `write.step.schema` codes — verified empirically against FILE_SCHEMA output. */
export const STEP_SCHEMA_CODES = { AP242: 5, AP214: 1 } as const;
export type StepSchemaName = keyof typeof STEP_SCHEMA_CODES;

export const CP0_LINEAR_DEFLECTION = 0.2;
export const CP0_BBOX_TOLERANCE = 1e-4;

let tempCounter = 0;

const round6 = (n: number): number => Math.round(n * 1e7) / 1e7;

/** Counts sub-shapes of one kind with TopExp_Explorer. */
export function countShapes(oc: OcctApi, shape: TopoDS_Shape, type: keyof typeof oc.TopAbs_ShapeEnum): number {
  const target = oc.TopAbs_ShapeEnum[type];
  const explorer = new oc.TopExp_Explorer(shape, target);
  let n = 0;
  while (explorer.More()) {
    n += 1;
    explorer.Next();
  }
  explorer.delete();
  return n;
}

export function bboxOf(oc: OcctApi, shape: TopoDS_Shape): BoundingBox {
  const box = new oc.Bnd_Box();
  oc.BRepBndLib.Add(shape, box, false);
  const min: Vec3 = [round6(box.GetXMin()), round6(box.GetYMin()), round6(box.GetZMin())];
  const max: Vec3 = [round6(box.GetXMax()), round6(box.GetYMax()), round6(box.GetZMax())];
  box.delete();
  return { min, max, size: [round6(max[0] - min[0]), round6(max[1] - min[1]), round6(max[2] - min[2])] };
}

export function shapeStats(oc: OcctApi, shape: TopoDS_Shape): ShapeStats {
  return {
    solids: countShapes(oc, shape, 'TopAbs_SOLID'),
    shells: countShapes(oc, shape, 'TopAbs_SHELL'),
    faces: countShapes(oc, shape, 'TopAbs_FACE'),
    edges: countShapes(oc, shape, 'TopAbs_EDGE'),
    vertices: countShapes(oc, shape, 'TopAbs_VERTEX'),
    bbox: bboxOf(oc, shape),
  };
}

/**
 * Meshes the shape and walks every face triangulation — the triangle soup the
 * renderer and the later intersection stage consume.
 */
export function tessellate(oc: OcctApi, shape: TopoDS_Shape, linearDeflection = CP0_LINEAR_DEFLECTION): MeshStats {
  const mesher = new oc.BRepMesh_IncrementalMesh(shape, linearDeflection, false, 0.3, false);
  mesher.Perform(new oc.Message_ProgressRange());
  mesher.delete();

  let meshedFaces = 0;
  let triangles = 0;
  let vertices = 0;
  let sampleTriangle: Vec3[] | null = null;

  const explorer = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE);
  while (explorer.More()) {
    const face = oc.TopoDS.Face(explorer.Current());
    const location = new oc.TopLoc_Location();
    const triangulation = oc.BRep_Tool.Triangulation(face, location, 0) as Poly_Triangulation | null;
    if (triangulation) {
      meshedFaces += 1;
      triangles += triangulation.NbTriangles();
      vertices += triangulation.NbNodes();
      if (!sampleTriangle && triangulation.NbTriangles() > 0) {
        const tri = triangulation.Triangle(1);
        sampleTriangle = [1, 2, 3].map((i) => {
          const node = triangulation.Node(tri.Value(i)).Transformed(location.Transformation());
          const point: Vec3 = [round6(node.X()), round6(node.Y()), round6(node.Z())];
          node.delete();
          return point;
        });
      }
    }
    location.delete();
    explorer.Next();
  }
  explorer.delete();
  return { meshedFaces, triangles, vertices, linearDeflection, sampleTriangle };
}

function fileSchemaOf(stepText: string): string {
  const match = stepText.match(/FILE_SCHEMA\s*\(([^)]*)\)/);
  return match ? match[1].replace(/\s+/g, ' ').trim() : '';
}

function countEntities(stepText: string): number {
  const match = stepText.match(/#(\d+)\s*=/g);
  return match ? match.length : 0;
}

/**
 * STEP export. Two OCCT constraints drive this order and are part of the CP0 findings:
 *  - the STEP resource file is loaded lazily by the first STEPControl_Writer, so
 *    Interface_Static only *accepts* `write.step.schema` after a writer exists;
 *  - `Write()` must receive a path inside the Emscripten MEMFS relative to its
 *    cwd — an absolute `/name` silently returns IFSelect_RetVoid.
 */
export function writeStep(
  oc: OcctApi,
  shape: TopoDS_Shape,
  options: { schema?: StepSchemaName } = {},
): StepDocument {
  const schemaName: StepSchemaName = options.schema ?? 'AP242';
  const requestedCode = STEP_SCHEMA_CODES[schemaName];
  const fileName = `cp0-out-${++tempCounter}.step`;
  const progress = new oc.Message_ProgressRange();
  const writer = new oc.STEPControl_Writer();
  try {
    const accepted = oc.Interface_Static.SetIVal('write.step.schema', requestedCode);
    const status = writer.Transfer(shape, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress);
    if (status !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
      throw new Error(`STEP transfer failed: ${status}`);
    }
    const written = writer.Write(fileName);
    if (written !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
      throw new Error(`STEP write failed: ${written} (schema=${schemaName})`);
    }
    const buffer = oc.FS.readFile(`/${fileName}`) as Uint8Array;
    const text = new TextDecoder().decode(buffer);
    const fileSchema = fileSchemaOf(text);
    const schema: StepDocument['schema'] = /AP242/i.test(fileSchema)
      ? 'AP242'
      : /AUTOMOTIVE_DESIGN/i.test(fileSchema)
        ? 'AP214'
        : 'OTHER';
    return {
      schema,
      schemaCode: accepted ? requestedCode : 0,
      fileSchema,
      bytes: buffer.byteLength,
      entities: countEntities(text),
      text,
    };
  } finally {
    try {
      oc.FS.unlink(`/${fileName}`);
    } catch {
      /* file may never have been created when a step failed */
    }
    writer.delete();
    progress.delete();
  }
}

/**
 * Named assembly export via XCAF (STEPCAFControl_Writer). CP0 only asked for a
 * compound, but CP1 needs part identity in the file, so the path is proven here.
 * This build ships STEPCAFControl_Writer but **no** STEPCAFControl_Reader, so
 * names can be written and cannot be read back.
 */
export function writeNamedAssemblyStep(
  oc: OcctApi,
  parts: Array<{ name: string; shape: TopoDS_Shape }>,
  schema: StepSchemaName = 'AP242',
): NamedAssemblyWrite {
  const fileName = `cp0-asm-${++tempCounter}.step`;
  const document = new oc.TDocStd_Document(new oc.TCollection_ExtendedString('XmlOcaf'));
  const session = new oc.XSControl_WorkSession();
  const writer = new oc.STEPCAFControl_Writer(session, false);
  const progress = new oc.Message_ProgressRange();
  try {
    oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
    const shapeTool = oc.XCAFDoc_DocumentTool.ShapeTool(document.Main());
    for (const part of parts) {
      const label = shapeTool.AddShape(part.shape, false, false);
      oc.TDataStd_Name.Set(label, new oc.TCollection_ExtendedString(part.name));
    }
    shapeTool.UpdateAssemblies();
    writer.SetNameMode(true);
    writer.SetColorMode(true);
    oc.Interface_Static.SetIVal('write.step.schema', STEP_SCHEMA_CODES[schema]);
    const ok = writer.Perform(document, fileName, progress);
    if (!ok) throw new Error('STEPCAFControl_Writer.Perform returned false');
    const buffer = oc.FS.readFile(`/${fileName}`) as Uint8Array;
    const text = new TextDecoder().decode(buffer);
    const fileSchema = fileSchemaOf(text);
    const resolved: StepDocument['schema'] = /AP242/i.test(fileSchema)
      ? 'AP242'
      : /AUTOMOTIVE_DESIGN/i.test(fileSchema)
        ? 'AP214'
        : 'OTHER';
    return {
      ok: true,
      schema: resolved,
      bytes: buffer.byteLength,
      names: parts.map((p) => p.name),
      namesPreserved: parts.every((p) => new RegExp(`PRODUCT\\s*\\(\\s*'${p.name}'`).test(text)),
      text,
    };
  } finally {
    try {
      oc.FS.unlink(`/${fileName}`);
    } catch {
      /* ignore */
    }
    writer.delete();
    session.delete();
    document.delete();
    progress.delete();
  }
}

/** STEP import: MEMFS write -> STEPControl_Reader -> TransferRoots -> OneShape. */
export function readStep(oc: OcctApi, stepText: string, label = 'roundtrip'): { shape: TopoDS_Shape; result: StepReadResult } {
  const fileName = `cp0-in-${++tempCounter}.step`;
  oc.FS.writeFile(`/${fileName}`, new TextEncoder().encode(stepText));
  const reader = new oc.STEPControl_Reader();
  try {
    const status = reader.ReadFile(fileName);
    if (status !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
      throw new Error(`STEP read failed: ${status}`);
    }
    const roots = reader.NbRootsForTransfer();
    reader.TransferRoots();
    const shape = reader.OneShape();
    const stats = shapeStats(oc, shape);
    return { shape, result: { roots, stats: { ...stats, bbox: stats.bbox } } };
  } finally {
    try {
      oc.FS.unlink(`/${fileName}`);
    } catch {
      /* ignore */
    }
    reader.delete();
    void label;
  }
}

function rectangleProfile(oc: OcctApi, width: number, depth: number): TopoDS_Shape {
  const p = (x: number, y: number, z: number) => new oc.gp_Pnt(x, y, z);
  const corners: Vec3[] = [
    [0, 0, 0],
    [width, 0, 0],
    [width, depth, 0],
    [0, depth, 0],
  ];
  const first = new oc.BRepBuilderAPI_MakeEdge(p(...corners[0]), p(...corners[1]));
  const wireBuilder = new oc.BRepBuilderAPI_MakeWire(first.Edge());
  first.delete();
  for (let i = 1; i < corners.length; i += 1) {
    const next = corners[(i + 1) % corners.length];
    const edge = new oc.BRepBuilderAPI_MakeEdge(p(...corners[i]), p(...next));
    wireBuilder.Add(edge.Edge());
    edge.delete();
  }
  const face = new oc.BRepBuilderAPI_MakeFace(wireBuilder.Wire(), true);
  const result = face.Face();
  face.delete();
  wireBuilder.delete();
  return result;
}

function makeCompound(oc: OcctApi, shapes: TopoDS_Shape[]): TopoDS_Shape {
  const compound = new oc.TopoDS_Compound();
  const builder = new oc.TopoDS_Builder();
  builder.MakeCompound(compound);
  for (const shape of shapes) builder.Add(compound, shape);
  builder.delete();
  return compound;
}

function translate(oc: OcctApi, shape: TopoDS_Shape, dx: number, dy: number, dz: number): TopoDS_Shape {
  const trsf = new oc.gp_Trsf();
  trsf.SetTranslation(new oc.gp_Vec(dx, dy, dz));
  const op = new oc.BRepBuilderAPI_Transform(shape, trsf, true, false);
  const result = op.Shape();
  op.delete();
  trsf.delete();
  return result;
}

function rotateZ(oc: OcctApi, shape: TopoDS_Shape, degrees: number): TopoDS_Shape {
  const axis = new oc.gp_Ax1(new oc.gp_Pnt(0, 0, 0), new oc.gp_Dir(0, 0, 1));
  const trsf = new oc.gp_Trsf();
  trsf.SetRotation(axis, (degrees * Math.PI) / 180);
  const op = new oc.BRepBuilderAPI_Transform(shape, trsf, true, false);
  const result = op.Shape();
  op.delete();
  axis.delete();
  trsf.delete();
  return result;
}

function maxBoxDelta(a: BoundingBox, b: BoundingBox): number {
  let worst = 0;
  for (let i = 0; i < 3; i += 1) {
    worst = Math.max(worst, Math.abs(a.min[i] - b.min[i]), Math.abs(a.max[i] - b.max[i]));
  }
  return round6(worst);
}

/** Runs the whole CP0 scenario and returns a self-describing report. */
export function runCp0(oc: OcctApi): Cp0Report {
  const timingsMs: Record<string, number> = {};
  const mark = <T>(key: string, fn: () => T): T => {
    const t0 = Date.now();
    const value = fn();
    timingsMs[key] = Date.now() - t0;
    return value;
  };

  // 1. Native B-Rep primitives.
  const boxShape = mark('boxMs', () => new oc.BRepPrimAPI_MakeBox(30, 20, 10).Shape());

  // 2. Profile extrusion (wire -> face -> prism).
  const stepPrism = mark('extrusionMs', () => {
    const profile = rectangleProfile(oc, 12, 8);
    const prism = new oc.BRepPrimAPI_MakePrism(profile, new oc.gp_Vec(0, 0, 6), true, true);
    const shape = prism.Shape();
    prism.delete();
    profile.delete();
    return shape;
  });

  // 3. Placement: translation and rotation.
  const placedPrism = mark('placeMs', () => translate(oc, stepPrism, 40, 0, 0));
  const rotatedBox = rotateZ(oc, boxShape, 30);

  // 4. Compound (assembly-less body grouping).
  const compound = makeCompound(oc, [boxShape, placedPrism, rotatedBox]);
  const builtStats = mark('enumerateMs', () => shapeStats(oc, compound));

  // 5. Tessellation.
  const mesh = mark('meshMs', () => tessellate(oc, compound, CP0_LINEAR_DEFLECTION));

  // 6. STEP write (AP242, with AP214 fallback when the schema is rejected).
  let schemaUsed: StepSchemaName = 'AP242';
  const writeOnce = (schema: StepSchemaName): StepDocument => {
    const t0 = Date.now();
    try {
      return writeStep(oc, compound, { schema });
    } finally {
      timingsMs.writeMs = Date.now() - t0;
    }
  };
  let stepWrite: StepDocument;
  try {
    stepWrite = writeOnce('AP242');
  } catch {
    schemaUsed = 'AP214';
    stepWrite = writeOnce('AP214');
  }

  // 7. Round-trip read.
  const readBack = mark('readMs', () => readStep(oc, stepWrite.text, 'cp0-roundtrip'));
  const roundTripDelta = maxBoxDelta(builtStats.bbox, readBack.result.stats.bbox);
  const solidMatch = readBack.result.stats.solids === builtStats.solids;
  const faceMatch = readBack.result.stats.faces === builtStats.faces;

  const expected: BoundingBox = {
    // box 30x20x10 at origin, prism 12x8x6 at +40 X, box copy rotated 30° about Z
    min: [-10, 0, 0],
    max: [52, 32.320508, 10],
    size: [62, 32.320508, 10],
  };
  const expectedDelta = maxBoxDelta(builtStats.bbox, expected);

  const assembly = mark('assemblyMs', () =>
    writeNamedAssemblyStep(oc, [
      { name: 'LGP_PLATE', shape: boxShape },
      { name: 'DETECTOR_A', shape: stepPrism },
    ]),
  );

  const header = stepWrite.text.slice(0, stepWrite.text.indexOf('ENDSEC;') + 7);

  const checks: Cp0Check[] = [
    { id: 'kernel-init', pass: true, detail: 'OpenCascade WASM instance created' },
    { id: 'native-brep', pass: builtStats.solids === 3 && builtStats.faces === 18, detail: `solids=${builtStats.solids} faces=${builtStats.faces} (expected 3/18)` },
    { id: 'extrusion', pass: countShapes(oc, stepPrism, 'TopAbs_SOLID') === 1, detail: `profile extrusion solid=${countShapes(oc, stepPrism, 'TopAbs_SOLID')}` },
    { id: 'placement', pass: maxBoxDelta(bboxOf(oc, placedPrism), { min: [40, 0, 0], max: [52, 8, 6], size: [12, 8, 6] }) <= 1e-4, detail: `translated prism bbox ${JSON.stringify(bboxOf(oc, placedPrism))}` },
    { id: 'compound-bbox', pass: expectedDelta <= CP0_BBOX_TOLERANCE, detail: `bbox delta vs expected ${expectedDelta} mm` },
    { id: 'tessellation', pass: mesh.triangles > 0 && mesh.meshedFaces === builtStats.faces, detail: `faces=${mesh.meshedFaces} triangles=${mesh.triangles} vertices=${mesh.vertices}` },
    { id: 'step-schema', pass: stepWrite.schema === schemaUsed, detail: `requested=${schemaUsed} file=${stepWrite.fileSchema} bytes=${stepWrite.bytes}` },
    { id: 'assembly-names', pass: assembly.ok && assembly.namesPreserved && assembly.schema === 'AP242', detail: `names=${assembly.names.join(',')} preserved=${assembly.namesPreserved} schema=${assembly.schema} bytes=${assembly.bytes}` },
    { id: 'roundtrip-solids', pass: solidMatch, detail: `before=${builtStats.solids} after=${readBack.result.stats.solids}` },
    { id: 'roundtrip-faces', pass: faceMatch, detail: `before=${builtStats.faces} after=${readBack.result.stats.faces}` },
    { id: 'roundtrip-bbox', pass: roundTripDelta <= CP0_BBOX_TOLERANCE, detail: `max delta ${roundTripDelta} mm (tolerance ${CP0_BBOX_TOLERANCE})` },
  ];

  return {
    ok: checks.every((c) => c.pass),
    units: 'mm',
    kernel: 'OpenCascade via opencascade.js custom build (replicad-opencascadejs 1.2.1, LGPL-2.1-only)',
    scenario: { box: [30, 20, 10], profile: [12, 8], extrusion: 6, rotationDeg: 30, translation: [40, 0, 0] },
    built: { label: 'compound(box, extruded+translated prism, rotated box)', ...builtStats },
    mesh,
    stepWrite: {
      schema: stepWrite.schema,
      schemaCode: stepWrite.schemaCode,
      fileSchema: stepWrite.fileSchema,
      bytes: stepWrite.bytes,
      entities: stepWrite.entities,
      header,
    },
    stepRead: readBack.result,
    assembly,
    roundTrip: { solidsMatch: solidMatch, facesMatch: faceMatch, bboxMaxDelta: roundTripDelta, tolerance: CP0_BBOX_TOLERANCE },
    checks,
    timingsMs,
  };
}
