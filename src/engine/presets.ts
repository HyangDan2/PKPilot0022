/**
 * WO-R2-POC-CORRECTION §4.4 — BLU structure presets.
 *
 * A preset is a *structure*, not a new feature: it enables/disables the existing
 * Guard Parts, seats each one on its documented coverage with the documented Air
 * Gap, and picks the boundary condition that keeps one and only one optical face
 * in each place.
 *
 *   Open LGP              R1 baseline: no housing, reflector + reference shading
 *   Entrance Shielded BLU realistic edge-lit entrance: Upper Guard over the LED
 *                         rear → shading edge, rear/end/left/right walls, and the
 *                         Reflector as the single lower recovery face
 *   Edge Wrapped BLU      all six Guards wrap the LGP; the Lower Guard *is* the
 *                         lower recovery face, so the Reflector is switched off
 *                         instead of duplicating its optical plane (§4.2)
 *
 * The R1/R2 comparison tests keep using Open LGP, so the historical numbers stay
 * reproducible; the Demo project ships as Entrance Shielded BLU.
 */
import { createDefaultProject } from './project';
import type { ProjectFile, DetectorConfig } from './project';
import { applyExtractionPreset } from './extraction';
import { OUTPUT_DETECTOR_AIR_GAP_MM } from './detector';
import {
  bumpGeometry,
  guardParts,
  guardWallThickness,
  isGuardKind,
  placeGuard,
} from './parts';
import type { PartConfig } from './parts';

export type BluPresetId = 'open-lgp' | 'entrance-shielded-blu' | 'edge-wrapped-blu';

export interface BluPreset {
  id: BluPresetId;
  name: string;
  description: string;
  /** Guard coverage shown in the UI / report. */
  coverage: Record<string, string>;
}

export const BLU_PRESETS: BluPreset[] = [
  {
    id: 'open-lgp',
    name: 'Open LGP',
    description:
      'R1 baseline: no housing, reflector under the LGP and the shading boundary as a reference plane. Existing R1/R2 regression comparisons run in this preset.',
    coverage: {
      'guard-upper': 'off',
      'guard-lower': 'off',
      'guard-rear': 'off',
      'guard-end': 'off',
      'guard-left': 'off',
      'guard-right': 'off',
      Reflector: 'LGP bottom (0.05 mm air gap)',
    },
  },
  {
    id: 'entrance-shielded-blu',
    name: 'Entrance Shielded BLU',
    description:
      'Realistic edge-lit entrance: the Upper Guard covers LED rear → shading edge and does not shield the effective out-coupling area. Rear, end and side walls close the cavity; the Reflector is the single lower recovery face.',
    coverage: {
      'guard-upper': 'LED rear → shading edge',
      'guard-lower': 'off — Reflector is the lower recovery face (no duplicate optical plane)',
      'guard-rear': 'LED rear boundary',
      'guard-end': 'LGP far end',
      'guard-left': 'LED cavity + LGP left side',
      'guard-right': 'LED cavity + LGP right side',
      Reflector: 'LGP bottom recovery area',
    },
  },
  {
    id: 'edge-wrapped-blu',
    name: 'Edge Wrapped BLU',
    description:
      'All six Guard walls wrap the LGP. The Lower Guard carries the lower recovery face (98 % reflective) and the Reflector is switched off, so no two optical planes overlap.',
    coverage: {
      'guard-upper': 'LED rear → shading edge',
      'guard-lower': 'LED rear → LGP end (lower recovery face)',
      'guard-rear': 'LED rear boundary',
      'guard-end': 'LGP far end',
      'guard-left': 'LED cavity + LGP left side',
      'guard-right': 'LED cavity + LGP right side',
      Reflector: 'off — Lower Guard owns the lower face',
    },
  },
];

export const presetById = (id: BluPresetId): BluPreset =>
  BLU_PRESETS.find((p) => p.id === id) ?? BLU_PRESETS[0];

const guardOf = (project: ProjectFile, kind: string): PartConfig | undefined =>
  guardParts(project).find((p) => p.kind === kind);

