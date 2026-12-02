import { createDefaultProject, type ProjectFile } from '../src/engine/project';

/** Deep-merge helper for building test projects from the demo baseline. */
export function makeProject(patch: (p: ProjectFile) => void): ProjectFile {
  const p = createDefaultProject();
  patch(p);
  return p;
}

export function approx(actual: number, expected: number, tolerance: number): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

export const relError = (actual: number, expected: number): number =>
  expected === 0 ? Math.abs(actual) : Math.abs((actual - expected) / expected);
