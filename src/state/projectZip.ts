/**
 * R2 CP6 (§12) — `.luminea.zip` project persistence.
 *
 * One archive carries everything the project needs, with no external CDN and no
 * server:
 *
 *   project.json     the complete schema 1.3.0 project (parts, optics, configs,
 *                    and the STEP sources of the imported Parts)
 *   assembly.step    the complete Assembly STEP exchange (original CAD B-Rep)
 *   manifest.json    Part ID ↔ CAD Body mapping, hashes, file list, checks
 *   distributions/   custom LED distribution CSVs referenced by the project
 *
 * The ZIP container is written here in plain TypeScript (STORE entries, CRC-32),
 * so the archive is deterministic and byte-reproducible. Reading accepts both
 * STORE and DEFLATE entries.
 */

import { parseProject } from '../engine/project';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export interface ZipArchive {
  entries: ZipEntry[];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0; // 00:00:00 — deterministic archives
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01

/** Build a ZIP archive with STORE entries (valid everywhere, deterministic). */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number): Uint8Array => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
  const u32 = (v: number): Uint8Array => new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
  const concat = (...parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const local = concat(
      u32(0x04034b50),
      u16(20),
      u16(0x0800),
      u16(0),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(entry.data.length),
      u32(entry.data.length),
      u16(name.length),
      u16(0),
      name,
      entry.data,
    );
    chunks.push(local);
    central.push(
      concat(
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0x0800),
        u16(0),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(crc),
        u32(entry.data.length),
        u32(entry.data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ),
    );
    offset += local.length;
  }
  const centralBytes = concat(...central);
  const end = concat(
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(centralBytes.length),
    u32(offset),
    u16(0),
  );
  return concat(...chunks, centralBytes, end);
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const streamCtor = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream;
  if (!streamCtor) throw new Error('DEFLATE entry found but DecompressionStream is unavailable in this environment.');
  const stream = new Blob([data]).stream().pipeThrough(new streamCtor('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Read a ZIP archive (STORE and DEFLATE entries). */
export async function readZip(bytes: Uint8Array): Promise<ZipArchive> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 0xffff - 22); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP 파일의 중앙 디렉터리를 찾지 못했습니다.');
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  let cursor = centralOffset;
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressed = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    // Local header gives the real data start (its extra field may differ).
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compressed);
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`지원하지 않는 ZIP 압축 방식입니다 (${method}): ${name}`);
    entries.push({ name, data });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return { entries };
}

// ---------------------------------------------------------------------------
// Project archive
// ---------------------------------------------------------------------------

export interface PartBodyMapping {
  partId: string;
  name: string;
  kind: string;
  geometrySource: 'native' | 'imported';
  bodyId: string | null;
  hash: string | null;
  revision: number;
  opticalRole: string;
  faceMapping: string | null;
  enabled: boolean;
}

export interface LumineaManifest {
  format: 'luminea-project';
  version: '1.0';
  createdAt: string;
  app: string;
  schemaVersion: string;
  files: string[];
  parts: PartBodyMapping[];
  cadSources: Array<{ hash: string; fileName: string; bytes: number; bodies: number; unit: string; schema: string }>;
  checks: {
    partIdsUnique: boolean;
    bodiesResolvable: boolean;
    assemblyStepPresent: boolean;
  };
  warnings: string[];
}

export interface ProjectArchiveInput {
  project: import('../engine/project').ProjectFile;
  /** Complete Assembly STEP text (optional when no CAD kernel is available). */
  assemblyStep?: string | null;
  customDistributions?: Array<{ name: string; csv: string }>;
}

export interface ProjectArchive {
  bytes: Uint8Array;
  manifest: LumineaManifest;
}

const encoder = new TextEncoder();

/** Build the manifest of a project and check the Part ID ↔ CAD Body mapping. */
export function buildManifest(
  project: import('../engine/project').ProjectFile,
  options: { assemblyStepPresent: boolean; files: string[] },
): LumineaManifest {
  const warnings: string[] = [];
  const ids = new Set<string>();
  let partIdsUnique = true;
  for (const part of project.parts) {
    if (ids.has(part.id)) partIdsUnique = false;
    ids.add(part.id);
  }
  const sourceHashes = new Set((project.cadSources ?? []).map((s) => s.hash));
  const parts: PartBodyMapping[] = project.parts.map((part) => ({
    partId: part.id,
    name: part.name,
    kind: part.kind,
    geometrySource: part.geometrySource,
    bodyId: part.cad?.bodyId ?? null,
    hash: part.cad?.hash ?? null,
    revision: part.geometryRevision,
    opticalRole: part.opticalRole,
    faceMapping: part.cad?.faceMapping ?? null,
    enabled: part.enabled,
  }));
  let bodiesResolvable = true;
  for (const part of project.parts) {
    if (part.geometrySource !== 'imported' || !part.cad) continue;
    if (!sourceHashes.has(part.cad.hash)) {
      bodiesResolvable = false;
      warnings.push(`${part.id}: STEP source ${part.cad.hash} is missing from cadSources.`);
    }
  }
  if (!options.assemblyStepPresent) {
    warnings.push('assembly.step is not included — re-export the assembly to add it.');
  }
  return {
    format: 'luminea-project',
    version: '1.0',
    createdAt: new Date().toISOString(),
    app: project.metadata.app,
    schemaVersion: project.schemaVersion,
    files: options.files,
    parts,
    cadSources: (project.cadSources ?? []).map((s) => ({
      hash: s.hash,
      fileName: s.fileName,
      bytes: new TextEncoder().encode(s.stepText).length,
      bodies: s.bodyCount,
      unit: s.unit,
      schema: s.schema,
    })),
    checks: { partIdsUnique, bodiesResolvable, assemblyStepPresent: options.assemblyStepPresent },
    warnings,
  };
}

