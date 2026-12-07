/**
 * WO-R2-POC-CAD / CP0 — STEP read/write proof of concept (Node / Vitest).
 *
 * Runs the real OpenCascade WebAssembly kernel; nothing is mocked. This is the
 * headless half of the CP0 evidence; the browser half is scripts/cad-verify.py.
 */
import { describe, expect, it } from 'vitest';
import { loadOcct } from '../src/engine/cad/occt';
import { CP0_BBOX_TOLERANCE, runCp0, writeStep } from '../src/engine/cad/cp0';

const WASM_PATH = new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url).pathname;

const kernel = await loadOcct({ wasmUrl: WASM_PATH });

describe('CP0 — OpenCascade STEP read/write', () => {
  const report = runCp0(kernel);

  it('boots the kernel and passes every CP0 check', () => {
    const failed = report.checks.filter((c) => !c.pass);
    expect(failed.map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('builds native B-Rep bodies and enumerates faces', () => {
    expect(report.built.solids).toBe(3);
    expect(report.built.faces).toBe(18);
    expect(report.built.bbox.max[0]).toBeCloseTo(52, 4);
    expect(report.built.bbox.max[1]).toBeCloseTo(32.320508, 4);
    expect(report.built.bbox.max[2]).toBeCloseTo(10, 4);
  });

  it('tessellates every face into triangles', () => {
    expect(report.mesh.meshedFaces).toBe(report.built.faces);
    expect(report.mesh.triangles).toBeGreaterThanOrEqual(report.built.faces * 2);
    expect(report.mesh.vertices).toBeGreaterThan(0);
    expect(report.mesh.sampleTriangle).toHaveLength(3);
  });

  it('writes AP242 STEP and reads it back with identical topology and size', () => {
    expect(report.stepWrite.schema).toBe('AP242');
    expect(report.stepWrite.fileSchema).toContain('AP242');
    expect(report.stepWrite.bytes).toBeGreaterThan(5_000);
    expect(report.stepRead.roots).toBeGreaterThan(0);
    expect(report.roundTrip.solidsMatch).toBe(true);
    expect(report.roundTrip.facesMatch).toBe(true);
    expect(report.roundTrip.bboxMaxDelta).toBeLessThanOrEqual(CP0_BBOX_TOLERANCE);
    expect(report.stepRead.stats.faces).toBe(report.built.faces);
  });

  it('can fall back to AP214 when AP242 is not wanted', () => {
    const doc = writeStep(kernel, new kernel.BRepPrimAPI_MakeBox(10, 10, 10).Shape(), { schema: 'AP214' });
    expect(doc.schema).toBe('AP214');
    expect(doc.fileSchema).toContain('AUTOMOTIVE_DESIGN');
    expect(doc.bytes).toBeGreaterThan(1_000);
  });
});
