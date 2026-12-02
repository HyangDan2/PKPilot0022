/**
 * Local persistence (WO-09 §13.2 / WO-08): autosave, named snapshots and restore.
 *
 * Everything stays in this browser (localStorage); no network request is made.
 * Schema validation runs on restore, so a corrupted or outdated entry can never
 * replace the live project with an invalid document.
 */
import { createDefaultProject, parseProject } from '../engine/project';
import type { ProjectFile } from '../engine/project';

const AUTOSAVE_KEY = 'luminea.autosave.v1';
const LIBRARY_KEY = 'luminea.library.v1';
const MAX_SNAPSHOTS = 12;

export interface StoredSnapshot {
  id: string;
  name: string;
  savedAt: string;
  project: ProjectFile;
}

export interface StorageResult {
  ok: boolean;
  message: string;
}

const safeParse = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** Validate a stored document and fall back to the demo on corruption. */
const reviveProject = (value: unknown): ProjectFile | null => {
  if (!value || typeof value !== 'object') return null;
  const { project } = parseProject(JSON.stringify(value));
  return project;
};

export function saveAutosave(project: ProjectFile): StorageResult {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), project }));
    return { ok: true, message: '자동 저장됨' };
  } catch (err) {
    return { ok: false, message: `자동 저장 실패: ${(err as Error).message}` };
  }
}

export function loadAutosave(): { project: ProjectFile; savedAt: string } | null {
  const parsed = safeParse(localStorage.getItem(AUTOSAVE_KEY)) as
    | { savedAt?: string; project?: unknown }
    | null;
  if (!parsed) return null;
  const project = reviveProject(parsed.project);
  if (!project) return null;
  return { project, savedAt: parsed.savedAt ?? '' };
}

export function clearAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* ignore */
  }
}

export function listSnapshots(): StoredSnapshot[] {
  const raw = safeParse(localStorage.getItem(LIBRARY_KEY));
  if (!Array.isArray(raw)) return [];
  const out: StoredSnapshot[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<StoredSnapshot>;
    const project = reviveProject(e.project);
    if (!project) continue;
    out.push({
      id: typeof e.id === 'string' ? e.id : `${Date.now()}`,
      name: typeof e.name === 'string' ? e.name : project.metadata.name,
      savedAt: typeof e.savedAt === 'string' ? e.savedAt : '',
      project,
    });
  }
  return out.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
}

export function saveSnapshot(project: ProjectFile, name?: string): StorageResult {
  try {
    const snapshots = listSnapshots();
    const entry: StoredSnapshot = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: name?.trim() || project.metadata.name,
      savedAt: new Date().toISOString(),
      project,
    };
    const next = [entry, ...snapshots].slice(0, MAX_SNAPSHOTS);
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
    return { ok: true, message: `로컬 저장 완료 · ${entry.name}` };
  } catch (err) {
    return { ok: false, message: `로컬 저장 실패: ${(err as Error).message}` };
  }
}

export function loadSnapshot(id: string): ProjectFile | null {
  return listSnapshots().find((s) => s.id === id)?.project ?? null;
}

export function latestSnapshot(): StoredSnapshot | null {
  return listSnapshots()[0] ?? null;
}

export function deleteSnapshot(id: string): void {
  try {
    const next = listSnapshots().filter((s) => s.id !== id);
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

/** Import a project JSON string with schema validation. */
export function importProjectJson(text: string): {
  project: ProjectFile;
  valid: boolean;
  errors: string[];
  warnings: string[];
  /** Schema migration notes (RC1 → RC2 import). */
  migration: string[];
} {
  const { project, validation, migration } = parseProject(text);
  if (!validation.valid) {
    return {
      project: createDefaultProject(),
      valid: false,
      errors: validation.errors,
      warnings: validation.warnings,
      migration: migration.applied,
    };
  }
  return {
    project,
    valid: true,
    errors: [],
    warnings: validation.warnings,
    migration: migration.applied,
  };
}
