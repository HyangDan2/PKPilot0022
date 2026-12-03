/**
 * WO-R2-POC-CAD / CP4 — STEP Part / Assembly Import & Export.
 *
 * Real OpenCascade WASM: the exchange is B-Rep, the assembly is split per Body,
 * and the project-side import keeps Part identity only when it can be trusted.
 */
import { describe, expect, it } from 'vitest';
import { loadOcct } from '../src/engine/cad/occt';
import { writeStep } from '../src/engine/cad/cp0';
import { ImportedShapeCache, exportPartsStep, syncHash } from '../src/engine/cad/stepExchange';
import { applyStepImport } from '../src/engine/cad/importFlow';
import { createDefaultProject } from '../src/engine/project';
import { lgpPart } from '../src/engine/parts';
import { inspectStepText } from '../src/engine/cad/stepText';

const WASM_PATH = new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url).pathname;
const kernel = await loadOcct({ wasmUrl: WASM_PATH });

describe('CP4 — STEP assembly export and body-level import', () => {
  it('exports the complete assembly with named PRODUCTs (LED instance template excluded)', () => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    const exported = exportPartsStep(kernel, project, cache, { mode: 'assembly' });
    expect(exported.ok).toBe(true);
    expect(exported.schema).toBe('AP242');
    expect(exported.bytes).toBeGreaterThan(10_000);
    expect(exported.parts).toHaveLength(13);
    expect(exported.excluded.map((e) => e.reason).join(' ')).toMatch(/instance template/);
    const info = inspectStepText(exported.text);
    expect(info.schema).toBe('AP242');
    expect(info.products.map((p) => p.name)).toContain('LGP');
    expect(info.products.map((p) => p.name)).toContain('Upper Guard');
  });

  it('imports every Body separately instead of merging the assembly into one mesh', () => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    const exported = exportPartsStep(kernel, project, cache, { mode: 'assembly' });
    const imported = cache.importStep(kernel, exported.text, 'assembly.step');
    expect(imported.ok).toBe(true);
    expect(imported.bodies).toHaveLength(13);
    expect(imported.unit).toBe('mm');
    expect(imported.schema).toBe('AP242');
    const lgp = imported.bodies.find((b) => b.name === 'LGP');
    expect(lgp).toBeDefined();
    expect(lgp!.faces).toBe(6);
    expect(lgp!.bbox.size[0]).toBeCloseTo(30, 3);
    expect(lgp!.bbox.size[1]).toBeCloseTo(30, 3);
    expect(lgp!.bbox.size[2]).toBeCloseTo(1.5, 3);
    expect(lgp!.faceInfo).toHaveLength(6);
    expect(lgp!.triangles).toBeGreaterThanOrEqual(12);
    // Normals point out of the solid: the entrance face (−X) has n=(−1,0,0).
    const entrance = lgp!.faceInfo.find((f) => f.normalMm.x < -0.99);
    expect(entrance).toBeDefined();
    expect(entrance!.areaMm2).toBeCloseTo(45, 1);
  });

  it('splits a multi-solid compound into one Body each (no merged mesh)', () => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    const exported = exportPartsStep(kernel, project, cache, { mode: 'assembly' });
    // Re-import and confirm the guard boxes are independent bodies with their
    // own names — a single merged compound would produce one Body.
    const imported = cache.importStep(kernel, exported.text, 'assembly.step');
    const guards = imported.bodies.filter((b) => /Guard/.test(b.name));
    expect(guards).toHaveLength(6);
    const sizes = guards.map((g) => g.bbox.size.join('x'));
    expect(new Set(sizes).size).toBeGreaterThan(1);
  });

  it('writes a selected single Part as a STEP with its PRODUCT name', () => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    const exported = exportPartsStep(kernel, project, cache, {
      mode: 'selected',
      partIds: ['part-lgp'],
    });
    expect(exported.ok).toBe(true);
    expect(exported.parts).toHaveLength(1);
    expect(inspectStepText(exported.text).products[0].name).toBe('LGP');
    const imported = cache.importStep(kernel, exported.text, 'lgp.step');
    expect(imported.bodies).toHaveLength(1);
    expect(imported.bodies[0].bbox.size[0]).toBeCloseTo(30, 3);
  });

  it('normalises a non-mm exchange to mm exactly once (kernel does the scaling)', () => {
    // Write 30 mm box, then declare the same numbers in metres. OCCT must return
    // 30000 mm; the application must not scale a second time.
    const box = new kernel.BRepPrimAPI_MakeBox(30, 20, 1.5).Shape();
    const doc = writeStep(kernel, box, { schema: 'AP242' });
    const metreText = doc.text.replace('SI_UNIT(.MILLI.,.METRE.)', 'SI_UNIT($,.METRE.)');
    expect(inspectStepText(metreText).unit.code).toBe('m');
    const cache = new ImportedShapeCache();
    const imported = cache.importStep(kernel, metreText, 'metre.step');
    expect(imported.unit).toBe('m');
    expect(imported.bodies[0].bbox.size[0]).toBeCloseTo(30_000, 1);
  });
});

