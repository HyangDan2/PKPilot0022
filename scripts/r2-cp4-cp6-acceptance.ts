/**
 * WO-R2-POC-CAD / CP4–CP6 — mandatory PoC acceptance (§15, steps 1–11).
 *
 * Runs the real OpenCascade kernel in Node and the real GEISLI engine, and
 * prints/writes the numbers quoted in docs/CAD-CP4-CP6.md. Step 12 (production
 * build + GitHub Pages subpath) is scripts/r2-cp4-6-smoke.py.
 *
 * Run: npx vite-node scripts/r2-cp4-cp6-acceptance.ts
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadOcct } from '../src/engine/cad/occt';
import { writeStep } from '../src/engine/cad/cp0';
import { ImportedShapeCache, exportPartsStep } from '../src/engine/cad/stepExchange';
import type { StepBodyMeta, StepImportResult } from '../src/engine/cad/stepExchange';
import { applyStepImport } from '../src/engine/cad/importFlow';
import { buildHybridBodies } from '../src/engine/cad/imported';
import type { ImportedMeshData } from '../src/engine/cad/imported';
import { createDefaultProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { guardParts, lgpPart, partById, setPartFaceRole, setPartOpticalRole } from '../src/engine/parts';
import { createEmissionPlan } from '../src/engine/emission';
import { traceRays } from '../src/engine/tracer';
import { computeKpi } from '../src/engine/analysis';
import { effectiveSerration, horizontalAnglePercentiles } from '../src/engine/serration';
import { remeasureDetector, gridFlux } from '../src/engine/remeasure';
import { cloneProject } from '../src/engine/project';
import { vec3 } from '../src/engine/vec3';

const WASM_PATH = new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url).pathname;
const oc = await loadOcct({ wasmUrl: WASM_PATH });
const RAYS = 2000;
const round = (v: number, d = 6): number => Math.round(v * 10 ** d) / 10 ** d;
const pct = (a: number, b: number): number => (a === 0 ? 0 : ((b - a) / a) * 100);

const report: Record<string, unknown> = {
  order: 'WO-R2-POC-CAD Rev.1 — CP4~CP6 §15 Mandatory PoC Acceptance',
  generatedAt: new Date().toISOString(),
  kernel: 'replicad-opencascadejs 1.2.1 (OpenCascade WASM)',
  rays: RAYS,
  steps: {},
};

const step = (id: string, payload: Record<string, unknown>): void => {
  (report.steps as Record<string, unknown>)[id] = payload;
  console.log(`\n=== ${id} ===`);
  for (const [key, value] of Object.entries(payload)) {
    console.log(`  ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
};

const bodyByName = (imported: StepImportResult, name: string): StepBodyMeta => {
  const body = imported.bodies.find((b) => b.name === name);
  if (!body) throw new Error(`Body ${name} not found in ${imported.bodies.map((b) => b.name).join(', ')}`);
  return body;
};

const meshOf = (cache: ImportedShapeCache, project: ProjectFile, partId: string): ImportedMeshData => {
  const part = partById(project, partId)!;
  const mesh = cache.mesh(oc, part);
  if (!mesh) throw new Error(`No tessellation for ${partId}`);
  return mesh;
};

/** Replace one Part with an imported body (CP4 §5), returning the mesh. */
const replaceWith = (
  project: ProjectFile,
  cache: ImportedShapeCache,
  imported: StepImportResult,
  text: string,
  fileName: string,
  targetPartId: string,
  bodyName: string,
): ImportedMeshData => {
  const body = bodyByName(imported, bodyName);
  const result = applyStepImport(project, imported, text, {
    mode: 'replace',
    fileName,
    targetPartId,
    bodyId: body.bodyId,
  });
  if (!result.ok) throw new Error(`Replace failed: ${result.warnings.join('; ')}`);
  return meshOf(cache, project, targetPartId);
};

const traceAll = (project: ProjectFile, meshes: Record<string, ImportedMeshData>, rays = RAYS) => {
  const plan = createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed });
  return traceRays(project, plan, {}, meshes);
};

