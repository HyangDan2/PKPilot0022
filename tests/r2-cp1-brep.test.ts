/**
 * WO-R2-POC-CAD / CP1 — native Part B-Rep in the real OpenCascade kernel.
 *
 * Proves the native modeling rule with the real WASM: the B-Rep lives in the
 * kernel, a dimension edit rebuilds one Part only, geometry and optics are
 * separate concerns, and nothing round-trips through STEP.
 */
import { describe, expect, it } from 'vitest';
import { PartBrepCache } from '../src/engine/cad/partBrep';
import { loadOcct } from '../src/engine/cad/occt';
import { setPartDimensions, setPartOptical } from '../src/engine/parts';
import { createDefaultProject } from '../src/engine/project';

const WASM_PATH = new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url).pathname;
const kernel = await loadOcct({ wasmUrl: WASM_PATH });

describe('CP1 — native Part B-Rep cache', () => {
  it('builds the native assembly once and reuses every Part afterwards', () => {
    const project = createDefaultProject();
    const cache = new PartBrepCache();
    const first = cache.sync(kernel, project.parts);
    const nativeCount = project.parts.filter((p) => p.geometrySource === 'native' && p.native).length;
    expect(first.built).toHaveLength(nativeCount);
    expect(cache.builds).toBe(nativeCount);

    const second = cache.sync(kernel, project.parts);
    expect(second.built).toEqual([]);
    expect(second.reused).toEqual(first.built);

    const lgp = cache.info().find((p) => p.partId === 'part-lgp')!;
    expect(lgp.solids).toBe(1);
    expect(lgp.faces).toBe(6);
    expect(lgp.bbox.size[0]).toBeCloseTo(30, 5);
    expect(lgp.bbox.size[1]).toBeCloseTo(30, 5);
    expect(lgp.bbox.size[2]).toBeCloseTo(1.5, 5);
    expect(lgp.revision).toBe(1);
    // Native modeling never writes or reads STEP.
    expect(cache.stepWrites).toBe(0);
    expect(cache.stepReads).toBe(0);
  });

  it('rebuilds only the edited Part, and only for a geometry edit', () => {
    const project = createDefaultProject();
    const cache = new PartBrepCache();
    cache.sync(kernel, project.parts);

    // Optics: no rebuild at all.
    setPartOptical(project, 'part-lgp', { refractiveIndex: 1.52 });
    expect(cache.sync(kernel, project.parts).built).toEqual([]);

    // Geometry: exactly one Part.
    setPartDimensions(project, 'part-lgp', { x: 30, y: 30, z: 2.5 });
    const after = cache.sync(kernel, project.parts);
    expect(after.built).toEqual(['part-lgp']);
    const lgp = cache.get('part-lgp')!;
    expect(lgp.revision).toBe(2);
    expect(lgp.bbox.size[2]).toBeCloseTo(2.5, 6);
    expect(lgp.bbox.size[0]).toBeCloseTo(30, 6);
  });

  it('tessellates a Part into world-space triangles tagged with its revision', () => {
    const project = createDefaultProject();
    const cache = new PartBrepCache();
    cache.sync(kernel, project.parts);
    const mesh = cache.mesh(kernel, 'part-lgp')!;
    expect(mesh.revision).toBe(1);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.positions.length).toBeGreaterThanOrEqual(24 * 3);
    // Every vertex is inside the LGP box (0..30, ±15, ±0.75).
    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(mesh.positions[i]).toBeGreaterThanOrEqual(-1e-6);
      expect(mesh.positions[i]).toBeLessThanOrEqual(30 + 1e-6);
      expect(Math.abs(mesh.positions[i + 1])).toBeLessThanOrEqual(15 + 1e-6);
      expect(Math.abs(mesh.positions[i + 2])).toBeLessThanOrEqual(0.75 + 1e-6);
    }
  });

  it('places a Guard Part with its transform and keeps it a closed solid', () => {
    const project = createDefaultProject();
    const guard = project.parts.find((p) => p.id === 'part-guard-upper')!;
    guard.enabled = true;
    const cache = new PartBrepCache();
    cache.sync(kernel, project.parts);
    const info = cache.get('part-guard-upper')!;
    expect(info.solids).toBe(1);
    expect(info.faces).toBe(6);
    // WO-R2-POC-CORRECTION §3.2: transform.positionMm is the SOLID CENTRE and the
    // optical inner face is T/2 + air gap = 0.75 + 0.1 = 0.85 mm; the box is
    // 0.5 mm thick, so it spans 0.85 … 1.35 mm — the rendered body touches the
    // optical plane instead of straddling it.
    expect(info.bbox.min[2]).toBeCloseTo(0.85, 6);
    expect(info.bbox.max[2]).toBeCloseTo(1.35, 6);
    expect(info.bbox.max[0]).toBeCloseTo(30, 6);
  });
});
