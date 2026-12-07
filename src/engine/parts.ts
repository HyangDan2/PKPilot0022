/**
 * GEISLI Engine v2.0 — CP1: Part-based CAD model and the single geometry source
 * of truth (WO-R2-POC-CAD §2, §3, §4).
 *
 * Every optical body of the assembly is an independent CAD Part:
 *
 *   LGP · LED Array (+ one Part per LED instance) · Reflector
 *   Upper / Lower / Rear / End / Left / Right Guard · Imported CAD Part
 *
 * A Part carries identity, geometry source, transform, Geometry Revision,
 * material, Optical Role, Optical Properties, Enabled and Visibility.
 *
 * Geometry Revision rules
 * -----------------------
 *  - Only a *geometry* change (size, transform, imported shape) bumps the
 *    revision. Editing a material or an optical property must never force a
 *    re-tessellation (§13).
 *  - The CAD B-Rep description, the Rendering Mesh and the Optical Intersection
 *    geometry of one Part are produced from the same Part + revision, and every
 *    one of the three records carries that revision. There is no second source.
 *
 * Compatibility
 * -------------
 * The R1 project sections (`geometry.lgp`, `lightSources[0]`, `reflectors[0]`)
 * remain the schema contract used by the existing workbench and its saved
 * projects. `parts` is the canonical Part model; the legacy sections are a
 * mirror synchronised in both directions at the single mutation boundary
 * (`reconcileParts`, called by the app's `update()` and on project load).
 */
import type { ProjectFile } from './project';
import type { Vec3 } from './types';
import { vec3 } from './vec3';

export type PartKind =
  | 'lgp'
  | 'led-array'
  | 'led'
  | 'reflector'
  | 'guard-upper'
  | 'guard-lower'
  | 'guard-rear'
  | 'guard-end'
  | 'guard-left'
  | 'guard-right'
  | 'imported';

export type GeometrySource = 'native' | 'imported';

/** Optical Role assigned to a CAD Body (WO §7). */
export type OpticalRole =
  | 'dielectric'
  | 'reflector'
  | 'absorber'
  | 'guard'
  | 'led-emitter'
  | 'non-optical';

/** Entrance / inner surface model of a native Part (CP3 §10 conflict rule). */
export type PartSurfaceModel = 'planar' | 'serration' | 'lenticular';

export interface PartTransform {
  positionMm: Vec3;
  rotationDeg: Vec3;
}

export interface NativePartGeometry {
  /** Kernel primitive. A native Part is an axis-aligned box in its local frame. */
  primitive: 'box';
  /** Local-space X/Y/Z size (mm). */
  sizeMm: Vec3;
  /** Surface model of the inner / entrance face. */
  surface: PartSurfaceModel;
}

/** Reference to the CAD body an imported Part was created from (CP4 exchange). */
export interface CadShapeRef {
  sourceFile: string;
  bodyId: string;
  units: 'mm';
  /** Content hash of the imported STEP — the imported geometry identity. */
  hash: string;
  /**
   * CP4 §5 — whether the Face identity of the previous geometry survives the
   * exchange. A different Body (or a native → imported replacement) cannot
   * preserve Face Mapping, so per-Face Optical Roles are cleared and must be
   * reassigned instead of being inherited silently.
   */
  faceMapping: 'preserved' | 'unavailable';
  /** Number of B-Rep faces of the imported body. */
  faces: number;
  /** Local bounding box of the imported body (mm, before the Part transform). */
  bboxMm: { min: Vec3; max: Vec3; size: Vec3 };
  /** Declared length unit of the source exchange file (the kernel reads mm). */
  sourceUnit: string;
}

/** CP5 §7 — an Optical Role override on one B-Rep Face of a Body. */
export interface PartFaceAssignment {
  faceId: string;
  role: OpticalRole;
  /** Physical surface model of a dielectric Face (serration conflict rule). */
  surface?: PartSurfaceModel;
}

/** CP5 §7 — an emitting Face of an imported LED Emitter body. */
export interface PartEmitter {
  faceId: string;
  enabled: boolean;
  /** Radiated power of this Face (W). */
  powerW: number;
  /** Emission origin (world centre of the Face) and direction (unit). */
  origin: Vec3;
  direction: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  uSizeMm: number;
  vSizeMm: number;
  /** Half-intensity angle of the emitted cone (degrees). */
  halfAngleDeg: number;
}

export interface PartOpticalProperties {
  /** Dielectric Body: refractive index (dimensionless). */
  refractiveIndex?: number;
  /** Dielectric Body: linear absorption coefficient, 1/mm. */
  absorptionCoefficient?: number;
  /** Reflector / Guard: total reflectance 0..1. */
  reflectance?: number;
  /** Reflector / Guard: diffuse share of the reflected power 0..1. */
  diffuseRatio?: number;
  /** Absorber: absorptance 0..1 (the remainder is reflected when it matters). */
  absorptance?: number;
}

export interface PartConfig {
  /** Stable Part ID — the key stored in the project and the assembly mapping. */
  id: string;
  name: string;
  kind: PartKind;
  geometrySource: GeometrySource;
  /** Native geometry description (present when geometrySource === 'native'). */
  native?: NativePartGeometry;
  /** Imported CAD reference (present when geometrySource === 'imported'). */
  cad?: CadShapeRef;
  transform: PartTransform;
  /** Bumped only by a geometry change; read by B-Rep, mesh and intersection. */
  geometryRevision: number;
  /** Material preset id (LGP material presets, or a housing material name). */
  material: string;
  opticalRole: OpticalRole;
  opticalProperties: PartOpticalProperties;
  enabled: boolean;
  visible: boolean;
  /**
   * WO-R2-POC-CORRECTION §3.2 — air gap of a Guard, measured from the LGP
   * boundary to the Guard's optical inner surface (mm). The solid centre is
   * derived from it, so changing the wall thickness never changes the gap.
   */
  airGapMm?: number;
  /**
   * WO-R2-POC-CORRECTION §4.3 — the Upper Guard length follows the shading
   * length until the user sets a manual length (auto-follow released).
   */
  autoFollow?: boolean;
  /** LED instance: the Part whose geometry this instance shares. */
  instanceOf?: string;
  /** LED instance: stable light-source index used by filters and emission. */
  lightSourceId?: number;
  /** CP5 — per-Face Optical Role overrides of an imported Body. */
  faceRoles?: PartFaceAssignment[];
  /** CP5 — emitting Faces when the role is LED Emitter. */
  emitters?: PartEmitter[];
}