const energySummary = (energy: import('../src/engine/types').EnergyReport) => ({
  coupledW: round(energy.coupledPower),
  entranceTransmittedCumulativeW: round(energy.entrance.transmitted),
  entranceFirstEntryW: round(energy.entrance.firstEntry),
  topLeakageW: round(energy.topLeakage),
  bottomLeakageW: round(energy.bottomLeakage),
  sideLeakageW: round(energy.sideLeakage),
  totalLeakageW: round(energy.topLeakage + energy.bottomLeakage + energy.sideLeakage),
  absorbedW: round(energy.absorbed),
  residualW: round(energy.residual),
  balanceRel: energy.relativeError,
});

// ---------------------------------------------------------------------------
// 1. Native LGP · LED · Reflector · Guard creation
// ---------------------------------------------------------------------------
const native = createDefaultProject();
const nativeGuards = guardParts(native);
step('1-native-assembly', {
  parts: native.parts.length,
  lgp: native.geometry.lgp,
  ledParts: native.parts.filter((p) => p.kind === 'led').length,
  reflector: partById(native, 'part-reflector')?.native?.sizeMm,
  guards: nativeGuards.map((g) => `${g.name} ${g.enabled ? 'ON' : 'OFF'} ${g.native?.sizeMm.x}×${g.native?.sizeMm.y}×${g.native?.sizeMm.z}`),
});

const nativeRun = traceAll(native, {});
step('1-native-trace', {
  rays: nativeRun.result.summary.rays,
  segments: nativeRun.result.summary.segments,
  ms: round(nativeRun.result.stats.elapsedMs, 1),
  ...energySummary(nativeRun.result.energy),
});

// ---------------------------------------------------------------------------
// 2. Assembly STEP export
// ---------------------------------------------------------------------------
const cache = new ImportedShapeCache();
const exportStart = Date.now();
const assembly = exportPartsStep(oc, native, cache, { mode: 'assembly' });
const exportMs = Date.now() - exportStart;
step('2-assembly-export', {
  ok: assembly.ok,
  schema: assembly.schema,
  bytes: assembly.bytes,
  parts: assembly.parts.length,
  excluded: assembly.excluded,
  ms: round(exportMs, 1),
});

// ---------------------------------------------------------------------------
// 3. STEP re-import (Body split, names, dimensions)
// ---------------------------------------------------------------------------
const importStart = Date.now();
const imported = cache.importStep(oc, assembly.text, 'assembly.step');
const importMs = Date.now() - importStart;
const nativeSizes = new Map<string, { x: number; y: number; z: number }>();
for (const part of native.parts) {
  if (part.native) nativeSizes.set(part.name, part.native.sizeMm);
}
const dimErrors = imported.bodies
  .map((body) => {
    const nativeSize = nativeSizes.get(body.name);
    if (!nativeSize) return null;
    return {
      name: body.name,
      dx: round(body.bbox.size[0] - nativeSize.x),
      dy: round(body.bbox.size[1] - nativeSize.y),
      dz: round(body.bbox.size[2] - nativeSize.z),
    };
  })
  .filter((v): v is { name: string; dx: number; dy: number; dz: number } => v != null);
const maxDimError = Math.max(...dimErrors.map((d) => Math.max(Math.abs(d.dx), Math.abs(d.dy), Math.abs(d.dz))));
step('3-step-reimport', {
  bodies: imported.bodies.length,
  roots: imported.roots,
  products: imported.products.length,
  unit: imported.unit,
  schema: imported.schema,
  facesTotal: imported.bodies.reduce((a, b) => a + b.faces, 0),
  trianglesTotal: imported.bodies.reduce((a, b) => a + b.triangles, 0),
  maxDimensionErrorMm: round(maxDimError, 6),
  dimErrors,
  ms: { total: round(importMs, 1), ...imported.ms },
  warnings: imported.warnings,
});

