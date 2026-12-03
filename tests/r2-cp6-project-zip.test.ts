/**
 * WO-R2-POC-CAD / CP6 — `.luminea.zip` project persistence.
 */
import { describe, expect, it } from 'vitest';
import { crc32, readProjectArchive, readZip, writeProjectArchive, writeZip } from '../src/state/projectZip';
import { createDefaultProject } from '../src/engine/project';
import { applyStepImport } from '../src/engine/cad/importFlow';
import { ImportedShapeCache } from '../src/engine/cad/stepExchange';

describe('CP6 — ZIP container', () => {
  it('writes a valid archive and reads every entry back', async () => {
    const bytes = writeZip([
      { name: 'project.json', data: new TextEncoder().encode('{"a":1}') },
      { name: 'nested/manifest.json', data: new TextEncoder().encode('manifest') },
    ]);
    const archive = await readZip(bytes);
    expect(archive.entries.map((e) => e.name)).toEqual(['project.json', 'nested/manifest.json']);
    expect(new TextDecoder().decode(archive.entries[0].data)).toBe('{"a":1}');
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('CP6 — project archive', () => {
  it('round-trips project, assembly.step and the Part ↔ Body manifest', async () => {
    const project = createDefaultProject();
    const archive = writeProjectArchive({
      project,
      assemblyStep: 'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;',
      customDistributions: [{ name: 'led-distribution.csv', csv: 'theta,phi,intensity\n0,0,1\n' }],
    });
    expect(archive.bytes.length).toBeGreaterThan(1000);
    expect(archive.manifest.checks.partIdsUnique).toBe(true);
    expect(archive.manifest.checks.assemblyStepPresent).toBe(true);
    const read = await readProjectArchive(archive.bytes);
    expect(read.valid).toBe(true);
    expect(read.errors).toEqual([]);
    expect(read.project.schemaVersion).toBe('1.3.0');
    expect(read.project.parts).toHaveLength(project.parts.length);
    expect(read.manifest!.format).toBe('luminea-project');
    expect(read.manifest!.files).toContain('assembly.step');
    expect(read.manifest!.files).toContain('distributions/led-distribution.csv');
    expect(read.files).toContain('project.json');
    expect(read.valid).toBe(true);
  });

  it('stores the Part ID ↔ CAD Body mapping for an imported Part', async () => {
    const project = createDefaultProject();
    const cache = new ImportedShapeCache();
    // No kernel: fabricate an import result whose body geometry is the LGP box.
    const imported = {
      ok: true,
      fileName: 'lgp.step',
      hash: 'cafebabe00000001',
      schema: 'AP242',
      fileSchema: 'AP242',
      unit: 'mm',
      roots: 1,
      products: ['LGP'],
      bodies: [
        {
          bodyId: 'cafebabe-b1',
          name: 'LGP',
          solidIndex: 1,
          faces: 6,
          bbox: { min: [-15, -15, -0.75], max: [15, 15, 0.75], size: [30, 30, 1.5] },
          centerMm: { x: 15, y: 0, z: 0 },
          faceInfo: [],
          triangles: 12,
        },
      ],
      warnings: [],
      assembly: { hasStructure: false, components: 0 },
      ms: { hash: 0, read: 0, split: 0, mesh: 0 },
    } satisfies Awaited<ReturnType<ImportedShapeCache['importStep']>>;
    const text = 'ISO-10303-21; /* lgp */ END-ISO-10303-21;';
    const report = applyStepImport(project, imported, text, {
      mode: 'replace',
      fileName: 'lgp.step',
      targetPartId: 'part-lgp',
      bodyId: 'cafebabe-b1',
    });
    expect(report.ok).toBe(true);
    const archive = writeProjectArchive({ project, assemblyStep: 'ISO-10303-21;' });
    const mapping = archive.manifest.parts.find((p) => p.partId === 'part-lgp')!;
    expect(mapping.bodyId).toBe('cafebabe-b1');
    expect(mapping.hash).toBe('cafebabe00000001');
    expect(mapping.geometrySource).toBe('imported');
    expect(archive.manifest.cadSources[0].hash).toBe('cafebabe00000001');
    const read = await readProjectArchive(archive.bytes);
    expect(read.valid).toBe(true);
    expect(read.project.cadSources[0].stepText).toBe(text);
    expect(read.warnings.join(' ')).not.toMatch(/bodyId/);
    void cache;
  });

  it('reports a manifest that does not match the project instead of trusting it', async () => {
    const project = createDefaultProject();
    const archive = writeProjectArchive({ project });
    // Tamper: change a mapped Part ID.
    const tampered = await readZip(archive.bytes);
    const manifestEntry = tampered.entries.find((e) => e.name === 'manifest.json')!;
    const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
    manifest.parts[0].partId = 'part-wrong';
    manifestEntry.data = new TextEncoder().encode(JSON.stringify(manifest));
    const bytes = writeZip(tampered.entries);
    const read = await readProjectArchive(bytes);
    expect(read.valid).toBe(true);
    expect(read.warnings.some((w) => /업습니다|없습니다/.test(w) || w.includes('매핑'))).toBe(true);
  });
});