interface GuardSetting {
  enabled: boolean;
  airGapMm?: number;
  autoFollow?: boolean;
  thicknessMm?: number;
  reflectance?: number;
  diffuseRatio?: number;
  /** Wall span along the wrapped axis, mm (only for a manual length). */
  lengthMm?: number;
}

function applyGuard(project: ProjectFile, kind: string, setting: GuardSetting, notes: string[]): void {
  const part = guardOf(project, kind);
  if (!part || !part.native) return;
  const before = JSON.stringify({
    p: part.transform.positionMm,
    s: part.native.sizeMm,
    e: part.enabled,
    g: part.airGapMm,
    f: part.autoFollow,
  });
  part.enabled = setting.enabled;
  if (!setting.enabled) {
    notes.push(`${part.name}: OFF`);
    return;
  }
  if (setting.airGapMm != null) part.airGapMm = setting.airGapMm;
  if (setting.autoFollow != null) part.autoFollow = setting.autoFollow;
  if (setting.thicknessMm != null) {
    // Guard thickness follows the face normal of its kind.
    const axis = part.kind === 'guard-upper' || part.kind === 'guard-lower' ? 'z' : part.kind === 'guard-left' || part.kind === 'guard-right' ? 'y' : 'x';
    part.native.sizeMm = { ...part.native.sizeMm, [axis]: setting.thicknessMm };
  }
  if (setting.lengthMm != null) {
    part.autoFollow = false;
    part.native.sizeMm = { ...part.native.sizeMm, x: Math.max(0.1, setting.lengthMm) };
  }
  if (setting.reflectance != null) part.opticalProperties.reflectance = setting.reflectance;
  if (setting.diffuseRatio != null) part.opticalProperties.diffuseRatio = setting.diffuseRatio;
  placeGuard(project, part);
  const after = JSON.stringify({
    p: part.transform.positionMm,
    s: part.native.sizeMm,
    e: part.enabled,
    g: part.airGapMm,
    f: part.autoFollow,
  });
  if (before !== after) bumpGeometry(part);
  notes.push(
    `${part.name}: ON · ${part.autoFollow ? 'auto-follow' : 'manual'} · air gap ${part.airGapMm ?? 0} mm · wall ${guardWallThickness(part)} mm`,
  );
}

/**
 * Apply one BLU structure preset.
 *
 * Only Guard Parts, the Reflector and the shading boundary are touched: the LGP,
 * LED array, material, detectors and solver settings are the user's.
 */