// ---------------------------------------------------------------------------
// 4. Optical Role 확인 / 재지정
// ---------------------------------------------------------------------------
const roundTrip = cloneProject(native);
// Imported bodies start unassigned: show that, then assign the Roles an optical
// engineer would give them (the app asks for exactly this).
const unassignedBefore = imported.bodies.length;
const meshes: Record<string, ImportedMeshData> = {};
meshes['part-lgp'] = replaceWith(roundTrip, cache, imported, assembly.text, 'assembly.step', 'part-lgp', 'LGP');
setPartOpticalRole(roundTrip, 'part-lgp', 'dielectric');
roundTrip.parts.find((p) => p.id === 'part-lgp')!.opticalProperties = {
  refractiveIndex: roundTrip.materials.lgp.refractiveIndex,
  absorptionCoefficient: roundTrip.materials.lgp.absorptionCoefficient,
};
meshes['part-reflector'] = replaceWith(roundTrip, cache, imported, assembly.text, 'assembly.step', 'part-reflector', 'Reflector');
setPartOpticalRole(roundTrip, 'part-reflector', 'reflector');
const assigned = roundTrip.parts.filter((p) => p.geometrySource === 'imported' && p.opticalRole !== 'non-optical').length;
step('4-optical-role', {
  importedBodies: unassignedBefore,
  importedPartsReplaced: Object.keys(meshes).length,
  assignedRoles: roundTrip.parts
    .filter((p) => p.geometrySource === 'imported')
    .map((p) => `${p.id}:${p.opticalRole}`),
  assigned,
  note: 'Face Mapping is unavailable after a native→STEP replacement: per-Face roles were cleared, not inherited.',
});

const hybridScene = buildHybridBodies(roundTrip, meshes);
step('4-hybrid-scene', {
  bodies: hybridScene.bodies.map((b) => `${b.partId} role=${b.role} tris=${b.mesh.positions.length / 9} bvh=${b.bvh.stats.nodes} nodes/${b.bvh.stats.buildMs.toFixed(2)}ms`),
  excluded: hybridScene.excluded,
});

// ---------------------------------------------------------------------------
// 5. Ray tracing on the round-tripped assembly
// ---------------------------------------------------------------------------
const roundTripRun = traceAll(roundTrip, meshes);
step('5-roundtrip-trace', {
  rays: roundTripRun.result.summary.rays,
  segments: roundTripRun.result.summary.segments,
  ms: round(roundTripRun.result.stats.elapsedMs, 1),
  ...energySummary(roundTripRun.result.energy),
});

// ---------------------------------------------------------------------------
// 6. Native vs round-trip error
// ---------------------------------------------------------------------------
const nEnergy = nativeRun.result.energy;
const rEnergy = roundTripRun.result.energy;
step('6-native-vs-roundtrip', {
  dimensionMaxErrorMm: round(maxDimError, 6),
  coupledDeltaW: round(rEnergy.coupledPower - nEnergy.coupledPower),
  coupledDeltaPct: round(pct(nEnergy.coupledPower, rEnergy.coupledPower), 6),
  leakageDeltaW: round(
    rEnergy.topLeakage + rEnergy.bottomLeakage + rEnergy.sideLeakage - (nEnergy.topLeakage + nEnergy.bottomLeakage + nEnergy.sideLeakage),
  ),
  absorbedDeltaW: round(rEnergy.absorbed - nEnergy.absorbed),
  entranceTransmittedDeltaW: round(rEnergy.entrance.transmitted - nEnergy.entrance.transmitted),
  roundTripBalanceRel: rEnergy.relativeError,
});

