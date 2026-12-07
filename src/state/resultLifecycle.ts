/**
 * ADD-03 — Result Lifecycle Isolation.
 *
 * A displayed result belongs to exactly one
 *   Project Revision + Configuration Hash + Run ID
 * and carries a Result Status. Trace, Distribution Simulation and Sweep results
 * are stored independently; one never overwrites another.
 *
 * The configuration hash covers only the physics-relevant project content
 * (geometry, materials, sources, reflector, shading, detectors and the solver /
 * analysis settings). Renaming the project or editing free-text metadata does
 * not invalidate a result, while a geometry or property change always does.
 */
import type { ProjectFile } from '../engine/project';

export type ResultStatus = 'empty' | 'running' | 'current' | 'stale' | 'cancelled' | 'failed';

export interface RunIdentity {
  runId: string;
  projectRevision: number;
  configHash: string;
}

export interface ResultRecord<T> {
  identity: RunIdentity;
  status: Exclude<ResultStatus, 'empty'>;
  /** ISO timestamp of completion. */
  completedAt: string;
  result: T;
}

/** Canonical JSON: object keys sorted, so hashing is order-independent. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** FNV-1a 32-bit hash rendered as 8 hex digits. */
export function hashString(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The physics-relevant slice of a project. */
export function physicsConfig(project: ProjectFile): unknown {
  return {
    geometry: project.geometry,
    materials: project.materials,
    lightSources: project.lightSources,
    reflectors: project.reflectors,
    shading: project.shading,
    detectors: project.detectors.map((d) => ({
      id: d.id,
      type: d.type,
      enabled: d.enabled,
      primary: d.primary,
      autoPosition: d.autoPosition,
      position: d.position,
      area: d.area,
      grid: d.grid,
      crossings: d.crossings,
      classificationFilter: d.classificationFilter,
      sourceFilter: d.sourceFilter,
      colorRange: d.colorRange,
    })),
    simulation: project.simulation,
    analysis: project.analysis,
    // CP1/CP2/CP3 — the Part model (geometry revisions, enabled guards and
    // optical properties) and the serration model are physics content.
    parts: project.parts.map((p) => ({
      id: p.id,
      kind: p.kind,
      revision: p.geometryRevision,
      enabled: p.enabled,
      transform: p.transform,
      size: p.native?.sizeMm,
      surface: p.native?.surface,
      role: p.opticalRole,
      optics: p.opticalProperties,
    })),
    serration: project.serration,
    // R2.1 CP1/CP2 — the Effective Extraction Pattern changes the traced paths,
    // so it belongs to the result identity: editing the pattern (or its map)
    // must mark the shown result stale.
    extraction: project.extraction,
    // Ray setup changes (Trace workspace) are part of the run identity too.
    schema: project.schemaVersion,
  };
}

export function configHash(project: ProjectFile): string {
  return hashString(canonicalJson(physicsConfig(project)));
}

let runCounter = 0;

/** Monotonic, collision-safe run id for the current session. */
export function nextRunId(prefix = 'run'): string {
  runCounter += 1;
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${t}-${runCounter}-${r}`;
}

export function makeIdentity(project: ProjectFile, revision: number, runId: string): RunIdentity {
  return { runId, projectRevision: revision, configHash: configHash(project) };
}

/**
 * Status of a stored result against the live project.
 * A result whose configuration hash or revision no longer matches is `stale`;
 * it stays visible but is never presented as a valid analysis of the design.
 */
export function resultStatus<T>(record: ResultRecord<T> | null, project: ProjectFile, revision: number): ResultStatus {
  if (!record) return 'empty';
  if (record.status === 'running' || record.status === 'cancelled' || record.status === 'failed') {
    return record.status;
  }
  if (record.identity.configHash !== configHash(project)) return 'stale';
  if (record.identity.projectRevision !== revision) return 'stale';
  return 'current';
}

/** True when a worker message belongs to the still-active run. */
export function isCurrentRun(record: RunIdentity | null, incoming: RunIdentity | undefined): boolean {
  if (!incoming) return false;
  if (!record) return false;
  return record.runId === incoming.runId;
}