export function applyBluPreset(
  project: ProjectFile,
  id: BluPresetId,
): { preset: BluPreset; notes: string[]; warnings: string[] } {
  const preset = presetById(id);
  const notes: string[] = [];
  const warnings: string[] = [];
  const reflector = project.parts.find((p) => p.kind === 'reflector');

  if (id === 'open-lgp') {
    for (const part of guardParts(project)) {
      applyGuard(project, part.kind, { enabled: false }, notes);
    }
    if (reflector) {
      reflector.enabled = true;
      if (project.reflectors[0]) project.reflectors[0].enabled = true;
    }
    project.shading.mode = 'reference';
    notes.push('Shading boundary: Reference (no optical interaction)');
  } else if (id === 'entrance-shielded-blu') {
    project.shading.mode = 'absorbing';
    if (!(project.shading.length > 0)) project.shading.length = 2;
    project.shading.absorptance = 1;
    project.shading.reflectance = 0;
    applyGuard(project, 'guard-upper', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-rear', { enabled: true, airGapMm: 0.1, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-end', { enabled: true, airGapMm: 0.1, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-left', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-right', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-lower', { enabled: false }, notes);
    notes.push('Lower Guard: OFF — the Reflector is the only lower recovery face');
    if (reflector) {
      reflector.enabled = true;
      reflector.opticalProperties.reflectance = project.reflectors[0]?.reflectance ?? 0.98;
      if (project.reflectors[0]) project.reflectors[0].enabled = true;
    }
    notes.push('Reflector: ON · LGP bottom recovery');
  } else {
    project.shading.mode = 'absorbing';
    if (!(project.shading.length > 0)) project.shading.length = 2;
    project.shading.absorptance = 1;
    project.shading.reflectance = 0;
    applyGuard(project, 'guard-upper', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-lower', {
      enabled: true,
      airGapMm: 0.1,
      autoFollow: true,
      thicknessMm: 0.5,
      reflectance: 0.98,
      diffuseRatio: 0.1,
    }, notes);
    applyGuard(project, 'guard-rear', { enabled: true, airGapMm: 0.1, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-end', { enabled: true, airGapMm: 0.1, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-left', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    applyGuard(project, 'guard-right', { enabled: true, airGapMm: 0.1, autoFollow: true, thicknessMm: 0.5 }, notes);
    if (reflector) {
      reflector.enabled = false;
      if (project.reflectors[0]) project.reflectors[0].enabled = false;
    }
    notes.push('Reflector: OFF — Lower Guard owns the lower recovery face');
  }

  // Left/Right guard length and the rear/end wall height follow the LGP.
  for (const part of guardParts(project)) {
    if (!isGuardKind(part.kind) || !part.native) continue;
    if (part.kind === 'guard-left' || part.kind === 'guard-right') {
      part.native.sizeMm = { ...part.native.sizeMm, z: Math.max(0.1, project.geometry.lgp.thickness) };
    }
    if (part.kind === 'guard-rear' || part.kind === 'guard-end') {
      part.native.sizeMm = { ...part.native.sizeMm, z: Math.max(0.1, project.geometry.lgp.thickness) };
    }
  }

  // Guard coverage never overlaps: warn (do not fail) when two optical faces
  // end up in the same plane with an enabled Guard in between.
  const enabled = guardParts(project).filter((p) => p.enabled);
  if (id === 'entrance-shielded-blu' && enabled.some((p) => p.kind === 'guard-lower') && reflector?.enabled) {
    warnings.push('Lower Guard and Reflector are both active — their optical planes overlap.');
  }

  project.blueprint = {
    preset: id,
    name: preset.name,
    appliedAt: new Date().toISOString(),
    notes: [...notes],
  };
  return { preset, notes, warnings };
}

/**
 * R2.1 CP3/CP4 — make sure the project has an Output XY detector in the air
 * above the LGP top face (WP-05 §5.3, WP-08). Existing detectors are untouched.
 */
export function ensureOutputDetector(project: ProjectFile): DetectorConfig {
  const existing = project.detectors.find((d) => d.type === 'output-xy');
  if (existing) return existing;
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const detector: DetectorConfig = {
    id: 'det-output',
    name: 'Output XY (LGP top air)',
    type: 'output-xy',
    enabled: true,
    primary: false,
    autoPosition: true,
    position: T / 2 + OUTPUT_DETECTOR_AIR_GAP_MM,
    area: { u: L, v: W },
    grid: { nu: 60, nv: 60 },
    crossings: 'forward',
    classificationFilter: 'all',
    sourceFilter: 'all',
    colorRange: null,
  };
  project.detectors.push(detector);
  return detector;
}

/**
 * The Demo project the app opens with: the R1 BLU geometry with the Entrance
 * Shielded BLU structure applied and the auto solver.
 */
export function createDemoProject(): ProjectFile {
  const project = createDefaultProject();
  applyBluPreset(project, 'entrance-shielded-blu');
  // R2.1 CP4 §8 — Integrated BLU Demo: Linear Gradient 5 % → 35 %, Fast Monte
  // Carlo, Internal (shading edge) + Output (top air) detectors.
  applyExtractionPreset(project, 'gradient-extraction');
  ensureOutputDetector(project);
  project.geometry.lgp = { length: 30, width: 30, thickness: 1.5 };
  project.shading.length = 2;
  project.simulation.solverMode = 'fast';
  project.metadata.name = 'Default Demo — Entrance Shielded BLU (R2.1)';
  project.metadata.description =
    'Edge-lit BLU demo (30 × 30 × 1.5 mm PMMA, 5 × 2 × 1 mm LEDs at 5 mm pitch, 2 mm shading, 98 % reflector) with the Entrance Shielded BLU housing and a Linear Gradient extraction pattern 5 % → 35 % on the LGP bottom face.';
  project.metadata.app = 'LUMINÉA R2.1.0-poc.1';
  project.metadata.engine = 'GEISLI Engine v2.1';
  return project;
}