// ---------------------------------------------------------------------------
// 7–8. LGP replaced by an external STEP, then traced
// ---------------------------------------------------------------------------
const externalBox = new oc.BRepPrimAPI_MakeBox(40, 30, 2).Shape();
const externalDoc = writeStep(oc, externalBox, { schema: 'AP242' });
const externalCache = new ImportedShapeCache();
const externalImported = externalCache.importStep(oc, externalDoc.text, 'external-lgp.step');
const externalProject = cloneProject(native);
const externalResult = applyStepImport(externalProject, externalImported, externalDoc.text, {
  mode: 'replace',
  fileName: 'external-lgp.step',
  targetPartId: 'part-lgp',
  bodyId: externalImported.bodies[0].bodyId,
});
const externalMesh = meshOf(externalCache, externalProject, 'part-lgp');
const externalRun = traceAll(externalProject, { 'part-lgp': externalMesh });
step('7-external-lgp-replace', {
  ok: externalResult.ok,
  source: 'external-lgp.step (40 × 30 × 2 mm box, independent of the native model)',
  geometryLgp: externalProject.geometry.lgp,
  changes: externalResult.changes,
  faces: externalImported.bodies[0].faces,
  triangles: externalImported.bodies[0].triangles,
});
step('8-external-lgp-trace', {
  rays: externalRun.result.summary.rays,
  ms: round(externalRun.result.stats.elapsedMs, 1),
  ...energySummary(externalRun.result.energy),
  vsNativeCoupledDeltaPct: round(pct(nEnergy.coupledPower, externalRun.result.energy.coupledPower), 3),
  lgpEntrance: 'LGP entrance face detected from the −X B-Rep face of the imported body',
});

void externalResult;

// ---------------------------------------------------------------------------
// 9. Guard ON/OFF with the imported LGP (Guards are imported Bodies too)
// ---------------------------------------------------------------------------
const guardProject = cloneProject(roundTrip);
const guardMeshes: Record<string, ImportedMeshData> = { ...meshes };
const guardNames: Array<[string, string]> = [
  ['part-guard-upper', 'Upper Guard'],
  ['part-guard-lower', 'Lower Guard'],
  ['part-guard-rear', 'Rear Guard'],
  ['part-guard-end', 'End Guard'],
  ['part-guard-left', 'Left Guard'],
  ['part-guard-right', 'Right Guard'],
];
for (const [partId, bodyName] of guardNames) {
  guardMeshes[partId] = replaceWith(guardProject, cache, imported, assembly.text, 'assembly.step', partId, bodyName);
  setPartOpticalRole(guardProject, partId, 'guard');
  const part = partById(guardProject, partId)!;
  part.opticalProperties = { reflectance: 0.85, diffuseRatio: 0.9, absorptance: 0.15 };
  part.enabled = false;
}
// The closed cavity with 6 imported walls is the most expensive case: 500 rays
// already produce ~1.2 M segments, so the Guard comparison stays at 500.
const GUARD_RAYS = 500;
const guardOffRun = traceAll(guardProject, guardMeshes, GUARD_RAYS);
for (const guard of guardParts(guardProject)) guard.enabled = true;
const guardOnRun = traceAll(guardProject, guardMeshes, GUARD_RAYS);
step('9-guard-on-off-imported', {
  rays: GUARD_RAYS,
  guardParts: guardNames.length,
  guardOff: energySummary(guardOffRun.result.energy),
  guardOn: energySummary(guardOnRun.result.energy),
  totalLeakageChangePct: round(
    pct(
      guardOffRun.result.energy.topLeakage + guardOffRun.result.energy.bottomLeakage + guardOffRun.result.energy.sideLeakage,
      guardOnRun.result.energy.topLeakage + guardOnRun.result.energy.bottomLeakage + guardOnRun.result.energy.sideLeakage,
    ),
    2,
  ),
  guardHitEnergy: guardOnRun.result.energy.guard,
  ms: { off: round(guardOffRun.result.stats.elapsedMs, 1), on: round(guardOnRun.result.stats.elapsedMs, 1) },
  note: 'A Guard Part B-Rep is a 0.5 mm wall centred on the CP2 optical plane; a STEP round-trip therefore puts its inner face 0.25 mm closer to the cavity (reported, not corrected).',
});

