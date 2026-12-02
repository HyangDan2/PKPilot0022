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

export interface AnalysisConfig {
  /** Evaluation ROI used by later analysis phases. */
  roiStartX: number;
  roiEndX: number;
  uniformityThreshold: number;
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
  /** Reserved for P3 — the schema keeps the slot so files stay forward-compatible. */
  detectors: unknown[];
  simulation: SimulationConfig;
  analysis: AnalysisConfig;
  savedCases: unknown[];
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
    detectors: [],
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
      uniformityThreshold: 0.9,
    },
    savedCases: [],
  };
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
  if (!validation.valid) {
    // Keep the demo values as a safe base for any missing/invalid block.
    const base = createDefaultProject();
    const p = parsed as Partial<ProjectFile>;
    project.geometry = { lgp: { ...base.geometry.lgp, ...(p.geometry?.lgp ?? {}) } };
    project.materials = { lgp: { ...base.materials.lgp, ...(p.materials?.lgp ?? {}) } };
    project.lightSources = p.lightSources?.length ? p.lightSources : base.lightSources;
    project.reflectors = p.reflectors?.length ? p.reflectors : base.reflectors;
    project.shading = { ...base.shading, ...(p.shading ?? {}) };
    project.simulation = { ...base.simulation, ...(p.simulation ?? {}) };
  }
  return { project, validation };
}