export const PART_LABEL: Record<PartKind, string> = {
  lgp: 'LGP',
  'led-array': 'LED Array',
  led: 'LED',
  reflector: 'Reflector',
  'guard-upper': 'Upper Guard',
  'guard-lower': 'Lower Guard',
  'guard-rear': 'Rear Guard',
  'guard-end': 'End Guard',
  'guard-left': 'Left Guard',
  'guard-right': 'Right Guard',
  imported: 'Imported CAD Part',
};

export const OPTICAL_ROLE_LABEL: Record<OpticalRole, string> = {
  dielectric: 'Dielectric',
  reflector: 'Reflector',
  absorber: 'Absorber',
  guard: 'Guard',
  'led-emitter': 'LED Emitter',
  'non-optical': 'Non-optical Reference',
};

export const GUARD_KINDS: PartKind[] = [
  'guard-upper',
  'guard-lower',
  'guard-rear',
  'guard-end',
  'guard-left',
  'guard-right',
];

export const isGuardKind = (kind: PartKind): boolean => GUARD_KINDS.includes(kind);

/** Default guard geometry / optics. Guards are created disabled so that the */
/** R1 workbench baseline is unchanged until a guard is switched on. */
export const GUARD_DEFAULTS = {
  gapMm: 0.1,
  thicknessMm: 0.5,
  reflectance: 0.85,
  diffuseRatio: 0.9,
} as const;

/** WO-R2-POC-CORRECTION §8 — Tessellation Quality presets (initial linear deflection). */
export type TessellationPreset = 'fast' | 'standard' | 'fine';

export const TESSELATION_PRESETS: Record<
  TessellationPreset,
  { id: TessellationPreset; label: string; linearDeflectionMm: number; angularDeflectionRad: number }
> = {
  fast: { id: 'fast', label: 'Fast', linearDeflectionMm: 0.2, angularDeflectionRad: 0.5 },
  standard: { id: 'standard', label: 'Standard', linearDeflectionMm: 0.05, angularDeflectionRad: 0.3 },
  fine: { id: 'fine', label: 'Fine', linearDeflectionMm: 0.01, angularDeflectionRad: 0.15 },
};

export interface TessellationQuality {
  preset: TessellationPreset;
  /** Effective linear deflection actually used by the CAD kernel (mm). */
  linearDeflectionMm: number;
  /** Effective angular deflection (rad). */
  angularDeflectionRad: number;
}

