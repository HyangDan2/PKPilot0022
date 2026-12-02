/**
 * LUMINÉA Project JSON — versioned schema (R1.0.0).
 *
 * The project file is the single source of truth shared by the geometry kernel,
 * the physics engine, the 3D viewport and the analysis layer. Schema evolution
 * is append-only: new optional fields may be added, existing field names and
 * surface IDs must not change.
 */

export const SCHEMA_VERSION = '1.0.0';
export const SUPPORTED_SCHEMA_VERSIONS = ['1.0.0'];

export type SourceType = 'point' | 'rectangular';
export type DistributionKind = 'lambertian' | 'generalized-lambertian' | 'uniform' | 'custom';
export type DistributionAxis = 'horizontal' | 'vertical' | 'both';
export type ShadingMode = 'reference' | 'physical';
export type DetectorType = 'yz-plane' | 'xy-surface' | 'xz-section' | 'entrance';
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
  /** Generalized Lambertian half-intensity (FWHM/2) angle, degrees. */
  halfIntensityAngleDeg: number;
  /** Hard cut-off angle, degrees (90 = no cut-off). */
  cutoffAngleDeg: number;
  /** Which axis the 1-D distribution is applied to; 'both' = rotationally symmetric. */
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
  mode: ShadingMode;
  /** Absorptance of the physical shading boundary (1 = ideal absorber). */
  absorptance: number;
}

export interface SimulationConfig {
  rayCount: number;
  randomSeed: number;
  maxBounces: number;
  minPowerFraction: number;
  minPowerAbs: number;
  /** Include Beer–Lambert bulk absorption in the LGP. */
  bulkAbsorption: boolean;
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
  /** Minimum rays per bin for a cell to enter the uniformity statistics. */
  minCellRays: number;
  /** Virtual x-scan resolution used for mixing distance and x-profiles. */
  xScanStations: number;
  xScanBins: number;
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

export interface ProjectFile {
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
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const DEMO_TIMESTAMP = '2026-12-02T00:00:00.000Z';

/** Section 16 — Default Demo Project (synthetic, not a product specification). */
export function createDefaultProject(): ProjectFile {
  return {
    schemaVersion: SCHEMA_VERSION,
    metadata: {
      id: 'demo-bluelightguide',
      name: 'Default Demo — Edge-lit BLU',
      description:
        'Synthetic edge-lit BLU demo: 30 × 30 × 1.5 mm PMMA light guide, five 2 × 1 mm LEDs at 5 mm pitch, 98 % reflector.',
      author: 'HD2Lab',
      createdAt: DEMO_TIMESTAMP,
      modifiedAt: DEMO_TIMESTAMP,
      app: 'LUMINÉA R1.0.0',
      engine: 'GEISLI Engine v1.0',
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
    },
    detectors: createDefaultDetectors(),
    simulation: {
      rayCount: 10000,
      randomSeed: 20261202,
      maxBounces: 128,
      minPowerFraction: 1e-6,
      minPowerAbs: 1e-9,
      bulkAbsorption: true,
    },
    analysis: {
      roiStartX: 2,
      roiEndX: 30,
      uniformityThreshold: 0.75,
      mixingConsecutive: 3,
      minCellRays: 3,
      xScanStations: 32,
      xScanBins: 40,
    },
    savedCases: [],
  };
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

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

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
    if (!['yz-plane', 'xy-surface', 'xz-section', 'entrance'].includes(d?.type)) {
      errors.push(`${tag}.type must be yz-plane, xy-surface, xz-section or entrance.`);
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
    if (!isNum(p.shading.length) || p.shading.length < 0) errors.push('shading.length must be ≥ 0 mm.');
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

  return { valid: errors.length === 0, errors, warnings };
}

/** Parse and validate a project JSON string. */
export function parseProject(json: string): { project: ProjectFile; validation: ValidationResult } {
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
    };
  }
  const validation = validateProject(parsed);
  const project = validation.valid
    ? (parsed as ProjectFile)
    : { ...createDefaultProject(), ...(parsed as Partial<ProjectFile>) };
  // Forward compatibility: older files may not carry the P3+ blocks.
  const defaults = createDefaultProject();
  if (!Array.isArray(project.detectors) || project.detectors.length === 0) {
    project.detectors = defaults.detectors;
  }
  if (!project.analysis) project.analysis = defaults.analysis;
  if (!Array.isArray(project.savedCases)) project.savedCases = [];
  if (!validation.valid) {
    // Keep the demo values as a safe base for any missing/invalid block.
    const base = createDefaultProject();
    const p = parsed as Partial<ProjectFile>;
    project.geometry = { lgp: { ...base.geometry.lgp, ...(p.geometry?.lgp ?? {}) } };
    project.materials = { lgp: { ...base.materials.lgp, ...(p.materials?.lgp ?? {}) } };
    project.lightSources = p.lightSources?.length ? p.lightSources : base.lightSources;
    project.reflectors = p.reflectors?.length ? p.reflectors : base.reflectors;
    project.shading = { ...base.shading, ...(p.shading ?? {}) };
    project.detectors = Array.isArray(p.detectors) && p.detectors.length ? (p.detectors as DetectorConfig[]) : base.detectors;
    project.analysis = { ...base.analysis, ...(p.analysis ?? {}) };
    project.savedCases = Array.isArray(p.savedCases) ? p.savedCases : [];
    project.simulation = { ...base.simulation, ...(p.simulation ?? {}) };
  }
  return { project, validation };
}