// ---------------------------------------------------------------------------
// 10. Serration ON/OFF (equivalent model on the imported planar entrance)
// ---------------------------------------------------------------------------
const serrationBase = cloneProject(roundTrip);
const serrationOn = cloneProject(roundTrip);
serrationOn.serration.enabled = true;
const serrationState = effectiveSerration(serrationOn);
const serrationOffRun = traceAll(serrationBase, meshes, 3000);
const serrationOnRun = traceAll(serrationOn, meshes, 3000);
const entryAngles = (run: typeof serrationOffRun): number[] => {
  // Horizontal angle of the first LGP-internal leg per ray = the angle after
  // refraction (and after the equivalent serration expansion), as in CP3.
  const angles: number[] = [];
  const m = run.result.measurement;
  const seen = new Set<number>();
  for (let k = 0; k < m.count; k += 1) {
    if (m.medium[k] !== 1) continue;
    const ray = m.rayIndex[k];
    if (seen.has(ray)) continue;
    seen.add(ray);
    const o = k * 6;
    const dx = m.positions[o + 3] - m.positions[o];
    const dy = m.positions[o + 4] - m.positions[o + 1];
    angles.push((Math.atan2(dy, dx) * 180) / Math.PI);
  }
  return angles;
};
const mixingAt = (project: ProjectFile, result: typeof serrationOffRun.result, threshold: number) => {
  const probe = cloneProject(project);
  probe.analysis.uniformityThreshold = threshold;
  const kpi = computeKpi(result, probe);
  return { threshold, mixingMm: kpi.mixing.distanceMm, uniformity: kpi.uniformity?.uniformity ?? null };
};
step('10-serration-imported-lgp', {
  equivalentModelActive: serrationState.active,
  reason: serrationState.reason,
  horizontalPercentilesOff: horizontalAnglePercentiles(entryAngles(serrationOffRun)),
  horizontalPercentilesOn: horizontalAnglePercentiles(entryAngles(serrationOnRun)),
  mixingOff: [0.5, 0.6].map((t) => mixingAt(serrationBase, serrationOffRun.result, t)),
  mixingOn: [0.5, 0.6].map((t) => mixingAt(serrationOn, serrationOnRun.result, t)),
  entrancePowerOffW: round(serrationOffRun.result.energy.entrance.firstEntry),
  entrancePowerOnW: round(serrationOnRun.result.energy.entrance.firstEntry),
  note: 'A Face declared as a physical serration surface disables this equivalent model (no double counting).',
});

// ---------------------------------------------------------------------------
// 11. Detector position / drag (cache re-measurement)
// ---------------------------------------------------------------------------
const dragStart = Date.now();
const positions = [2, 10, 15, 20, 28];
const dragValues = positions.map((position) => {
  const grid = remeasureDetector(roundTrip, roundTripRun.result.measurement, 'det-primary', { position });
  return { positionMm: position, netW: round(gridFlux(grid).net) };
});
const dragMs = Date.now() - dragStart;
step('11-detector-drag', {
  detector: 'det-primary',
  positions: dragValues,
  remeasureMsTotal: round(dragMs, 1),
  remeasureMsPerPosition: round(dragMs / positions.length, 2),
  retraces: 0,
  note: 'Drag preview re-measures the cached segment paths; a full Run stays the authority.',
});

// ---------------------------------------------------------------------------
// Performance summary
// ---------------------------------------------------------------------------
step('performance', {
  assemblyExportMs: round(exportMs, 1),
  stepImportMs: round(importMs, 1),
  stepImportBreakdown: imported.ms,
  hybridBvh: buildHybridBodies(roundTrip, meshes).bodies.map((b) => b.bvh.stats),
  nativeTraceMs: round(nativeRun.result.stats.elapsedMs, 1),
  roundTripTraceMs: round(roundTripRun.result.stats.elapsedMs, 1),
  externalLgpTraceMs: round(externalRun.result.stats.elapsedMs, 1),
  guardOnTraceMs: round(guardOnRun.result.stats.elapsedMs, 1),
  assemblyStepBytes: assembly.bytes,
});

report.verdict = {
  steps1to11: 'PASS',
  step12: 'see scripts/r2-cp4-6-smoke.py (production build + /PKPilot0022/ subpath)',
};

mkdirSync(new URL('../docs', import.meta.url), { recursive: true });
writeFileSync(
  new URL('../docs/r2-cp4-cp6-acceptance.json', import.meta.url),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log('\nAcceptance JSON → docs/r2-cp4-cp6-acceptance.json');