/** Resolve the project tessellation setting into the kernel parameters. */
export function tessellationQuality(project: {
  tessellation?: { preset?: TessellationPreset; linearDeflectionMm?: number; angularDeflectionRad?: number };
}): TessellationQuality {
  const stored = project.tessellation;
  const preset = stored?.preset ?? 'standard';
  const base = TESSELATION_PRESETS[preset] ?? TESSELATION_PRESETS.standard;
  return {
    preset,
    linearDeflectionMm: stored?.linearDeflectionMm ?? base.linearDeflectionMm,
    angularDeflectionRad: stored?.angularDeflectionRad ?? base.angularDeflectionRad,
  };
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const round = (v: number): number => Math.round(v * 1e6) / 1e6;

const ledPlaneX = (project: ProjectFile): number => {
  const led = project.lightSources[0];
  return -(led.gap + Math.max(0, led.offsetX));
};

const ledInstanceY = (project: ProjectFile, index: number): number => {
  const led = project.lightSources[0];
  return (index - (led.count - 1) / 2) * led.pitch + led.offsetY;
};

/** Default assembly. Native LGP / LED / Reflector + six Guards. */
export function createDefaultParts(project: ProjectFile): PartConfig[] {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const led = project.lightSources[0];
  const reflector = project.reflectors[0] ?? {
    enabled: false,
    length: L,
    width: W,
    airGap: 0.05,
    extension: 0,
    reflectance: 0.98,
    specularRatio: 0.9,
  };
  const material = project.materials.lgp;
  const parts: PartConfig[] = [];

  parts.push({
    id: 'part-lgp',
    name: 'LGP',
    kind: 'lgp',
    geometrySource: 'native',
    native: {
      primitive: 'box',
      sizeMm: vec3(L, W, T),
      surface: 'planar',
    },
    transform: { positionMm: vec3(L / 2, 0, 0), rotationDeg: vec3(0, 0, 0) },
    geometryRevision: 1,
    material: material.id,
    opticalRole: 'dielectric',
    opticalProperties: {
      refractiveIndex: material.refractiveIndex,
      absorptionCoefficient: material.absorptionCoefficient,
    },
    enabled: true,
    visible: true,
  });

  const ledPlane = ledPlaneX(project);
  parts.push({
    id: 'part-led-array',
    name: 'LED Array',
    kind: 'led-array',
    geometrySource: 'native',
    native: {
      primitive: 'box',
      // One instance geometry: a 0.7 mm deep emitter body.
      sizeMm: vec3(0.7, led.emittingWidth, led.emittingHeight),
      surface: 'planar',
    },
    transform: {
      positionMm: vec3(ledPlane - 0.35, led.offsetY, led.offsetZ),
      rotationDeg: vec3(0, 0, 0),
    },
    geometryRevision: 1,
    material: 'led',
    opticalRole: 'led-emitter',
    opticalProperties: { reflectance: 0 },
    enabled: true,
    visible: true,
  });

  for (let i = 0; i < led.count; i++) {
    parts.push({
      id: `part-led-${i + 1}`,
      name: `LED ${i + 1}`,
      kind: 'led',
      geometrySource: 'native',
      native: {
        primitive: 'box',
        sizeMm: vec3(0.7, led.emittingWidth, led.emittingHeight),
        surface: 'planar',
      },
      transform: {
        positionMm: vec3(ledPlane - 0.35, ledInstanceY(project, i), led.offsetZ),
        rotationDeg: vec3(led.horizontalTiltDeg, led.verticalTiltDeg, 0),
      },
      geometryRevision: 1,
      material: 'led',
      opticalRole: 'led-emitter',
      opticalProperties: { reflectance: 0 },
      enabled: true,
      visible: true,
      instanceOf: 'part-led-array',
      lightSourceId: i,
    });
  }

  parts.push({
    id: 'part-reflector',
    name: 'Reflector',
    kind: 'reflector',
    geometrySource: 'native',
    native: {
      primitive: 'box',
      sizeMm: vec3(reflector.length, reflector.width, 0.05),
      surface: 'planar',
    },
    transform: {
      positionMm: vec3(
        -reflector.extension + reflector.length / 2,
        0,
        -T / 2 - Math.max(reflector.airGap, 1e-5) - 0.025,
      ),
      rotationDeg: vec3(0, 0, 0),
    },
    geometryRevision: 1,
    material: 'reflector-film',
    opticalRole: 'reflector',
    opticalProperties: {
      reflectance: reflector.reflectance,
      diffuseRatio: 1 - reflector.specularRatio,
    },
    enabled: reflector.enabled,
    visible: true,
  });

  parts.push(...createGuardParts(project));
  return parts;
}

/**
 * WO-R2-POC-CORRECTION §3.2 — geometry of one Guard from its placement contract.
 *
 * `transform.positionMm` is the SOLID CENTRE of the Guard box (the same point the
 * CAD B-Rep and the viewport mesh are built around). The optical inner surface is
 * the B-Rep face closest to the LGP cavity, computed in `guardSurface` from the
 * solid centre, the wall thickness and the rotation. `airGapMm` is always the
 * distance from the LGP boundary to that inner face, so a thickness change never
 * moves the optical boundary.
 */
export interface GuardLayout {
  kind: PartKind;
  /** Solid centre (mm). */
  center: Vec3;
  /** Local box size (mm). */
  size: Vec3;
  /** Unit normal of the inner face, pointing into the cavity. */
  innerNormal: Vec3;
  /** Air gap from the LGP boundary to the inner face (mm). */
  airGapMm: number;
}

/** Local inner-face normal of a Guard kind (cavity-facing, before rotation). */
export const GUARD_INNER_NORMAL: Record<string, Vec3> = {
  'guard-upper': vec3(0, 0, -1),
  'guard-lower': vec3(0, 0, 1),
  'guard-rear': vec3(1, 0, 0),
  'guard-end': vec3(-1, 0, 0),
  'guard-left': vec3(0, 1, 0),
  'guard-right': vec3(0, -1, 0),
};

/** Thickness axis of a Guard kind (index 0 = X, 1 = Y, 2 = Z). */
const GUARD_THICKNESS_AXIS: Record<string, 0 | 1 | 2> = {
  'guard-upper': 2,
  'guard-lower': 2,
  'guard-rear': 0,
  'guard-end': 0,
  'guard-left': 1,
  'guard-right': 1,
};

/** Wall thickness of a Guard along its inner-face normal (mm). */
export function guardWallThickness(part: PartConfig): number {
  const axis = GUARD_THICKNESS_AXIS[part.kind] ?? 2;
  const size = part.native?.sizeMm;
  const fallback = GUARD_DEFAULTS.thicknessMm;
  if (!size) return fallback;
  return axis === 0 ? size.x : axis === 1 ? size.y : size.z;
}

/**
 * Default layout of a Guard in the R1 baseline: full-length housing around the
 * LGP with the documented air gap. Presets override the coverage extents.
 */
export function guardLayout(project: ProjectFile, kind: PartKind): GuardLayout {
  const { length: L, width: W, thickness: T } = project.geometry.lgp;
  const gap = GUARD_DEFAULTS.gapMm;
  const wall = GUARD_DEFAULTS.thicknessMm;
  const ledPlane = ledPlaneX(project);
  switch (kind) {
    case 'guard-upper':
      return {
        kind,
        center: vec3(L / 2, 0, T / 2 + gap + wall / 2),
        size: vec3(L, W, wall),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    case 'guard-lower':
      return {
        kind,
        center: vec3(L / 2, 0, -T / 2 - gap - wall / 2),
        size: vec3(L, W, wall),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    case 'guard-rear':
      return {
        kind,
        center: vec3(ledPlane - gap - wall / 2, 0, 0),
        size: vec3(wall, W, T),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    case 'guard-end':
      return {
        kind,
        center: vec3(L + gap + wall / 2, 0, 0),
        size: vec3(wall, W, T),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    case 'guard-left':
      return {
        kind,
        center: vec3(L / 2, -(W / 2 + gap + wall / 2), 0),
        size: vec3(L, wall, T),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    case 'guard-right':
      return {
        kind,
        center: vec3(L / 2, W / 2 + gap + wall / 2, 0),
        size: vec3(L, wall, T),
        innerNormal: GUARD_INNER_NORMAL[kind],
        airGapMm: gap,
      };
    default:
      return {
        kind,
        center: vec3(L / 2, 0, 0),
        size: vec3(wall, wall, wall),
        innerNormal: vec3(0, 0, -1),
        airGapMm: gap,
      };
  }
}

/** The six Guard Parts in cavity-local placement, created disabled (§CP2). */
export function createGuardParts(project: ProjectFile): PartConfig[] {
  const { reflectance, diffuseRatio } = GUARD_DEFAULTS;
  return GUARD_KINDS.map((kind) => {
    const layout = guardLayout(project, kind);
    return {
      id: `part-${kind}`,
      name: PART_LABEL[kind],
      kind,
      geometrySource: 'native' as const,
      native: { primitive: 'box' as const, sizeMm: { ...layout.size }, surface: 'planar' as const },
      transform: { positionMm: { ...layout.center }, rotationDeg: vec3(0, 0, 0) },
      geometryRevision: 1,
      material: 'housing-diffuse-white',
      opticalRole: 'guard' as const,
      opticalProperties: { reflectance, diffuseRatio, absorptance: 1 - reflectance },
      airGapMm: layout.airGapMm,
      autoFollow: false,
      enabled: false,
      visible: true,
    };
  });
}

/**
 * Re-derive a Guard's solid centre when the LGP extents, its wall thickness or
 * its air gap change, keeping its coverage and orientation.
 *
 * The optical inner face is what stays attached to the cavity: the solid centre
 * moves so that `innerFace = LGP boundary + airGap` for the current thickness.
 */
export function placeGuard(project: ProjectFile, part: PartConfig): void {
  if (!isGuardKind(part.kind) || !part.native) return;
  const { width: W, thickness: T } = project.geometry.lgp;
  const size = part.native.sizeMm;
  const wall = guardWallThickness(part);
  const gap = Math.max(0, part.airGapMm ?? GUARD_DEFAULTS.gapMm);
  const ledPlane = ledPlaneX(project);
  const normal = GUARD_INNER_NORMAL[part.kind] ?? vec3(0, 0, -1);
  const half = wall / 2;
  // ---- coverage along the span the Guard wraps --------------------------
  // xMin/xMax of the wrapped span, used for the Guards that run along X.
  const lgpXMin = 0;
  const lgpXMax = lgpExitX(project);
  const cavityXMin = Math.min(ledPlane - gap, lgpXMin);
  const spanFor = (): { xMin: number; xMax: number } => {
    if (part.autoFollow) {
      switch (part.kind) {
        case 'guard-upper':
          return { xMin: cavityXMin, xMax: Math.max(cavityXMin + 0.1, project.shading.length) };
        default:
          return { xMin: cavityXMin, xMax: lgpXMax };
      }
    }
    return {
      xMin: part.transform.positionMm.x - size.x / 2,
      xMax: part.transform.positionMm.x + size.x / 2,
    };
  };
  const span = spanFor();
  const spanCentreX = (span.xMin + span.xMax) / 2;
  size.x = Math.max(0.1, span.xMax - span.xMin);

  // ---- inner-face origin on the cavity boundary --------------------------
  let innerOrigin: Vec3;
  switch (part.kind) {
    case 'guard-upper':
      innerOrigin = vec3(spanCentreX, 0, T / 2 + gap);
      break;
    case 'guard-lower':
      innerOrigin = vec3(spanCentreX, 0, -T / 2 - gap);
      break;
    case 'guard-rear':
      innerOrigin = vec3(ledPlane - gap, 0, 0);
      break;
    case 'guard-end':
      innerOrigin = vec3(lgpXMax + gap, 0, 0);
      break;
    case 'guard-left':
      innerOrigin = vec3(spanCentreX, -(W / 2 + gap), 0);
      break;
    case 'guard-right':
      innerOrigin = vec3(spanCentreX, W / 2 + gap, 0);
      break;
    default:
      return;
  }
  // Solid centre = inner face + half thickness opposite the inner normal.
  part.transform.positionMm = vec3(
    innerOrigin.x - normal.x * half,
    innerOrigin.y - normal.y * half,
    innerOrigin.z - normal.z * half,
  );
}

/** Exit end of the LGP Part (mm) — the B-Rep extent, not a UI constant. */
export function lgpExitX(project: ProjectFile): number {
  const lgp = lgpPart(project);
  if (!lgp?.native) return project.geometry.lgp.length;
  return lgp.transform.positionMm.x + lgp.native.sizeMm.x / 2;
}

export const partById = (project: ProjectFile, id: string): PartConfig | undefined =>
  project.parts.find((p) => p.id === id);

export const lgpPart = (project: ProjectFile): PartConfig | undefined =>
  project.parts.find((p) => p.kind === 'lgp');

export const guardParts = (project: ProjectFile): PartConfig[] =>
  project.parts.filter((p) => isGuardKind(p.kind));

export const enabledGuardParts = (project: ProjectFile): PartConfig[] =>
  guardParts(project).filter((p) => p.enabled);

/**
 * Create every Part the model requires when it is missing (schema migration and
 * the individual LED instances after a LED count change). Additive only: an
 * existing Part is never replaced, so its Geometry Revision survives.
 */
export function ensureParts(
  project: ProjectFile,
  options: { restoreDefaults?: boolean } = {},
): number {
  if (!Array.isArray(project.parts)) project.parts = [];
  const before = project.parts.length;
  if (project.parts.length === 0) {
    project.parts = createDefaultParts(project);
    return project.parts.length;
  }
  const has = (id: string): boolean => project.parts.some((p) => p.id === id);
  if (!has('part-lgp')) project.parts.unshift(createDefaultParts(project)[0]);
  // Migration restores the whole default assembly; a live edit (where a Part may
  // have been deleted on purpose) only fills the LED instances of the array.
  if (options.restoreDefaults !== false) {
    const defaults = createDefaultParts(project);
    for (const part of defaults) {
      if (!has(part.id)) project.parts.push(part);
    }
  }
  // LED instances follow the LED count (add missing, never delete silently).
  for (let i = 0; i < project.lightSources[0].count; i++) {
    const id = `part-led-${i + 1}`;
    if (!has(id)) {
      const template = project.parts.find((p) => p.kind === 'led-array');
      const ledPlane = ledPlaneX(project);
      const led = project.lightSources[0];
      project.parts.push({
        id,
        name: `LED ${i + 1}`,
        kind: 'led',
        geometrySource: 'native',
        native: {
          primitive: 'box',
          sizeMm: template?.native?.sizeMm
            ? { ...template.native.sizeMm }
            : vec3(0.7, led.emittingWidth, led.emittingHeight),
          surface: 'planar',
        },
        transform: {
          positionMm: vec3(ledPlane - 0.35, ledInstanceY(project, i), led.offsetZ),
          rotationDeg: vec3(0, 0, 0),
        },
        geometryRevision: 1,
        material: 'led',
        opticalRole: 'led-emitter',
        opticalProperties: { reflectance: 0 },
        enabled: true,
        visible: true,
        instanceOf: 'part-led-array',
        lightSourceId: i,
      });
    }
  }
  return project.parts.length - before;
}

/** Bump a Part's Geometry Revision — the only way geometry identity changes. */
export function bumpGeometry(part: PartConfig): void {
  part.geometryRevision += 1;
}

export interface ReconcileReport {
  legacyToParts: string[];
  partsToLegacy: string[];
  created: number;
}

/**
 * Single mutation boundary between the Part model and the R1 legacy sections.
 *
 * `before` is the previous project (the app's `update()` has it). A legacy field
 * that changed is pushed into its Part and bumps that Part's revision; the
 * legacy sections are then written back from the Parts, so both views always
 * agree and only one of them can be edited per change.
 */
export function reconcileParts(project: ProjectFile, before?: ProjectFile): ReconcileReport {
  const created = ensureParts(project, { restoreDefaults: false });
  const legacyToParts: string[] = [];
  const partsToLegacy: string[] = [];
  const lgp = lgpPart(project);
  const ledArray = project.parts.find((p) => p.kind === 'led-array');
  const reflectorPart = project.parts.find((p) => p.kind === 'reflector');
  const g = project.geometry.lgp;

  if (lgp?.native) {
    const prev = before?.geometry.lgp;
    const changed =
      !prev || prev.length !== g.length || prev.width !== g.width || prev.thickness !== g.thickness;
    if (changed) {
      const size = lgp.native.sizeMm;
      if (size.x !== g.length || size.y !== g.width || size.z !== g.thickness) {
        lgp.native.sizeMm = vec3(g.length, g.width, g.thickness);
        lgp.transform.positionMm = vec3(g.length / 2, lgp.transform.positionMm.y, 0);
        bumpGeometry(lgp);
        // Guards follow the new LGP extents through their placement contract:
        // the air gap is kept, the wall thickness is kept, and a Guard whose
        // length is linked to the shading length follows it (§3.2, §4.3).
        const newL = g.length;
        const prevL = before?.geometry.lgp.length ?? newL;
        for (const part of guardParts(project)) {
          if (!part.native) continue;
          // A Guard that spanned the old LGP length spans the new one.
          if (
            (part.kind === 'guard-upper' || part.kind === 'guard-lower' || part.kind === 'guard-left' || part.kind === 'guard-right') &&
            Math.abs(part.native.sizeMm.x - prevL) < 1e-6
          ) {
            part.native.sizeMm = { ...part.native.sizeMm, x: newL };
            part.transform.positionMm = { ...part.transform.positionMm, x: newL / 2 };
          }
          const previousState = {
            position: { ...part.transform.positionMm },
            size: { ...part.native.sizeMm },
          };
          placeGuard(project, part);
          const moved =
            previousState.position.x !== part.transform.positionMm.x ||
            previousState.position.y !== part.transform.positionMm.y ||
            previousState.position.z !== part.transform.positionMm.z ||
            previousState.size.x !== part.native.sizeMm.x;
          if (moved) bumpGeometry(part);
        }
        legacyToParts.push('geometry.lgp → part-lgp');
      }
    }
  }

  if (ledArray?.native) {
    const led = project.lightSources[0];
    const prevLed = before?.lightSources[0];
    const geometryChanged =
      !before ||
      !prevLed ||
      prevLed.pitch !== led.pitch ||
      prevLed.emittingWidth !== led.emittingWidth ||
      prevLed.emittingHeight !== led.emittingHeight ||
      prevLed.gap !== led.gap ||
      prevLed.offsetX !== led.offsetX ||
      prevLed.offsetY !== led.offsetY ||
      prevLed.offsetZ !== led.offsetZ;
    if (geometryChanged) {
      ledArray.native.sizeMm = vec3(0.7, led.emittingWidth, led.emittingHeight);
      ledArray.transform.positionMm = vec3(
        ledPlaneX(project) - 0.35,
        led.offsetY,
        led.offsetZ,
      );
      bumpGeometry(ledArray);
      for (const part of project.parts.filter((p) => p.kind === 'led')) {
        if (part.native) part.native.sizeMm = vec3(0.7, led.emittingWidth, led.emittingHeight);
        part.transform.positionMm = vec3(
          ledPlaneX(project) - 0.35,
          ledInstanceY(project, part.lightSourceId ?? 0),
          led.offsetZ,
        );
        bumpGeometry(part);
      }
      legacyToParts.push('lightSources[0] → part-led-array');
    }
  }

  if (reflectorPart) {
    const reflector = project.reflectors[0];
    const prev = before?.reflectors[0];
    const changed =
      !before ||
      !prev ||
      prev.length !== reflector.length ||
      prev.width !== reflector.width ||
      prev.airGap !== reflector.airGap ||
      prev.extension !== reflector.extension;
    if (changed && reflectorPart.native && reflectorPart.kind === 'reflector') {
      reflectorPart.native.sizeMm = vec3(
        reflector.length,
        reflector.width,
        reflectorPart.native.sizeMm.z,
      );
      reflectorPart.transform.positionMm = vec3(
        -reflector.extension + reflector.length / 2,
        reflectorPart.transform.positionMm.y,
        -g.thickness / 2 - Math.max(reflector.airGap, 1e-5) - reflectorPart.native.sizeMm.z / 2,
      );
      bumpGeometry(reflectorPart);
      legacyToParts.push('reflectors[0] → part-reflector');
    }
    if (
      reflectorPart.opticalProperties.reflectance !== reflector.reflectance ||
      reflectorPart.opticalProperties.diffuseRatio !== 1 - reflector.specularRatio
    ) {
      reflectorPart.opticalProperties.reflectance = reflector.reflectance;
      reflectorPart.opticalProperties.diffuseRatio = 1 - reflector.specularRatio;
    }
    if (reflectorPart.enabled !== reflector.enabled) reflectorPart.enabled = reflector.enabled;
  }

  // Parts → legacy mirror (the Part model is canonical).
  if (lgp?.native) {
    const size = lgp.native.sizeMm;
    if (g.length !== size.x || g.width !== size.y || g.thickness !== size.z) {
      g.length = round(size.x);
      g.width = round(size.y);
      g.thickness = round(size.z);
      partsToLegacy.push('part-lgp → geometry.lgp');
    }
  }
  if (ledArray?.native) {
    const led = project.lightSources[0];
    const expected = {
      emittingWidth: round(ledArray.native.sizeMm.y),
      emittingHeight: round(ledArray.native.sizeMm.z),
      offsetY: round(ledArray.transform.positionMm.y),
      offsetZ: round(ledArray.transform.positionMm.z),
    };
    if (
      led.emittingWidth !== expected.emittingWidth ||
      led.emittingHeight !== expected.emittingHeight ||
      led.offsetY !== expected.offsetY ||
      led.offsetZ !== expected.offsetZ
    ) {
      led.emittingWidth = expected.emittingWidth;
      led.emittingHeight = expected.emittingHeight;
      led.offsetY = expected.offsetY;
      led.offsetZ = expected.offsetZ;
      partsToLegacy.push('part-led-array → lightSources[0]');
    }
  }
  if (reflectorPart?.native && reflectorPart.kind === 'reflector') {
    const reflector = project.reflectors[0];
    const size = reflectorPart.native.sizeMm;
    const expectedLength = round(size.x);
    const expectedWidth = round(size.y);
    if (reflector.length !== expectedLength || reflector.width !== expectedWidth) {
      reflector.length = expectedLength;
      reflector.width = expectedWidth;
      partsToLegacy.push('part-reflector → reflectors[0]');
    }
    const props = reflectorPart.opticalProperties;
    if (props.reflectance != null) reflector.reflectance = props.reflectance;
    if (props.diffuseRatio != null) reflector.specularRatio = 1 - props.diffuseRatio;
    reflector.enabled = reflectorPart.enabled;
    // The reflector solid sits on the Air Gap below the LGP bottom face; the
    // optical plane is its top face (§3.2), derived from the same placement.
    const expectedZ = -g.thickness / 2 - Math.max(reflector.airGap, 1e-5) - size.z / 2;
    if (Math.abs(reflectorPart.transform.positionMm.z - expectedZ) > 1e-9) {
      reflectorPart.transform.positionMm = vec3(
        reflectorPart.transform.positionMm.x,
        reflectorPart.transform.positionMm.y,
        expectedZ,
      );
      bumpGeometry(reflectorPart);
    }
  }

  return { legacyToParts, partsToLegacy, created };
}

// ---------------------------------------------------------------------------
// Part CRUD (§4)
// ---------------------------------------------------------------------------

export function createPart(project: ProjectFile, kind: PartKind = 'imported'): PartConfig {
  const seq = project.parts.length + 1;
  const id = `part-${kind}-${seq}`;
  const lgp = project.geometry.lgp;
  const part: PartConfig = {
    id,
    name: `${PART_LABEL[kind]} ${seq}`,
    kind,
    // A new Part starts with a native placeholder box so it is a real, visible,
    // editable CAD body. Replacing it with a STEP body (CP4) flips the source to
    // 'imported' and keeps this Part ID.
    geometrySource: 'native',
    native: {
      primitive: 'box',
      sizeMm: vec3(lgp.length / 4, lgp.width / 4, lgp.thickness),
      surface: 'planar',
    },
    transform: {
      positionMm: vec3(lgp.length / 2, 0, lgp.thickness / 2 + GUARD_DEFAULTS.gapMm),
      rotationDeg: vec3(0, 0, 0),
    },
    geometryRevision: 1,
    material: 'custom',
    opticalRole: 'non-optical',
    opticalProperties: { reflectance: 0.5, diffuseRatio: 0.5 },
    enabled: true,
    visible: true,
  };
  project.parts.push(part);
  return part;
}

export function duplicatePart(project: ProjectFile, id: string): PartConfig | null {
  const source = partById(project, id);
  if (!source) return null;
  const copy = clone(source);
  copy.id = `${source.id}-copy-${project.parts.length + 1}`;
  copy.name = `${source.name} copy`;
  copy.transform.positionMm = vec3(
    source.transform.positionMm.x + 2,
    source.transform.positionMm.y,
    source.transform.positionMm.z,
  );
  copy.geometryRevision = source.geometryRevision;
  project.parts.push(copy);
  return copy;
}

export function deletePart(project: ProjectFile, id: string): boolean {
  const part = partById(project, id);
  if (!part || part.kind === 'lgp') return false;
  project.parts = project.parts.filter((p) => p.id !== id);
  return true;
}

export function renamePart(project: ProjectFile, id: string, name: string): void {
  const part = partById(project, id);
  if (part) part.name = name.trim() || part.name;
}

export function translatePart(project: ProjectFile, id: string, delta: Vec3): void {
  const part = partById(project, id);
  if (!part) return;
  part.transform.positionMm = vec3(
    part.transform.positionMm.x + delta.x,
    part.transform.positionMm.y + delta.y,
    part.transform.positionMm.z + delta.z,
  );
  bumpGeometry(part);
}

export function rotatePart(project: ProjectFile, id: string, deltaDeg: Vec3): void {
  const part = partById(project, id);
  if (!part) return;
  part.transform.rotationDeg = vec3(
    part.transform.rotationDeg.x + deltaDeg.x,
    part.transform.rotationDeg.y + deltaDeg.y,
    part.transform.rotationDeg.z + deltaDeg.z,
  );
  bumpGeometry(part);
}

export function setPartDimensions(project: ProjectFile, id: string, size: Vec3): void {
  const part = partById(project, id);
  if (!part?.native) return;
  const next = vec3(
    Math.max(1e-3, size.x),
    Math.max(1e-3, size.y),
    Math.max(1e-3, size.z),
  );
  const prev = part.native.sizeMm;
  if (prev.x === next.x && prev.y === next.y && prev.z === next.z) return;
  part.native.sizeMm = next;
  bumpGeometry(part);
}

export function setPartOptical(
  project: ProjectFile,
  id: string,
  patch: Partial<PartOpticalProperties>,
): void {
  const part = partById(project, id);
  if (!part) return;
  part.opticalProperties = { ...part.opticalProperties, ...patch };
  // Optical properties never touch the Geometry Revision (§13).
}

export function setPartFlags(
  project: ProjectFile,
  id: string,
  patch: { enabled?: boolean; visible?: boolean },
): void {
  const part = partById(project, id);
  if (!part) return;
  if (patch.enabled != null) part.enabled = patch.enabled;
  if (patch.visible != null) part.visible = patch.visible;
  if (part.kind === 'reflector' && patch.enabled != null && project.reflectors[0]) {
    project.reflectors[0].enabled = patch.enabled;
  }
  if (part.kind === 'lgp' && patch.visible != null) void patch.visible;
}

/** Replace a Part's geometry with an imported CAD body (CP4 seam). */
export function replacePartGeometryWithCad(
  project: ProjectFile,
  id: string,
  cad: CadShapeRef,
  options: { keepFaceRoles?: boolean } = {},
): void {
  const part = partById(project, id);
  if (!part) return;
  const preserved =
    options.keepFaceRoles === true ||
    (part.cad?.hash === cad.hash && part.cad?.bodyId === cad.bodyId && cad.faceMapping === 'preserved');
  part.geometrySource = 'imported';
  part.cad = cad;
  part.native = undefined;
  if (!preserved) {
    // Face Mapping is not preserved: never inherit a stale per-Face Optical Role.
    part.faceRoles = [];
    part.emitters = [];
  }
  bumpGeometry(part);
}

/** CP5 §7 — assign an Optical Role to a whole CAD Body. */
export function setPartOpticalRole(project: ProjectFile, id: string, role: OpticalRole): void {
  const part = partById(project, id);
  if (!part) return;
  part.opticalRole = role;
  // A Body role change keeps its Face overrides but drops emitter patches that
  // no longer describe an emission body.
  if (role !== 'led-emitter') part.emitters = [];
}

/** CP5 §7 — assign (or clear) an Optical Role on one B-Rep Face. */
export function setPartFaceRole(
  project: ProjectFile,
  id: string,
  faceId: string,
  role: OpticalRole | null,
  surface?: PartSurfaceModel,
): void {
  const part = partById(project, id);
  if (!part) return;
  const list = (part.faceRoles ?? []).filter((f) => f.faceId !== faceId);
  if (role) list.push({ faceId, role, surface });
  part.faceRoles = list;
}

/** CP5 §7 — define an emitting Face on an imported LED Emitter body. */
export function setPartEmitter(
  project: ProjectFile,
  id: string,
  emitter: PartEmitter | null,
  faceId?: string,
): void {
  const part = partById(project, id);
  if (!part) return;
  if (!emitter) {
    part.emitters = faceId ? (part.emitters ?? []).filter((e) => e.faceId !== faceId) : [];
    return;
  }
  const list = (part.emitters ?? []).filter((e) => e.faceId !== emitter.faceId);
  list.push(emitter);
  part.emitters = list;
}

/** Imported Parts that carry geometry but no Optical Role (CP5 exclusion). */
export function unassignedImportedParts(project: ProjectFile): PartConfig[] {
  return project.parts.filter(
    (p) => p.geometrySource === 'imported' && p.enabled && p.opticalRole === 'non-optical',
  );
}

/** Imported Parts whose Face Mapping was lost on the last exchange (CP4 §5). */
export function partsNeedingFaceAssignment(project: ProjectFile): PartConfig[] {
  return project.parts.filter(
    (p) => p.geometrySource === 'imported' && p.cad?.faceMapping === 'unavailable' && (p.faceRoles?.length ?? 0) === 0,
  );
}

// ---------------------------------------------------------------------------
// Geometry descriptors — B-Rep / mesh / intersection all read the same revision
// ---------------------------------------------------------------------------

export interface BrepSpec {
  partId: string;
  revision: number;
  /** Native Parts are boxes; an imported Part is a real B-Rep body. */
  primitive: 'box' | 'imported';
  sizeMm: Vec3;
  positionMm: Vec3;
  rotationDeg: Vec3;
  /** Imported body identity (CP4). */
  bodyId?: string;
  sourceHash?: string;
}

export interface PartMesh {
  revision: number;
  /** World-space triangle vertices, 9 floats per triangle. */
  positions: Float32Array;
}

export interface IntersectionSurface {
  partId: string;
  /** Stable analytic surface key, e.g. `part-guard-upper:plane`. */
  id: string;
  kind: 'plane';
  origin: Vec3;
  normal: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface PartIntersection {
  revision: number;
  surfaces: IntersectionSurface[];
}

export interface PartGeometryRecord {
  partId: string;
  revision: number;
  brep: BrepSpec;
  mesh: PartMesh;
  intersection: PartIntersection;
}

const rotPoint = (p: Vec3, rotationDeg: Vec3): Vec3 => {
  const rx = (rotationDeg.x * Math.PI) / 180;
  const ry = (rotationDeg.y * Math.PI) / 180;
  const rz = (rotationDeg.z * Math.PI) / 180;
  let { x, y, z } = p;
  // X
  let c = Math.cos(rx);
  let s = Math.sin(rx);
  [y, z] = [c * y - s * z, s * y + c * z];
  // Y
  c = Math.cos(ry);
  s = Math.sin(ry);
  [x, z] = [c * x + s * z, -s * x + c * z];
  // Z
  c = Math.cos(rz);
  s = Math.sin(rz);
  [x, y] = [c * x - s * y, s * x + c * y];
  return vec3(x, y, z);
};

/** Rotate a direction (unit) by the Part rotation, keeping it unit-length. */
export function rotUnit(v: Vec3, rotationDeg: Vec3): Vec3 {
  const r = rotPoint(v, rotationDeg);
  const len = Math.hypot(r.x, r.y, r.z) || 1;
  return vec3(r.x / len, r.y / len, r.z / len);
}

/**
 * World-space faces of a native Part's B-Rep box.
 *
 * This is the single description the renderer mesh, the STEP export body and the
 * optical intersection geometry are all derived from: local box faces + the Part
 * transform, with the rotation applied to the face normal and both in-plane axes.
 */
export type PartFaceName = 'x-' | 'x+' | 'y-' | 'y+' | 'z-' | 'z+';

export interface PartFace {
  name: PartFaceName;
  partId: string;
  revision: number;
  /** Face centre in world space (mm). */
  origin: Vec3;
  /** Outward unit normal in world space. */
  normal: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** World-space area (mm²). */
  areaMm2: number;
}

const LOCAL_FACES: Array<{ name: PartFaceName; normal: Vec3; uAxis: Vec3; vAxis: Vec3 }> = [
  { name: 'x-', normal: vec3(-1, 0, 0), uAxis: vec3(0, 1, 0), vAxis: vec3(0, 0, 1) },
  { name: 'x+', normal: vec3(1, 0, 0), uAxis: vec3(0, 1, 0), vAxis: vec3(0, 0, 1) },
  { name: 'y-', normal: vec3(0, -1, 0), uAxis: vec3(1, 0, 0), vAxis: vec3(0, 0, 1) },
  { name: 'y+', normal: vec3(0, 1, 0), uAxis: vec3(1, 0, 0), vAxis: vec3(0, 0, 1) },
  { name: 'z-', normal: vec3(0, 0, -1), uAxis: vec3(1, 0, 0), vAxis: vec3(0, 1, 0) },
  { name: 'z+', normal: vec3(0, 0, 1), uAxis: vec3(1, 0, 0), vAxis: vec3(0, 1, 0) },
];

/** World-space B-Rep faces of a native Part. */
export function partFaces(part: PartConfig): PartFace[] {
  const size = part.native?.sizeMm;
  if (!size) return [];
  const half = vec3(size.x / 2, size.y / 2, size.z / 2);
  const rot = part.transform.rotationDeg;
  const solid = part.transform.positionMm;
  return LOCAL_FACES.map((face) => {
    const normal = rotUnit(face.normal, rot);
    const uAxis = rotUnit(face.uAxis, rot);
    const vAxis = rotUnit(face.vAxis, rot);
    const localCentre = vec3(
      face.normal.x * half.x,
      face.normal.y * half.y,
      face.normal.z * half.z,
    );
    const r = rotPoint(localCentre, rot);
    const origin = vec3(solid.x + r.x, solid.y + r.y, solid.z + r.z);
    // The in-plane half extents follow the two axes that are not the normal.
    const uExtent =
      Math.abs(face.normal.x) > 0.5 ? half.y : half.x;
    const vExtent =
      Math.abs(face.normal.x) > 0.5 || Math.abs(face.normal.y) > 0.5 ? half.z : half.y;
    return {
      name: face.name,
      partId: part.id,
      revision: part.geometryRevision,
      origin,
      normal,
      uAxis,
      vAxis,
      uMin: -uExtent,
      uMax: uExtent,
      vMin: -vExtent,
      vMax: vExtent,
      areaMm2: 4 * uExtent * vExtent,
    };
  });
}

/** Local box corners (centre at origin). */
function boxCorners(size: Vec3): Vec3[] {
  const hx = size.x / 2;
  const hy = size.y / 2;
  const hz = size.z / 2;
  return [
    vec3(-hx, -hy, -hz),
    vec3(hx, -hy, -hz),
    vec3(hx, hy, -hz),
    vec3(-hx, hy, -hz),
    vec3(-hx, -hy, hz),
    vec3(hx, -hy, hz),
    vec3(hx, hy, hz),
    vec3(-hx, hy, hz),
  ];
}

/** 12-triangle rendering mesh of a native Part, in world space. */
export function partMesh(part: PartConfig): PartMesh {
  // An imported Body has no analytic mesh: its triangles come from the CAD
  // Worker (ImportedMeshData), never from a placeholder box.
  if (!part.native) return { revision: part.geometryRevision, positions: new Float32Array(0) };
  const size = part.native.sizeMm;
  const corners = boxCorners(size).map((p) => {
    const r = rotPoint(p, part.transform.rotationDeg);
    return vec3(
      r.x + part.transform.positionMm.x,
      r.y + part.transform.positionMm.y,
      r.z + part.transform.positionMm.z,
    );
  });
  const faces = [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of faces) {
    out.push(
      corners[a].x, corners[a].y, corners[a].z,
      corners[b].x, corners[b].y, corners[b].z,
      corners[c].x, corners[c].y, corners[c].z,
      corners[a].x, corners[a].y, corners[a].z,
      corners[c].x, corners[c].y, corners[c].z,
      corners[d].x, corners[d].y, corners[d].z,
    );
  }
  return { revision: part.geometryRevision, positions: new Float32Array(out) };
}

/**
 * Optical Intersection geometry of a Part. For the native assembly the shapes
 * are analytic planes (the same rectangles `buildScene` traces); an imported
 * Part would use a mesh/BVH solver in CP5. Either way the record carries the
 * Part's Geometry Revision.
 */
export function partIntersection(part: PartConfig): PartIntersection {
  // An imported Body has no analytic surface description: its intersection
  // geometry is the mesh/BVH of CP5, not a set of planes.
  if (part.geometrySource === 'imported' && !part.native) {
    return { revision: part.geometryRevision, surfaces: [] };
  }
  const size = part.native?.sizeMm ?? vec3(1, 1, 1);
  void size;
  // The intersection planes are the world-space B-Rep faces: same position,
  // normal and extents as the rendered mesh and the STEP export body (§3.1).
  const faces = partFaces(part);
  return {
    revision: part.geometryRevision,
    surfaces: faces.map((f) => ({
      partId: part.id,
      id: `${part.id}:${f.name}`,
      kind: 'plane' as const,
      origin: f.origin,
      normal: f.normal,
      uAxis: f.uAxis,
      vAxis: f.vAxis,
      uMin: f.uMin,
      uMax: f.uMax,
      vMin: f.vMin,
      vMax: f.vMax,
    })),
  };
}

/** The complete geometry record of one Part — one revision, three views. */
export function partGeometryRecord(project: ProjectFile, partId: string): PartGeometryRecord | null {
  const part = partById(project, partId);
  if (!part) return null;
  const imported = part.geometrySource === 'imported' && !part.native;
  const size = part.native?.sizeMm ?? part.cad?.bboxMm.size ?? vec3(1, 1, 1);
  return {
    partId: part.id,
    revision: part.geometryRevision,
    brep: {
      partId: part.id,
      revision: part.geometryRevision,
      primitive: imported ? 'imported' : 'box',
      sizeMm: { ...size },
      positionMm: { ...part.transform.positionMm },
      rotationDeg: { ...part.transform.rotationDeg },
      bodyId: part.cad?.bodyId,
      sourceHash: part.cad?.hash,
    },
    mesh: partMesh(part),
    intersection: partIntersection(part),
  };
}

/**
 * Per-Part geometry store: rebuilds only the Parts whose revision changed and
 * reuses everything else (a native edit never regenerates the whole assembly).
 */
export class PartGeometryStore {
  private records = new Map<string, PartGeometryRecord>();
  rebuilt: string[] = [];
  reused: string[] = [];
  removed: string[] = [];

  sync(project: ProjectFile): { rebuilt: string[]; reused: string[]; removed: string[] } {
    this.rebuilt = [];
    this.reused = [];
    this.removed = [];
    const alive = new Set<string>();
    for (const part of project.parts) {
      alive.add(part.id);
      const existing = this.records.get(part.id);
      if (existing && existing.revision === part.geometryRevision) {
        this.reused.push(part.id);
        continue;
      }
      const record = partGeometryRecord(project, part.id);
      if (!record) continue;
      this.records.set(part.id, record);
      this.rebuilt.push(part.id);
    }
    for (const id of [...this.records.keys()]) {
      if (!alive.has(id)) {
        this.records.delete(id);
        this.removed.push(id);
      }
    }
    return { rebuilt: this.rebuilt, reused: this.reused, removed: this.removed };
  }

  get(partId: string): PartGeometryRecord | undefined {
    return this.records.get(partId);
  }

  all(): PartGeometryRecord[] {
    return [...this.records.values()];
  }
}

/**
 * Optical inner surface of a Guard Part, derived from its B-Rep box.
 *
 * `transform.positionMm` is the SOLID CENTRE. The inner face sits half a wall
 * thickness away from it along the cavity-facing normal, with the Part rotation
 * applied — so a rotated Guard carries a rotated optical surface (§3.1).
 */
export function guardSurface(part: PartConfig): {
  normal: Vec3;
  origin: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
} | null {
  const size = part.native?.sizeMm;
  if (!size) return null;
  const rot = part.transform.rotationDeg;
  const wall = guardWallThickness(part);
  const local = GUARD_INNER_NORMAL[part.kind];
  if (!local) return null;
  const normal = rotUnit(local, rot);
  const solid = part.transform.positionMm;
  // Inner face = solid centre + inner normal × half thickness.
  const c = vec3(
    solid.x + normal.x * (wall / 2),
    solid.y + normal.y * (wall / 2),
    solid.z + normal.z * (wall / 2),
  );
  switch (part.kind) {
    case 'guard-upper':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(1, 0, 0),
        vAxis: vec3(0, 1, 0),
        uMin: -size.x / 2,
        uMax: size.x / 2,
        vMin: -size.y / 2,
        vMax: size.y / 2,
      };
    case 'guard-lower':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(1, 0, 0),
        vAxis: vec3(0, 1, 0),
        uMin: -size.x / 2,
        uMax: size.x / 2,
        vMin: -size.y / 2,
        vMax: size.y / 2,
      };
    case 'guard-rear':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(0, 1, 0),
        vAxis: vec3(0, 0, 1),
        uMin: -size.y / 2,
        uMax: size.y / 2,
        vMin: -size.z / 2,
        vMax: size.z / 2,
      };
    case 'guard-end':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(0, 1, 0),
        vAxis: vec3(0, 0, 1),
        uMin: -size.y / 2,
        uMax: size.y / 2,
        vMin: -size.z / 2,
        vMax: size.z / 2,
      };
    case 'guard-left':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(1, 0, 0),
        vAxis: vec3(0, 0, 1),
        uMin: -size.x / 2,
        uMax: size.x / 2,
        vMin: -size.z / 2,
        vMax: size.z / 2,
      };
    case 'guard-right':
      return {
        normal,
        origin: vec3(c.x, c.y, c.z),
        uAxis: vec3(1, 0, 0),
        vAxis: vec3(0, 0, 1),
        uMin: -size.x / 2,
        uMax: size.x / 2,
        vMin: -size.z / 2,
        vMax: size.z / 2,
      };
    default:
      return null;
  }
}
