/**
 * LUMINÉA Project JSON — versioned schema (R1.0.0).
 *
 * The project file is the single source of truth shared by the geometry kernel,
 * the physics engine, the 3D viewport and the analysis layer. Schema evolution
 * is append-only: new optional fields may be added, existing field names and
 * surface IDs must not change.
 */

export const SCHEMA_VERSION = '1.3.0';
export const SUPPORTED_SCHEMA_VERSIONS = ['1.0.0', '1.1.0', '1.2.0', '1.3.0'];

import { createDefaultParts, ensureParts } from './parts';
import type { PartConfig } from './parts';
import { createExtractionConfig, validateExtraction } from './extraction';
import type { ExtractionConfig } from './extraction';

export type SourceType = 'point' | 'rectangular';
export type DistributionKind = 'lambertian' | 'generalized-lambertian' | 'uniform' | 'custom';
/** RC1 single-axis selector — kept for schema 1.0.0 migration only. */
export type DistributionAxis = 'horizontal' | 'vertical' | 'both';
export type ShadingMode = 'reference' | 'absorbing' | 'reflecting';
/** RC1 shading modes accepted on import and migrated forward. */
export type LegacyShadingMode = 'physical';
/**
 * R2.1 CP3 — detector classification by measurement purpose (WP-05 §5.1):
 *   entrance    — first entry + Fresnel accounting
 *   yz-plane    — internal propagation / mixing (Internal YZ)
 *   xy-surface  — top-surface interface plane
 *   output-xy   — Output XY detector in the air above the LGP top face
 *   xz-section  — centre section through the thickness
 */
export type DetectorType = 'yz-plane' | 'xy-surface' | 'xz-section' | 'entrance' | 'output-xy';
export type CrossingMode = 'forward' | 'backward' | 'net';

export interface LgpConfig {
  /** Length along +X (mm) — entrance at X = 0. */
  length: number;
  /** Width along Y (mm). */
  width: number;
  /** Thickness along Z (mm). */
  thickness: number;
}

export interface MaterialConfig {
  id: string;
  name: string;
  refractiveIndex: number;
  /** Linear absorption coefficient, 1/mm (Beer–Lambert). */
  absorptionCoefficient: number;
}

export interface CustomDistributionSample {
  thetaDeg: number;
  phiDeg: number;
  relativeIntensity: number;
}

export interface DistributionConfig {
  kind: DistributionKind;
  /**
   * RC2 (schema 1.1.0) — independent horizontal half-intensity angle, degrees.
   * The horizontal axis is the LED pitch axis (theta, around +Z).
   */
  horizontalHalfAngleDeg?: number;
  /** RC2 — independent vertical half-intensity angle, degrees (phi, thickness axis). */
  verticalHalfAngleDeg?: number;
  /** RC2 — hard horizontal cut-off, degrees (90 = no cut-off). */
  horizontalCutoffDeg?: number;
  /** RC2 — hard vertical cut-off, degrees (90 = no cut-off). */
  verticalCutoffDeg?: number;
  /** @deprecated RC1 single-axis half-intensity angle, migrated to H/V on import. */
  halfIntensityAngleDeg: number;
  /** @deprecated RC1 single-axis cut-off angle, migrated to H/V on import. */
  cutoffAngleDeg: number;
  /** @deprecated RC1 axis selector, migrated to H/V on import. */
  axis: DistributionAxis;
  custom: CustomDistributionSample[];
  customName?: string;
}

export interface LedArrayConfig {
  id: string;
  name: string;
  count: number;
  /** Centre-to-centre pitch along Y (mm). */
  pitch: number;
  /** Emitting aperture width along Y (mm). */
  emittingWidth: number;
  /** Emitting aperture height along Z (mm). */
  emittingHeight: number;
  /** Air gap between the emitting plane and the LGP entrance face (mm). */
  gap: number;
  /** Additional X offset of the LED plane; positive moves away from the LGP. */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  horizontalTiltDeg: number;
  verticalTiltDeg: number;
  /** Relative optical power per LED (W, normalised). */
  powerPerLed: number;
  sourceType: SourceType;
  distribution: DistributionConfig;
}

export interface ReflectorConfig {
  enabled: boolean;
  /** Extent along X (mm). */
  length: number;
  /** Extent along Y (mm). */
  width: number;
  /** Air gap below the LGP bottom face (mm). */
  airGap: number;
  /** Extension of the reflector towards the LED (negative X), mm. */
  extension: number;
  reflectance: number;
  specularRatio: number;
}

export interface ShadingConfig {
  /** Shading / mixing length measured from X = 0 (mm). */
  length: number;
  /**
   * Optical meaning of the shading boundary (PHY-FIX-06):
   *   reference  — no optical interaction, rays are unaffected
   *   absorbing  — opaque boundary: absorptance A, the rest (1 − A) is
   *                specularly reflected, transmittance is exactly 0
   *   reflecting — opaque boundary: reflectance R, the rest (1 − R) absorbed,
   *                transmittance is exactly 0
   */
  mode: ShadingMode;
  /** Absorptance of the absorbing boundary (1 = ideal absorber). */
  absorptance: number;
  /** Reflectance of the reflecting boundary (0 = fully absorbing). */
  reflectance?: number;
}