/** Write a complete `.luminea.zip` archive. */
export function writeProjectArchive(input: ProjectArchiveInput): ProjectArchive {
  const entries: ZipEntry[] = [];
  const files: string[] = [];
  const projectJson = JSON.stringify(input.project, null, 2);
  entries.push({ name: 'project.json', data: encoder.encode(projectJson) });
  files.push('project.json');
  const assemblyStep = input.assemblyStep ?? '';
  if (assemblyStep.length > 0) {
    entries.push({ name: 'assembly.step', data: encoder.encode(assemblyStep) });
    files.push('assembly.step');
  }
  for (const dist of input.customDistributions ?? []) {
    const safe = dist.name.replace(/[^A-Za-z0-9._-]+/g, '_');
    const name = `distributions/${safe}`;
    entries.push({ name, data: encoder.encode(dist.csv) });
    files.push(name);
  }
  const manifest = buildManifest(input.project, {
    assemblyStepPresent: assemblyStep.length > 0,
    files: [...files, 'manifest.json'],
  });
  entries.push({ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) });
  files.push('manifest.json');
  return { bytes: writeZip(entries), manifest };
}

export interface ProjectArchiveReadResult {
  project: import('../engine/project').ProjectFile;
  manifest: LumineaManifest | null;
  files: string[];
  warnings: string[];
  valid: boolean;
  errors: string[];
}

/**
 * Read a `.luminea.zip` archive, validate the manifest against the project and
 * migrate the project to the current schema.
 */
export async function readProjectArchive(bytes: Uint8Array): Promise<ProjectArchiveReadResult> {
  const archive = await readZip(bytes);
  const byName = new Map(archive.entries.map((e) => [e.name, e]));
  const projectEntry = byName.get('project.json');
  if (!projectEntry) {
    return {
      project: parseProject('{}').project,
      manifest: null,
      files: archive.entries.map((e) => e.name),
      warnings: [],
      valid: false,
      errors: ['project.json 항목이 없습니다.'],
    };
  }
  const text = new TextDecoder().decode(projectEntry.data);
  const parsed = parseProject(text);
  const warnings = [...parsed.validation.warnings];
  const errors = [...parsed.validation.errors];
  let manifest: LumineaManifest | null = null;
  const manifestEntry = byName.get('manifest.json');
  if (manifestEntry) {
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as LumineaManifest;
    } catch (err) {
      warnings.push(`manifest.json 을 해석하지 못했습니다: ${(err as Error).message}`);
    }
  } else {
    warnings.push('manifest.json 이 없습니다 — Part/Asset 매핑 검증을 건너뜁니다.');
  }
  if (manifest) {
    if (!manifest.checks?.partIdsUnique) warnings.push('manifest: Part ID가 중복되었습니다.');
    if (manifest.checks && !manifest.checks.bodiesResolvable) {
      warnings.push('manifest: 일부 Imported Part의 CAD Body를 찾을 수 없습니다.');
    }
    const mapped = new Map(manifest.parts.map((p) => [p.partId, p]));
    const projectIds = new Set(parsed.project.parts.map((p) => p.id));
    for (const entry of manifest.parts) {
      if (!projectIds.has(entry.partId)) {
        warnings.push(`manifest의 Part ${entry.partId} 가 프로젝트에 없습니다.`);
      }
    }
    for (const part of parsed.project.parts) {
      if (part.geometrySource !== 'imported') continue;
      const entry = mapped.get(part.id);
      if (!entry) {
        warnings.push(`manifest에 Part ${part.id}의 Body 매핑이 없습니다.`);
        continue;
      }
      if (entry.bodyId && part.cad?.bodyId && entry.bodyId !== part.cad.bodyId) {
        warnings.push(`Part ${part.id}: manifest bodyId ${entry.bodyId} ≠ project bodyId ${part.cad.bodyId}`);
      }
      if (entry.hash && part.cad?.hash && entry.hash !== part.cad.hash) {
        warnings.push(`Part ${part.id}: manifest STEP hash 불일치`);
      }
    }
  }
  // A manifest may name an assembly.step that the project.json already embeds.
  const assembly = byName.get('assembly.step');
  if (assembly) {
    const hashes = new Set((parsed.project.cadSources ?? []).map((s) => s.hash));
    if (hashes.size === 0) warnings.push('assembly.step 이 있지만 프로젝트에 STEP source가 없습니다.');
  }
  return {
    project: parsed.project,
    manifest,
    files: archive.entries.map((e) => e.name),
    warnings,
    valid: errors.length === 0,
    errors,
  };
}

/** Human summary of an archive for the Status Bar. */
export function summarizeArchive(manifest: LumineaManifest | null, bytes: number): string {
  const kb = Math.round(bytes / 1024);
  if (!manifest) return `.luminea.zip · ${kb} kB (manifest 없음)`;
  const imported = manifest.parts.filter((p) => p.geometrySource === 'imported').length;
  return `.luminea.zip · ${kb} kB · Part ${manifest.parts.length} (Imported ${imported}) · assembly.step ${manifest.checks.assemblyStepPresent ? '포함' : '없음'}`;
}