describe('CP4 — applying an import to the project', () => {
  const exportAssembly = (): { text: string; result: ReturnType<ImportedShapeCache['importStep']> } => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    const exported = exportPartsStep(kernel, project, cache, { mode: 'assembly' });
    return { text: exported.text, result: cache.importStep(kernel, exported.text, 'assembly.step') };
  };

  it('adds imported bodies as unassigned Parts and records the STEP source', () => {
    const { text, result } = exportAssembly();
    const project = createDefaultProject();
    const report = applyStepImport(project, result, text, {
      mode: 'new-part',
      fileName: 'assembly.step',
      allBodies: false,
      bodyId: result.bodies.find((b) => b.name === 'LGP')!.bodyId,
    });
    expect(report.ok).toBe(true);
    expect(report.created).toHaveLength(1);
    const part = project.parts.find((p) => p.id === report.created[0].partId)!;
    expect(part.geometrySource).toBe('imported');
    expect(part.opticalRole).toBe('non-optical');
    expect(part.cad!.bodyId).toBe(report.created[0].bodyId);
    expect(project.cadSources).toHaveLength(1);
    expect(project.cadSources[0].hash).toBe(result.hash);
    expect(syncHash(text)).toHaveLength(32);
  });

  it('replaces a Part, keeps its ID/optical role and reports the lost Face Mapping', () => {
    const { text, result } = exportAssembly();
    const project = createDefaultProject();
    const lgp = lgpPart(project)!;
    lgp.opticalRole = 'dielectric';
    lgp.faceRoles = [{ faceId: 'f2', role: 'absorber' }];
    const report = applyStepImport(project, result, text, {
      mode: 'replace',
      fileName: 'assembly.step',
      targetPartId: lgp.id,
      bodyId: result.bodies.find((b) => b.name === 'LGP')!.bodyId,
    });
    expect(report.ok).toBe(true);
    expect(report.replaced!.partId).toBe(lgp.id);
    expect(lgp.geometrySource).toBe('imported');
    expect(lgp.opticalRole).toBe('dielectric');
    // A different exchange identity cannot preserve Face identity.
    expect(lgp.cad!.faceMapping).toBe('unavailable');
    expect(lgp.faceRoles).toEqual([]);
    expect(report.changes.join(' ')).toMatch(/Face Mapping 보존 불가/);
    expect(project.cadSources).toHaveLength(1);
  });

  it('seats an imported LGP on the cavity frame and updates geometry.lgp', () => {
    const box = new kernel.BRepPrimAPI_MakeBox(40, 30, 2).Shape();
    const doc = writeStep(kernel, box, { schema: 'AP242' });
    const cache = new ImportedShapeCache();
    const imported = cache.importStep(kernel, doc.text, 'external-lgp.step');
    const project = createDefaultProject();
    const report = applyStepImport(project, imported, doc.text, {
      mode: 'replace',
      fileName: 'external-lgp.step',
      targetPartId: 'part-lgp',
      bodyId: imported.bodies[0].bodyId,
    });
    expect(report.ok).toBe(true);
    expect(project.geometry.lgp.length).toBeCloseTo(40, 4);
    expect(project.geometry.lgp.width).toBeCloseTo(30, 4);
    expect(project.geometry.lgp.thickness).toBeCloseTo(2, 4);
    expect(report.changes.join(' ')).toMatch(/LGP 치수 변경/);
    expect(lgpPart(project)!.transform.positionMm.x).toBeCloseTo(20, 4);
  });
});