export interface SimulationConfig {
  rayCount: number;
  randomSeed: number;
  maxBounces: number;
  minPowerFraction: number;
  minPowerAbs: number;
  /** Include Beer–Lambert bulk absorption in the LGP. */
  bulkAbsorption: boolean;
  /**
   * WO-R2-POC-CORRECTION §5.3 — Solver mode.
   *   deterministic — Fresnel branches are all followed (reference / inspector)
   *   fast          — probabilistic Fresnel + Russian Roulette (large sweeps)
   *   auto          — fast for distribution runs with Guards or ≥2,000 rays
   */
  solverMode?: SolverMode;
}

export type SolverMode = 'deterministic' | 'fast' | 'auto';

/** WO-R2-POC-CORRECTION §8 — user-controlled CAD tessellation quality. */
export interface TessellationConfig {
  preset: 'fast' | 'standard' | 'fine';
  /** Effective linear deflection (mm) — Advanced override of the preset. */
  linearDeflectionMm?: number;
  /** Effective angular deflection (rad) — Advanced override of the preset. */
  angularDeflectionRad?: number;
}

/** WO-R2-POC-CORRECTION §4.4 — the BLU structure preset last applied. */
export interface BlueprintConfig {
  preset: 'open-lgp' | 'entrance-shielded-blu' | 'edge-wrapped-blu';
  name: string;
  appliedAt: string;
  notes: string[];
}

export interface DetectorConfig {
  id: string;
  name: string;
  type: DetectorType;
  enabled: boolean;
  /** The primary detector drives the headline KPI block. Exactly one is primary. */
  primary: boolean;
  /**
   * Primary YZ detector follows `shading.length` (WO-04 §8.3).
   * A manual position clears this flag in the UI but the schema keeps it.
   */
  autoPosition: boolean;
  /**
   * Position of the detector plane along its normal axis (mm):
   *   yz-plane / entrance -> X, xy-surface -> Z, xz-section -> Y.
   */
  position: number;
  /** In-plane size along the detector's u and v axes (mm). */
  area: { u: number; v: number };
  /** Accumulation grid resolution in (u, v). */
  grid: { nu: number; nv: number };
  /** Which crossing direction the detector reports as its flux. */
  crossings: CrossingMode;
  /** Ray classification filter — the classification of the finished ray. */
  classificationFilter: string[] | 'all';
  /** LED / source ID filter. */
  sourceFilter: number[] | 'all';
  /** Fixed heatmap colour range (W/mm²); null = auto per data set. */
  colorRange: { min: number; max: number } | null;
}

export interface AnalysisConfig {
  /** Evaluation ROI along X used by uniformity and the x-scan. */
  roiStartX: number;
  roiEndX: number;
  /** Uniformity threshold (min / max) used for the mixing distance. */
  uniformityThreshold: number;
  /** Consecutive x-stations that must satisfy the threshold. */
  mixingConsecutive: number;
  /**
   * RC1 diagnostic value: rays per bin below which a bin was reported as sparse.
   * RC2 no longer removes bins from the uniformity evaluation (PHY-FIX-01); the
   * value is kept as the confidence reference for the sampling report.
   */
  minCellRays: number;
  /** RC2 — sampling-confidence gate used by mixing distance and sweep ranking. */
  confidence?: ConfidenceThresholds;
  /** Virtual x-scan resolution used for mixing distance and x-profiles. */
  xScanStations: number;
  xScanBins: number;
}

export interface ConfidenceThresholds {
  /** Minimum weighted effective sample size over the evaluation ROI. */
  minEffectiveSamples: number;
  /** Maximum tolerated fraction of zero-hit bins inside the ROI. */
  maxZeroHitRatio: number;
  /** Maximum tolerated relative noise (1/√mean rays per bin). */
  maxRelNoise: number;
  /** Maximum tolerated half-run vs full-run uniformity difference (absolute). */
  maxConvergenceDelta?: number;
}

export interface SavedCase {
  id: string;
  name: string;
  createdAt: string;
  note: string;
  /** SWEEP / KPI snapshot (shape owned by the analysis layer, JSON only). */
  metrics: unknown;
}

export interface ProjectMetadata {
  id: string;
  name: string;
  description: string;
  author: string;
  createdAt: string;
  modifiedAt: string;
  app: string;
  engine: string;
}

/**
 * R2 CP3 (§10) — Effective Serration of a planar entrance face.
 *
 * The equivalent model doubles the horizontal (LED pitch axis, θ) angular
 * spread, keeps the vertical (φ) angle and carries the same optical power. It is
 * mutually exclusive with a physical serration / lenticular CAD surface.
 */
export interface SerrationConfig {
  enabled: boolean;
  /** Reference full angle at half intensity of the planar entrance (deg). */
  referenceFullAngleDeg: number;
  /** Target full angle after the equivalent expansion (deg). */
  targetFullAngleDeg: number;
  /** Horizontal angular expansion factor (2 = ×2). */
  horizontalExpansion: number;
  /** Keep the vertical angle unchanged. */
  preserveVertical: boolean;
  /** Per-ray power is unchanged, so the total optical power is preserved. */
  preservePower: boolean;
}

/**
 * R2 CP4/CP6 (§5, §12) — an imported STEP exchange file kept with the project.
 *
 * The text is the original CAD B-Rep source of every Imported Part: the worker
 * re-imports it after a reload so Export always writes real B-Rep, never the
 * rendering mesh. `.luminea.zip` stores the same exchange as `assembly.step`.
 */
export interface CadSource {
  /** SHA-256 of `stepText` — the imported geometry identity. */
  hash: string;
  fileName: string;
  stepText: string;
  importedAt: string;
  bodyCount: number;
  /** Declared length unit of the file (geometry is read in mm by the kernel). */
  unit: string;
  schema: string;
}

export interface ProjectFile {
  /** 1.0.0 (RC1) … 1.3.0 (R2 CP6). Imported older files are migrated. */
  schemaVersion: string;
  metadata: ProjectMetadata;
  geometry: { lgp: LgpConfig };
  materials: { lgp: MaterialConfig };
  lightSources: LedArrayConfig[];
  reflectors: ReflectorConfig[];
  shading: ShadingConfig;
  detectors: DetectorConfig[];
  simulation: SimulationConfig;
  analysis: AnalysisConfig;
  savedCases: SavedCase[];
  /** R2 CP1 — canonical CAD Part model (schema 1.2.0). */
  parts: PartConfig[];
  /** R2 CP3 — equivalent serration model of the planar entrance face. */
  serration: SerrationConfig;
  /** R2 CP4/CP6 — original STEP sources of the Imported Parts. */
  cadSources: CadSource[];
  /**
   * R2.1 CP1 — Effective Extraction Pattern of the LGP Bottom Surface
   * (WO-R21-EXTRACTION-QA WP-01/WP-02). Append-only: an older project file
   * without this block is migrated to the disabled default.
   */
  extraction: ExtractionConfig;
  /** WO-R2-POC-CORRECTION §8 — tessellation quality of the render/optical mesh. */
  tessellation?: TessellationConfig;
  /** WO-R2-POC-CORRECTION §4.4 — the BLU structure preset last applied. */
  blueprint?: BlueprintConfig;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const DEMO_TIMESTAMP = '2026-12-02T00:00:00.000Z';

/** Section 16 — Default Demo Project (synthetic, not a product specification). */
export function createDefaultProject(): ProjectFile {
  const project: ProjectFile = {
    schemaVersion: SCHEMA_VERSION,
    metadata: {
      id: 'demo-bluelightguide',
      name: 'Default Demo — Edge-lit BLU',
      description:
        'Synthetic edge-lit BLU demo: 30 × 30 × 1.5 mm PMMA light guide, five 2 × 1 mm LEDs at 5 mm pitch, 98 % reflector.',
      author: 'HD2Lab',
      createdAt: DEMO_TIMESTAMP,
      modifiedAt: DEMO_TIMESTAMP,
      app: 'LUMINÉA R2.0.0-poc.2',
      engine: 'GEISLI Engine v2.0',
    },
    geometry: {
      lgp: { length: 30, width: 30, thickness: 1.5 },
    },
    materials: {
      lgp: {
        id: 'pmma',
        name: 'PMMA',
        refractiveIndex: 1.49,
        absorptionCoefficient: 0.0005,
      },
    },
    lightSources: [
      {
        id: 'led-array-1',
        name: 'LED Array 1',
        count: 5,
        pitch: 5,
        emittingWidth: 2,
        emittingHeight: 1,
        gap: 0.2,
        offsetX: 0,
        offsetY: 0,
        offsetZ: 0,
        horizontalTiltDeg: 0,
        verticalTiltDeg: 0,
        powerPerLed: 1,
        sourceType: 'rectangular',
        distribution: {
          kind: 'lambertian',
          horizontalHalfAngleDeg: 60,
          verticalHalfAngleDeg: 60,
          horizontalCutoffDeg: 90,
          verticalCutoffDeg: 90,
          halfIntensityAngleDeg: 60,
          cutoffAngleDeg: 90,
          axis: 'both',
          custom: [],
        },
      },
    ],
    reflectors: [
      {
        enabled: true,
        length: 30,
        width: 30,
        airGap: 0.05,
        extension: 0,
        reflectance: 0.98,
        specularRatio: 0.9,
      },
    ],
    shading: {
      length: 2,
      mode: 'reference',
      absorptance: 1,
      reflectance: 0,
    },
    detectors: createDefaultDetectors(),
    simulation: {
      rayCount: 10000,
      randomSeed: 20261202,
      maxBounces: 128,
      minPowerFraction: 1e-6,
      minPowerAbs: 1e-9,
      bulkAbsorption: true,
      solverMode: 'deterministic',
    },
    analysis: {
      roiStartX: 2,
      roiEndX: 30,
      uniformityThreshold: 0.75,
      mixingConsecutive: 3,
      minCellRays: 3,
      confidence: {
        minEffectiveSamples: 30,
        maxZeroHitRatio: 0.35,
        maxRelNoise: 0.25,
      },
      xScanStations: 32,
      xScanBins: 40,
    },
    savedCases: [],
    parts: [],
    serration: {
      enabled: false,
      referenceFullAngleDeg: 60,
      targetFullAngleDeg: 120,
      horizontalExpansion: 2,
      preserveVertical: true,
      preservePower: true,
    },
    cadSources: [],
    extraction: createExtractionConfig(),
    tessellation: { preset: 'standard' },
  };
  project.parts = createDefaultParts(project);
  return project;
}

/** WO-04 §8.1–8.3 — the four non-invasive detectors of the default project. */
export function createDefaultDetectors(): DetectorConfig[] {
  return [
    {
      id: 'det-primary',
      name: 'Primary Detector (YZ)',
      type: 'yz-plane',
      enabled: true,
      primary: true,
      autoPosition: true,
      position: 2,
      area: { u: 30, v: 1.5 },
      grid: { nu: 60, nv: 12 },
      crossings: 'net',
      classificationFilter: 'all',
      sourceFilter: 'all',
      colorRange: null,
    },
    {
      id: 'det-top',
      name: 'Top Surface (XY)',
      type: 'xy-surface',
      enabled: true,
      primary: false,
      autoPosition: true,
      position: 0.75,
      area: { u: 30, v: 30 },
      grid: { nu: 60, nv: 60 },
      crossings: 'forward',
      classificationFilter: 'all',
      sourceFilter: 'all',
      colorRange: null,
    },
    {
      id: 'det-section',
      name: 'Centre Section (XZ)',
      type: 'xz-section',
      enabled: true,
      primary: false,
      autoPosition: true,
      position: 0,
      area: { u: 30, v: 1.5 },
      grid: { nu: 60, nv: 12 },
      crossings: 'net',
      classificationFilter: 'all',
      sourceFilter: 'all',
      colorRange: null,
    },
    {
      id: 'det-entrance',
      name: 'Entrance Detector',
      type: 'entrance',
      enabled: true,
      primary: false,
      autoPosition: true,
      position: 0,
      area: { u: 30, v: 1.5 },
      grid: { nu: 60, nv: 12 },
      crossings: 'forward',
      classificationFilter: 'all',
      sourceFilter: 'all',
      colorRange: null,
    },
  ];
}

/** Deep clone with JSON semantics — project files only contain JSON values. */
export function cloneProject<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Safely read the active LED array. */
export function activeLed(project: ProjectFile): LedArrayConfig {
  return project.lightSources[0];
}

/** Safely read the active reflector (enabled or not). */
export function activeReflector(project: ProjectFile): ReflectorConfig {
  return (
    project.reflectors[0] ?? {
      enabled: false,
      length: project.geometry.lgp.length,
      width: project.geometry.lgp.width,
      airGap: 0.05,
      extension: 0,
      reflectance: 0.98,
      specularRatio: 0.9,
    }
  );
}

export const DEFAULT_CONFIDENCE: ConfidenceThresholds = {
  minEffectiveSamples: 30,
  maxZeroHitRatio: 0.35,
  maxRelNoise: 0.25,
  maxConvergenceDelta: 0.05,
};

/** Resolved shading boundary — RC1 `physical` is read as `absorbing`. */
export function activeShading(project: ProjectFile): {
  length: number;
  mode: ShadingMode;
  absorptance: number;
  reflectance: number;
} {
  const raw = project.shading.mode as string;
  const mode: ShadingMode =
    raw === 'physical' ? 'absorbing' : raw === 'absorbing' || raw === 'reflecting' ? raw : 'reference';
  return {
    length: Math.max(0, project.shading.length),
    mode,
    absorptance: Math.max(0, Math.min(1, project.shading.absorptance ?? 1)),
    reflectance: Math.max(0, Math.min(1, project.shading.reflectance ?? 0)),
  };
}

export function confidenceThresholds(project: ProjectFile): ConfidenceThresholds {
  return { ...DEFAULT_CONFIDENCE, ...(project.analysis?.confidence ?? {}) };
}

/**
 * Effective H/V emission angles of a distribution.
 *
 * RC2 projects carry independent H/V angles. RC1 projects carry a single
 * half-angle plus an axis selector; they are resolved here so the rest of the
 * engine only ever sees the four independent values (PHY-FIX-04).
 */
export function distributionAngles(spec: DistributionConfig): {
  halfH: number;
  halfV: number;
  cutoffH: number;
  cutoffV: number;
  /** True when the values came from the RC1 single-axis model. */
  legacy: boolean;
} {
  const hasHv =
    isNum(spec.horizontalHalfAngleDeg) &&
    isNum(spec.verticalHalfAngleDeg) &&
    isNum(spec.horizontalCutoffDeg) &&
    isNum(spec.verticalCutoffDeg);
  if (hasHv) {
    return {
      halfH: spec.horizontalHalfAngleDeg as number,
      halfV: spec.verticalHalfAngleDeg as number,
      cutoffH: spec.horizontalCutoffDeg as number,
      cutoffV: spec.verticalCutoffDeg as number,
      legacy: false,
    };
  }
  const half = isNum(spec.halfIntensityAngleDeg) ? spec.halfIntensityAngleDeg : 60;
  const cutoff = isNum(spec.cutoffAngleDeg) ? spec.cutoffAngleDeg : 90;
  switch (spec.axis) {
    case 'horizontal':
      return { halfH: half, halfV: 90, cutoffH: cutoff, cutoffV: 90, legacy: true };
    case 'vertical':
      return { halfH: 90, halfV: half, cutoffH: 90, cutoffV: cutoff, legacy: true };
    default:
      return { halfH: half, halfV: half, cutoffH: cutoff, cutoffV: cutoff, legacy: true };
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface MigrationReport {
  from: string;
  to: string;
  applied: string[];
  warnings: string[];
}

/**
 * Bring an imported project forward to the current schema.
 *
 * Schema evolution is append-only: nothing is renamed, RC1 fields stay in the
 * file and the RC2 fields are filled in next to them (Project Schema §Migration).
 */
export function migrateProject(input: unknown): { project: ProjectFile; migration: MigrationReport } {
  const base = createDefaultProject();
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Partial<ProjectFile>;
  const applied: string[] = [];
  const warnings: string[] = [];
  const from = typeof raw.schemaVersion === 'string' ? raw.schemaVersion : '(missing)';

  const project = cloneProject({
    ...base,
    ...raw,
    metadata: { ...base.metadata, ...(raw.metadata ?? {}) },
    geometry: { lgp: { ...base.geometry.lgp, ...(raw.geometry?.lgp ?? {}) } },
    materials: { lgp: { ...base.materials.lgp, ...(raw.materials?.lgp ?? {}) } },
    lightSources:
      Array.isArray(raw.lightSources) && raw.lightSources.length ? raw.lightSources : base.lightSources,
    reflectors: Array.isArray(raw.reflectors) && raw.reflectors.length ? raw.reflectors : base.reflectors,
    shading: { ...base.shading, ...(raw.shading ?? {}) },
    detectors: Array.isArray(raw.detectors) && raw.detectors.length ? raw.detectors : base.detectors,
    analysis: { ...base.analysis, ...(raw.analysis ?? {}) },
    simulation: { ...base.simulation, ...(raw.simulation ?? {}) },
    savedCases: Array.isArray(raw.savedCases) ? raw.savedCases : [],
    parts:
      Array.isArray(raw.parts) && raw.parts.length ? (raw.parts as PartConfig[]) : [],
    serration: { ...base.serration, ...(raw.serration ?? {}) },
    cadSources: Array.isArray(raw.cadSources) ? raw.cadSources : [],
    extraction: {
      ...createExtractionConfig(),
      ...(raw.extraction ?? {}),
      segments:
        Array.isArray(raw.extraction?.segments) && raw.extraction.segments.length > 0
          ? raw.extraction.segments
          : createExtractionConfig().segments,
      map: raw.extraction?.map ?? null,
    },
    tessellation: { ...base.tessellation, ...(raw.tessellation ?? {}) },
    blueprint: raw.blueprint,
  }) as ProjectFile;

  // R2 CP1 — a 1.0.0 / 1.1.0 project has no Part model yet: derive it from the
  // legacy sections once, then keep the two views in sync.
  const createdParts = ensureParts(project);
  if (createdParts > 0) {
    applied.push(`parts: ${createdParts} CAD Parts derived from the legacy geometry`);
  }

  // RC1 → RC2 distribution: derive independent H/V angles.
  const legacySources = project.lightSources.filter((led) => {
    const d = led.distribution;
    return !(
      isNum(d?.horizontalHalfAngleDeg) &&
      isNum(d?.verticalHalfAngleDeg) &&
      isNum(d?.horizontalCutoffDeg) &&
      isNum(d?.verticalCutoffDeg)
    );
  });
  if (legacySources.length > 0) {
    for (const led of legacySources) {
      const d = led.distribution;
      const angles = distributionAngles(d);
      d.horizontalHalfAngleDeg = angles.halfH;
      d.verticalHalfAngleDeg = angles.halfV;
      d.horizontalCutoffDeg = angles.cutoffH;
      d.verticalCutoffDeg = angles.cutoffV;
    }
    applied.push('distribution: single half-angle/axis → independent H/V angles');
    warnings.push(
      'RC1 single-axis LED distribution was migrated to independent H/V angles (same emitted shape; re-check asymmetric designs).',
    );
  }

  // RC1 shading 'physical' → RC2 'absorbing' + explicit reflectance.
  if ((project.shading.mode as string) === 'physical') {
    project.shading.mode = 'absorbing';
    if (!isNum(project.shading.reflectance)) project.shading.reflectance = 0;
    applied.push('shading: mode "physical" → "absorbing" (Reflectance/Absorptance/Transmittance explicit)');
    warnings.push(
      'RC1 shading mode "physical" was migrated to "absorbing": transmittance is now exactly 0 and the non-absorbed power is reflected.',
    );
  }
  if (!isNum(project.shading.reflectance)) project.shading.reflectance = 0;

  // RC2 analysis confidence gate.
  if (!project.analysis.confidence) {
    project.analysis.confidence = { ...DEFAULT_CONFIDENCE };
    applied.push('analysis: sampling-confidence thresholds added');
  } else {
    project.analysis.confidence = { ...DEFAULT_CONFIDENCE, ...project.analysis.confidence };
  }

  // R2.1 CP1 — a 1.3.0 file has no extraction block: the migrated default is
  // disabled, so an old project keeps producing exactly the old result.
  if (!raw.extraction) {
    applied.push('extraction: disabled default added (LGP Bottom Surface pattern)');
  }

  // Detector filter defaults (schema 1.0.0 files always carried them, but be safe).
  for (const d of project.detectors) {
    if (!Array.isArray(d.classificationFilter) && d.classificationFilter !== 'all') {
      d.classificationFilter = 'all';
    }
    if (!Array.isArray(d.sourceFilter) && d.sourceFilter !== 'all') d.sourceFilter = 'all';
  }

  // R2 CP4 — an imported Part without its STEP source cannot rebuild its B-Rep
  // after a reload; say so instead of pretending the geometry is available.
  const imported = project.parts.filter((p) => p.geometrySource === 'imported');
  const sourceHashes = new Set(project.cadSources.map((s) => s.hash));
  const orphan = imported.filter((p) => p.cad && !sourceHashes.has(p.cad.hash));
  if (orphan.length > 0) {
    warnings.push(
      `${orphan.length} imported Part(s) have no STEP source in the project — re-import the exchange file to restore their B-Rep.`,
    );
  }
  if (project.cadSources.length > 0) {
    applied.push(`cadSources: ${project.cadSources.length} STEP exchange file(s) available for re-import`);
  }

  project.schemaVersion = SCHEMA_VERSION;
  return { project, migration: { from, to: SCHEMA_VERSION, applied, warnings } };
}

export function validateProject(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (typeof input !== 'object' || input === null) {
    return { valid: false, errors: ['Project must be a JSON object.'], warnings };
  }
  const p = input as Partial<ProjectFile>;

  if (!p.schemaVersion) errors.push('schemaVersion is required.');
  else if (!SUPPORTED_SCHEMA_VERSIONS.includes(p.schemaVersion)) {
    errors.push(
      `Unsupported schemaVersion "${p.schemaVersion}". Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}.`,
    );
  }
  if (!p.metadata || typeof p.metadata.name !== 'string') errors.push('metadata.name is required.');
  if (!p.geometry?.lgp) errors.push('geometry.lgp is required.');
  if (!p.materials?.lgp) errors.push('materials.lgp is required.');
  if (!Array.isArray(p.lightSources) || p.lightSources.length === 0) {
    errors.push('lightSources must contain at least one LED array.');
  }
  if (!Array.isArray(p.reflectors) || p.reflectors.length === 0) {
    warnings.push('No reflector defined — reflector-assisted coupling will be zero.');
  }
  if (!p.simulation) errors.push('simulation block is required.');

  if (p.detectors !== undefined && !Array.isArray(p.detectors)) {
    errors.push('detectors must be an array.');
  }
  const detectors = Array.isArray(p.detectors) ? p.detectors : [];
  let primaryCount = 0;
  const detectorIds = new Set<string>();
  for (const [i, d] of detectors.entries()) {
    const tag = `detectors[${i}]`;
    if (typeof d?.id !== 'string' || d.id.length === 0) errors.push(`${tag}.id is required.`);
    else if (detectorIds.has(d.id)) errors.push(`${tag}.id "${d.id}" is duplicated.`);
    else detectorIds.add(d.id);
    if (!['yz-plane', 'xy-surface', 'xz-section', 'entrance', 'output-xy'].includes(d?.type)) {
      errors.push(`${tag}.type must be yz-plane, xy-surface, xz-section, entrance or output-xy.`);
    }
    if (!isNum(d?.position)) errors.push(`${tag}.position must be a finite number.`);
    if (!d?.area || !isNum(d.area.u) || d.area.u <= 0 || !isNum(d.area.v) || d.area.v <= 0) {
      errors.push(`${tag}.area.u and area.v must be > 0 mm.`);
    }
    if (
      !d?.grid ||
      !Number.isInteger(d.grid.nu) ||
      !Number.isInteger(d.grid.nv) ||
      d.grid.nu < 2 ||
      d.grid.nv < 2 ||
      d.grid.nu > 256 ||
      d.grid.nv > 256
    ) {
      errors.push(`${tag}.grid must be integers within 2…256.`);
    }
    if (!['forward', 'backward', 'net'].includes(d?.crossings)) {
      errors.push(`${tag}.crossings must be forward, backward or net.`);
    }
    if (d?.primary) primaryCount++;
  }
  if (detectors.length > 0 && primaryCount === 0) {
    warnings.push('No detector is marked primary — the headline KPI block will use the first enabled detector.');
  }
  if (primaryCount > 1) errors.push('Only one detector may be primary.');

  if (p.analysis) {
    const a = p.analysis;
    if (a.confidence) {
      const c = a.confidence;
      if (!isNum(c.minEffectiveSamples) || c.minEffectiveSamples < 0) {
        errors.push('analysis.confidence.minEffectiveSamples must be ≥ 0.');
      }
      if (!isNum(c.maxZeroHitRatio) || c.maxZeroHitRatio < 0 || c.maxZeroHitRatio > 1) {
        errors.push('analysis.confidence.maxZeroHitRatio must be 0..1.');
      }
      if (!isNum(c.maxRelNoise) || c.maxRelNoise < 0) {
        errors.push('analysis.confidence.maxRelNoise must be ≥ 0.');
      }
    }
    if (!isNum(a.uniformityThreshold) || a.uniformityThreshold <= 0 || a.uniformityThreshold > 1) {
      errors.push('analysis.uniformityThreshold must be within (0, 1].');
    }
    if (!isNum(a.mixingConsecutive) || a.mixingConsecutive < 1) {
      errors.push('analysis.mixingConsecutive must be ≥ 1.');
    }
    if (!isNum(a.minCellRays) || a.minCellRays < 1) errors.push('analysis.minCellRays must be ≥ 1.');
    if (!isNum(a.xScanStations) || a.xScanStations < 4 || a.xScanStations > 400) {
      errors.push('analysis.xScanStations must be within 4…400.');
    }
    if (!isNum(a.xScanBins) || a.xScanBins < 4 || a.xScanBins > 256) {
      errors.push('analysis.xScanBins must be within 4…256.');
    }
  } else {
    warnings.push('analysis block is missing — default ROI and mixing settings are used.');
  }

  const lgp = p.geometry?.lgp;
  if (lgp) {
    if (!isNum(lgp.length) || lgp.length <= 0) errors.push('geometry.lgp.length must be > 0 mm.');
    if (!isNum(lgp.width) || lgp.width <= 0) errors.push('geometry.lgp.width must be > 0 mm.');
    if (!isNum(lgp.thickness) || lgp.thickness <= 0) errors.push('geometry.lgp.thickness must be > 0 mm.');
  }
  const mat = p.materials?.lgp;
  if (mat) {
    if (!isNum(mat.refractiveIndex) || mat.refractiveIndex < 1) {
      errors.push('materials.lgp.refractiveIndex must be ≥ 1.0.');
    }
    if (!isNum(mat.absorptionCoefficient) || mat.absorptionCoefficient < 0) {
      errors.push('materials.lgp.absorptionCoefficient must be ≥ 0 1/mm.');
    }
  }

  for (const [i, led] of (p.lightSources ?? []).entries()) {
    const tag = `lightSources[${i}]`;
    if (!isNum(led.count) || led.count < 1 || !Number.isInteger(led.count)) {
      errors.push(`${tag}.count must be an integer ≥ 1.`);
    }
    if (!isNum(led.pitch) || led.pitch <= 0) errors.push(`${tag}.pitch must be > 0 mm.`);
    if (!isNum(led.emittingWidth) || led.emittingWidth <= 0) {
      errors.push(`${tag}.emittingWidth must be > 0 mm.`);
    }
    if (!isNum(led.emittingHeight) || led.emittingHeight <= 0) {
      errors.push(`${tag}.emittingHeight must be > 0 mm.`);
    }
    if (!isNum(led.gap) || led.gap < 0) errors.push(`${tag}.gap must be ≥ 0 mm.`);
    if (!isNum(led.powerPerLed) || led.powerPerLed < 0) errors.push(`${tag}.powerPerLed must be ≥ 0.`);
    const d = led.distribution;
    if (d) {
      if (!isNum(d.halfIntensityAngleDeg) || d.halfIntensityAngleDeg <= 0 || d.halfIntensityAngleDeg > 90) {
        errors.push(`${tag}.distribution.halfIntensityAngleDeg must be within (0, 90].`);
      }
      if (!isNum(d.cutoffAngleDeg) || d.cutoffAngleDeg <= 0 || d.cutoffAngleDeg > 90) {
        errors.push(`${tag}.distribution.cutoffAngleDeg must be within (0, 90].`);
      }
      const hv: Array<[keyof typeof d, string]> = [
        ['horizontalHalfAngleDeg', 'horizontalHalfAngleDeg'],
        ['verticalHalfAngleDeg', 'verticalHalfAngleDeg'],
        ['horizontalCutoffDeg', 'horizontalCutoffDeg'],
        ['verticalCutoffDeg', 'verticalCutoffDeg'],
      ];
      for (const [key, name] of hv) {
        const value = d[key];
        if (value === undefined) continue;
        if (!isNum(value) || value <= 0 || value > 90) {
          errors.push(`${tag}.distribution.${name} must be within (0, 90].`);
        }
      }
      if (d.kind === 'custom' && (!Array.isArray(d.custom) || d.custom.length === 0)) {
        errors.push(`${tag}.distribution.custom must contain CSV samples.`);
      }
    }
  }

  for (const [i, r] of (p.reflectors ?? []).entries()) {
    const tag = `reflectors[${i}]`;
    if (!isNum(r.reflectance) || r.reflectance < 0 || r.reflectance > 1) {
      errors.push(`${tag}.reflectance must be 0..1.`);
    }
    if (!isNum(r.specularRatio) || r.specularRatio < 0 || r.specularRatio > 1) {
      errors.push(`${tag}.specularRatio must be 0..1.`);
    }
    if (!isNum(r.airGap) || r.airGap < 0) errors.push(`${tag}.airGap must be ≥ 0 mm.`);
  }

  if (p.shading) {
    if (
      !['reference', 'absorbing', 'reflecting', 'physical'].includes(p.shading.mode as string)
    ) {
      errors.push('shading.mode must be reference, absorbing or reflecting.');
    }
    if (!isNum(p.shading.length) || p.shading.length < 0) errors.push('shading.length must be ≥ 0 mm.');
    if (!isNum(p.shading.absorptance) || p.shading.absorptance < 0 || p.shading.absorptance > 1) {
      errors.push('shading.absorptance must be 0..1.');
    }
    if (
      p.shading.reflectance !== undefined &&
      (!isNum(p.shading.reflectance) || p.shading.reflectance < 0 || p.shading.reflectance > 1)
    ) {
      errors.push('shading.reflectance must be 0..1.');
    }
    if (lgp && p.shading.length > lgp.length) {
      warnings.push('shading.length exceeds LGP length — the whole top face is shaded.');
    }
  }
  if (p.simulation) {
    if (!isNum(p.simulation.rayCount) || p.simulation.rayCount < 1) errors.push('simulation.rayCount must be ≥ 1.');
    if (!isNum(p.simulation.maxBounces) || p.simulation.maxBounces < 1) {
      errors.push('simulation.maxBounces must be ≥ 1.');
    }
    if (!isNum(p.simulation.minPowerFraction) || p.simulation.minPowerFraction <= 0) {
      errors.push('simulation.minPowerFraction must be > 0.');
    }
  }

  // R2 CP1 — Part model (optional in an imported 1.1.0 file, filled on migrate).
  if (p.parts !== undefined && !Array.isArray(p.parts)) {
    errors.push('parts must be an array of CAD Parts.');
  }
  const parts = Array.isArray(p.parts) ? p.parts : [];
  const partIds = new Set<string>();
  for (const [i, part] of parts.entries()) {
    const tag = `parts[${i}]`;
    if (typeof part?.id !== 'string' || part.id.length === 0) errors.push(`${tag}.id is required.`);
    else if (partIds.has(part.id)) errors.push(`${tag}.id "${part.id}" is duplicated.`);
    else partIds.add(part.id);
    if (!isNum(part?.geometryRevision) || part.geometryRevision < 1) {
      errors.push(`${tag}.geometryRevision must be ≥ 1.`);
    }
    if (part?.geometrySource === 'native' && !part.native) {
      errors.push(`${tag}.native is required for a native Part.`);
    }
    if (part?.native) {
      const s = part.native.sizeMm;
      if (!s || !isNum(s.x) || !isNum(s.y) || !isNum(s.z) || s.x <= 0 || s.y <= 0 || s.z <= 0) {
        errors.push(`${tag}.native.sizeMm must be positive X/Y/Z.`);
      }
    }
    if (!part?.transform || !part.transform.positionMm || !part.transform.rotationDeg) {
      errors.push(`${tag}.transform (position/rotation) is required.`);
    }
    if (part?.geometrySource === 'imported') {
      if (!part.cad) {
        errors.push(`${tag}.cad is required for an imported Part.`);
      } else {
        if (typeof part.cad.hash !== 'string' || part.cad.hash.length === 0) {
          errors.push(`${tag}.cad.hash is required.`);
        }
        if (typeof part.cad.bodyId !== 'string' || part.cad.bodyId.length === 0) {
          errors.push(`${tag}.cad.bodyId is required.`);
        }
        if (part.cad.faceMapping !== 'preserved' && part.cad.faceMapping !== 'unavailable') {
          errors.push(`${tag}.cad.faceMapping must be preserved or unavailable.`);
        }
      }
    }
    if (part?.faceRoles !== undefined && !Array.isArray(part.faceRoles)) {
      errors.push(`${tag}.faceRoles must be an array.`);
    }
    if (part?.emitters !== undefined && !Array.isArray(part.emitters)) {
      errors.push(`${tag}.emitters must be an array.`);
    }
  }

  // R2 CP4/CP6 — STEP sources of the Imported Parts.
  if (p.cadSources !== undefined && !Array.isArray(p.cadSources)) {
    errors.push('cadSources must be an array.');
  }
  const cadSources = Array.isArray(p.cadSources) ? p.cadSources : [];
  const cadHashes = new Set<string>();
  for (const [i, source] of cadSources.entries()) {
    const tag = `cadSources[${i}]`;
    if (typeof source?.hash !== 'string' || source.hash.length === 0) errors.push(`${tag}.hash is required.`);
    else if (cadHashes.has(source.hash)) errors.push(`${tag}.hash "${source.hash}" is duplicated.`);
    else cadHashes.add(source.hash);
    if (typeof source?.fileName !== 'string') errors.push(`${tag}.fileName is required.`);
    if (typeof source?.stepText !== 'string' || source.stepText.length === 0) {
      errors.push(`${tag}.stepText is required.`);
    }
  }
  for (const [i, part] of parts.entries()) {
    if (part?.geometrySource === 'imported' && part.cad && cadSources.length > 0 && !cadHashes.has(part.cad.hash)) {
      warnings.push(`parts[${i}] references a STEP hash that is not in cadSources — B-Rep cannot be rebuilt.`);
    }
  }

  // R2.1 CP1 — extraction pattern block (optional; older files are migrated).
  if (p.extraction !== undefined) {
    if (typeof p.extraction !== 'object' || p.extraction === null) {
      errors.push('extraction must be an object.');
    } else {
      const check = validateExtraction(p.extraction as ExtractionConfig, p as ProjectFile);
      errors.push(...check.errors);
      warnings.push(...check.warnings);
    }
  }

  // R2 CP3 — serration block.
  if (p.serration) {
    const s = p.serration;
    if (!isNum(s.referenceFullAngleDeg) || s.referenceFullAngleDeg <= 0 || s.referenceFullAngleDeg >= 180) {
      errors.push('serration.referenceFullAngleDeg must be within (0, 180).');
    }
    if (!isNum(s.horizontalExpansion) || s.horizontalExpansion < 1 || s.horizontalExpansion > 4) {
      errors.push('serration.horizontalExpansion must be within 1…4.');
    }
    if (!isNum(s.targetFullAngleDeg) || s.targetFullAngleDeg <= 0 || s.targetFullAngleDeg > 180) {
      errors.push('serration.targetFullAngleDeg must be within (0, 180].');
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Parse, migrate and validate a project JSON string.
 *
 * Schema 1.0.0 (RC1) files are migrated forward in place: the RC1 fields stay in
 * the file, the RC2 H/V distribution angles and explicit shading boundary are
 * filled in next to them, and a Migration Report is returned for the UI.
 */
export function parseProject(json: string): {
  project: ProjectFile;
  validation: ValidationResult;
  migration: MigrationReport;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return {
      project: createDefaultProject(),
      validation: {
        valid: false,
        errors: [`Invalid JSON: ${(err as Error).message}`],
        warnings: [],
      },
      migration: { from: '(invalid)', to: SCHEMA_VERSION, applied: [], warnings: [] },
    };
  }
  const rawValidation = validateProject(parsed);
  const { project, migration } = migrateProject(parsed);
  const validation: ValidationResult = {
    valid: rawValidation.valid,
    errors: rawValidation.errors,
    warnings: [...rawValidation.warnings, ...migration.warnings],
  };
  return { project, validation, migration };
}
