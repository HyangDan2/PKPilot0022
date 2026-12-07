import { CLASSIFICATION_CODE, INTERACTION_CODE, NUMERIC, SURFACE_ID } from './constants';
import { DetectorRecorder } from './detector';
import type { DetectionResult } from './detector';
import type { Scene, SurfaceDef } from './geometry';
import { buildScene, intersectImported } from './geometry';
import { sceneIndex } from './sceneIndex';
import type { HybridBody, ImportedMeshData } from './cad/imported';
import { importedExitSurface } from './cad/imported';
import { mulberry32, mixSeed } from './emission';
import type { EmittedRay } from './emission';
import { beerLambert, dielectricInteraction, sampleLambertian } from './optics';
import { activeLed, activeReflector, activeShading } from './project';
import {
  evaluatePattern,
  resolveExtraction,
  sampleScatterDirection,
  toLocalPoint,
} from './extraction';
import type { ExtractionConfig, ExtractionFrame } from './extraction';
import type { ProjectFile } from './project';
import { effectiveSerration, expandHorizontalDirection } from './serration';
import type {
  TraceProfile,
  EnergyReport,
  InteractionType,
  MeasureSegmentCache,
  Medium,
  RayClassification,
  RayCountSummary,
  RayPath,
  RaySegment,
  TerminationReason,
  TraceBuffer,
  TraceResult,
  TraceStats,
  Vec3,
} from './types';
import { RAY_CLASSIFICATIONS } from './types';
import { vec3 } from './vec3';

const EMPTY_F32 = new Float32Array(0);
const EMPTY_U32 = new Uint32Array(0);
const EMPTY_U16 = new Uint16Array(0);
const EMPTY_U8 = new Uint8Array(0);

export interface TraceOptions {
  maxBounces?: number;
  minPowerAbs?: number;
  minPowerFraction?: number;
  /** Deterministic seed for the diffuse-reflection sampling. */
  seed?: number;
  /** Keep full per-segment objects for the Ray Inspector. */
  collectPaths?: boolean;
  /** Offset applied to ray indices when tracing a chunk of a larger plan. */
  rayIndexOffset?: number;
  /**
   * Keep the render buffer to every N-th ray. Energy is still accounted for
   * every ray; this is how the 1,000,000-ray Precision preset stays inside
   * browser memory (computed rays and rendered rays are separate concerns).
   */
  bufferStride?: number;
  /**
   * CP3 — cache every N-th ray for the Interactive Detector. Energy and the
   * detector accumulators always use every ray; this only caps the retained
   * path cache.
   */
  measurementStride?: number;
  /**
   * CP2 §11 — a ray that leaves the scene has no further impact. Its render
   * segment is not extended by default ('impact'); 'bounds' is a diagnostic
   * mode that draws the path clipped at the scene bound instead.
   */
  escapeRenderMode?: 'impact' | 'bounds';
  /**
   * WO-R2-POC-CORRECTION §5.3 — solver mode.
   *   deterministic (default) — every Fresnel branch is followed
   *   fast                    — probabilistic Fresnel + Russian Roulette
   *   auto                    — fast when the run is large or Guards are active
   */
  solver?: SolverKind | 'auto';
  /** Collect solver counters (guards hits, branches, RR) into TraceResult.profile. */
  profile?: boolean;
  /** Fast solver — Russian Roulette start bounce (default 8). */
  rrStartBounce?: number;
  /** Fast solver — minimum survival probability of Russian Roulette (default 0.1). */
  rrMinSurvival?: number;
  /** Fast solver — weight floor as a fraction of the ray power (default 0.05). */
  rrWeightFloor?: number;
  /**
   * Deterministic solver — a split branch smaller than this share of the ray's
   * own power is booked as Residual instead of traced (§5.5). Default 0.001.
   */
  branchFloorShare?: number;
  onProgress?: (done: number, total: number) => void;
  shouldCancel?: () => boolean;
}

export type SolverKind = 'deterministic' | 'fast';
export type { TraceProfile } from './types';

interface OpticalModel {
  nLgp: number;
  alphaBulk: number;
  bulkAbsorption: boolean;
  reflector: { reflectance: number; specularRatio: number } | null;
  /** PHY-FIX-06 — explicit optical meaning of the shading boundary. */
  shading: {
    mode: 'absorbing' | 'reflecting';
    absorptance: number;
    reflectance: number;
  } | null;
  /** CP2 — Guard coefficient per surface id. */
  guards: Map<number, { reflectance: number; diffuseRatio: number }>;
  /** CP3 — Effective Serration at the planar entrance. */
  serration: { active: boolean; expansion: number; preserveVertical: boolean };
  /** R2.1 CP1 — Effective Extraction Pattern runtime (null when not active). */
  extraction: ExtractionRuntime | null;
  /** CP5 — imported CAD Bodies as BVH intersection candidates. */
  imported: HybridBody[];
  /** CP2 §11 — 'impact' (default) or 'bounds' (diagnostic render extension). */
  escapeRender: 'impact' | 'bounds';
  /** Deterministic branch floor as a share of the ray power. */
  branchFloorShare: number;
  solver: SolverKind;
  /** Fast solver: probability floor and start bounce of Russian Roulette. */
  rrStartBounce: number;
  rrMinSurvival: number;
  /** Fast solver: relative power below which RR is considered (fraction of ray power). */
  rrWeightFloor: number;
  eps: number;
  minPowerAbs: number;
  minPowerFraction: number;
  maxBounces: number;
  maxSegmentsPerRay: number;
}

/** R2.1 CP1 — resolved extraction pattern used by the tracer. */
export interface ExtractionRuntime {
  config: ExtractionConfig;
  frame: ExtractionFrame;
  shadingLength: number;
  /** True when the LGP is a STEP-imported body (bottom face auto-detected). */
  imported: boolean;
}

interface BranchState {
  px: number;
  py: number;
  pz: number;
  dx: number;
  dy: number;
  dz: number;
  power: number;
  bounce: number;
  medium: Medium;
  /** CP5 — refractive index / absorption of the current medium. */
  cadBodyId: string | null;
  cadN: number;
  cadAlpha: number;
  branch: number;
  seed: number;
  pathLength: number;
  usedReflector: boolean;
  enteredLgp: boolean;
  /** CP5 — an imported waveguide was entered (entrance bookkeeping). */
  enteredCadGuide: boolean;
  internalReflections: number;
  tirCount: number;
  lastSurfaceId: number;
}

interface BranchOutcome {
  termination: TerminationReason;
  finalPower: number;
  exitSurfaceId: number;
  endPosition: Vec3;
  endDirection: Vec3;
  pathLength: number;
  tirCount: number;
  internalReflections: number;
  usedReflector: boolean;
  enteredLgp: boolean;
  enteredCadGuide: boolean;
  lastSurfaceId: number;
}

/** Growable structure-of-arrays buffer for the 3D viewport. */
export class TraceBufferBuilder {
  count = 0;
  positions: Float32Array;
  rayIndex: Uint32Array;
  surfaceId: Uint16Array;
  power: Float32Array;
  pathLength: Float32Array;
  emissionAngleDeg: Float32Array;
  sourceId: Uint16Array;
  interaction: Uint8Array;
  classification: Uint8Array;
  medium: Uint8Array;

  constructor(capacity = 16384) {
    this.positions = new Float32Array(capacity * 6);
    this.rayIndex = new Uint32Array(capacity);
    this.surfaceId = new Uint16Array(capacity);
    this.power = new Float32Array(capacity);
    this.pathLength = new Float32Array(capacity);
    this.emissionAngleDeg = new Float32Array(capacity);
    this.sourceId = new Uint16Array(capacity);
    this.interaction = new Uint8Array(capacity);
    this.classification = new Uint8Array(capacity);
    this.medium = new Uint8Array(capacity);
  }

  private capacity(): number {
    return this.rayIndex.length;
  }

  ensure(extra: number): void {
    const needed = this.count + extra;
    if (needed <= this.capacity()) return;
    let cap = this.capacity();
    while (cap < needed) cap *= 2;
    const grow = <T extends Float32Array | Uint32Array | Uint16Array | Uint8Array>(
      src: T,
      mult: number,
    ): T => {
      const Ctor = src.constructor as new (n: number) => T;
      const dst = new Ctor(cap * mult);
      dst.set(src as unknown as ArrayLike<number>);
      return dst;
    };
    this.positions = grow(this.positions, 6);
    this.power = grow(this.power, 1);
    this.pathLength = grow(this.pathLength, 1);
    this.emissionAngleDeg = grow(this.emissionAngleDeg, 1);
    this.rayIndex = grow(this.rayIndex, 1);
    this.surfaceId = grow(this.surfaceId, 1);
    this.sourceId = grow(this.sourceId, 1);
    this.interaction = grow(this.interaction, 1);
    this.classification = grow(this.classification, 1);
    this.medium = grow(this.medium, 1);
  }

  push(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    ray: number,
    surface: number,
    power: number,
    pathLen: number,
    emissionAngle: number,
    source: number,
    interaction: InteractionType,
    classification: RayClassification,
    medium: Medium,
  ): void {
    this.ensure(1);
    const i = this.count;
    const o = i * 6;
    this.positions[o] = x1;
    this.positions[o + 1] = y1;
    this.positions[o + 2] = z1;
    this.positions[o + 3] = x2;
    this.positions[o + 4] = y2;
    this.positions[o + 5] = z2;
    this.rayIndex[i] = ray;
    this.surfaceId[i] = surface;
    this.power[i] = power;
    this.pathLength[i] = pathLen;
    this.emissionAngleDeg[i] = emissionAngle;
    this.sourceId[i] = source;
    this.interaction[i] = INTERACTION_CODE[interaction] ?? 0;
    this.classification[i] = CLASSIFICATION_CODE[classification] ?? 8;
    this.medium[i] = medium !== 'air' ? 1 : 0;
    this.count = i + 1;
  }

  backfillClassification(fromIndex: number, code: number): void {
    for (let i = fromIndex; i < this.count; i++) this.classification[i] = code;
  }

  finalize(): TraceBuffer {
    return {
      count: this.count,
      positions: this.positions.slice(0, this.count * 6),
      rayIndex: this.rayIndex.slice(0, this.count),
      surfaceId: this.surfaceId.slice(0, this.count),
      power: this.power.slice(0, this.count),
      pathLength: this.pathLength.slice(0, this.count),
      emissionAngleDeg: this.emissionAngleDeg.slice(0, this.count),
      sourceId: this.sourceId.slice(0, this.count),
      interaction: this.interaction.slice(0, this.count),
      classification: this.classification.slice(0, this.count),
      medium: this.medium.slice(0, this.count),
    };
  }
}

/** Append-only cache of traced segments for detector re-measurement (CP3). */
export class MeasureCacheBuilder {
  count = 0;
  rays = 0;
  currentSource = 0;
  positions = new Float32Array(4096 * 6);
  power = new Float32Array(4096);
  medium = new Uint8Array(4096);
  surfaceId = new Uint16Array(4096);
  classification = new Uint8Array(4096);
  rayIndex = new Uint32Array(4096);
  sourceId = new Uint16Array(4096);

  push(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    power: number,
    medium: Medium,
    surfaceId: number,
    classification: number,
    rayIndex: number,
  ): void {
    if (this.count >= this.power.length) {
      const cap = this.power.length * 2;
      const grow = <T extends Float32Array | Uint8Array | Uint16Array | Uint32Array>(src: T, mult = 1): T => {
        const Ctor = src.constructor as new (n: number) => T;
        const dst = new Ctor(cap * mult);
        dst.set(src as unknown as ArrayLike<number>);
        return dst;
      };
      this.positions = grow(this.positions, 6);
      this.power = grow(this.power);
      this.medium = grow(this.medium);
      this.surfaceId = grow(this.surfaceId);
      this.classification = grow(this.classification);
      this.rayIndex = grow(this.rayIndex);
      this.sourceId = grow(this.sourceId);
    }
    const i = this.count;
    const o = i * 6;
    this.positions[o] = x1;
    this.positions[o + 1] = y1;
    this.positions[o + 2] = z1;
    this.positions[o + 3] = x2;
    this.positions[o + 4] = y2;
    this.positions[o + 5] = z2;
    this.power[i] = power;
    this.medium[i] = medium !== 'air' ? 1 : 0;
    this.surfaceId[i] = surfaceId;
    this.classification[i] = classification;
    this.rayIndex[i] = rayIndex;
    this.sourceId[i] = this.currentSource;
    this.count = i + 1;
  }

  backfillClassification(fromIndex: number, code: number): void {
    for (let i = fromIndex; i < this.count; i++) this.classification[i] = code;
  }

  finalize(totalRays: number): MeasureSegmentCache {
    return {
      rays: this.rays,
      totalRays,
      count: this.count,
      positions: this.positions.slice(0, this.count * 6),
      power: this.power.slice(0, this.count),
      medium: this.medium.slice(0, this.count),
      surfaceId: this.surfaceId.slice(0, this.count),
      classification: this.classification.slice(0, this.count),
      rayIndex: this.rayIndex.slice(0, this.count),
      sourceId: this.sourceId.slice(0, this.count),
    };
  }
}

function classifyOutcome(outcome: BranchOutcome): RayClassification {
  if (outcome.termination === 'absorbed') return 'absorbed';
  if (outcome.termination === 'escaped') {
    switch (outcome.exitSurfaceId) {
      case SURFACE_ID.LGP_TOP:
        return 'top-leakage';
      case SURFACE_ID.LGP_BOTTOM:
        return 'bottom-leakage';
      default:
        return 'side-leakage';
    }
  }
  // Bounce / power / guard termination — describe the dominant internal path.
  if (outcome.tirCount > 0) return 'total-internal-reflection';
  if (outcome.internalReflections > 0) return 'internal-reflection';
  if (outcome.usedReflector) return 'reflector-assisted-coupling';
  if (outcome.enteredLgp) return 'direct-coupling';
  return 'terminated';
}

const escapeDistance = (scene: Scene, p: Vec3): number => {
  const c = scene.bounds.center;
  const d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
  return Math.max(10, scene.bounds.radius * 3 - d);
};

/** Distance at which a ray leaves the scene bounding box (finite clip, render only). */
function boxExitDistance(scene: Scene, p: Vec3, d: Vec3): number {
  const { min, max } = scene.bounds;
  let t = Infinity;
  const axes: Array<[number, number, number, number]> = [
    [p.x, d.x, min.x, max.x],
    [p.y, d.y, min.y, max.y],
    [p.z, d.z, min.z, max.z],
  ];
  for (const [o, dir, lo, hi] of axes) {
    if (Math.abs(dir) < 1e-12) continue;
    const t1 = (lo - o) / dir;
    const t2 = (hi - o) / dir;
    const exit = Math.max(t1, t2);
    if (exit >= 0) t = Math.min(t, exit);
  }
  return Number.isFinite(t) ? Math.max(t, 0) : 0;
}

/** Rotate a cosine-weighted sample (around +Z) into the hemisphere of `normal`. */
function orientToHemisphere(dir: Vec3, normal: Vec3): Vec3 {
  const nl = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const n = { x: normal.x / nl, y: normal.y / nl, z: normal.z / nl };
  const helper = Math.abs(n.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  let t = {
    x: helper.y * n.z - helper.z * n.y,
    y: helper.z * n.x - helper.x * n.z,
    z: helper.x * n.y - helper.y * n.x,
  };
  const tl = Math.hypot(t.x, t.y, t.z) || 1;
  t = { x: t.x / tl, y: t.y / tl, z: t.z / tl };
  const b = {
    x: n.y * t.z - n.z * t.y,
    y: n.z * t.x - n.x * t.z,
    z: n.x * t.y - n.y * t.x,
  };
  return {
    x: t.x * dir.x + b.x * dir.y + n.x * dir.z,
    y: t.y * dir.x + b.y * dir.y + n.y * dir.z,
    z: t.z * dir.x + b.z * dir.y + n.z * dir.z,
  };
}

interface SegmentDetailSink {
  segments: RaySegment[];
}

function pushDetail(
  sink: SegmentDetailSink | null,
  start: Vec3,
  end: Vec3,
  length: number,
  surface: SurfaceDef | null,
  medium: Medium,
  startPower: number,
  incidentPower: number,
  reflectedPower: number,
  transmittedPower: number,
  absorbedPower: number,
  incidentAngleDeg: number | null,
  refractionAngleDeg: number | null,
  reflectionAngleDeg: number | null,
  n1: number | null,
  n2: number | null,
  fresnelR: number | null,
  interaction: InteractionType,
  branch: number,
): void {
  if (!sink) return;
  sink.segments.push({
    start,
    end,
    length,
    surfaceId: surface ? surface.id : SURFACE_ID.FREE_SPACE,
    surfaceLabel: surface ? surface.label : 'Free space',
    medium,
    branch,
    startPower,
    incidentPower,
    reflectedPower,
    transmittedPower,
    absorbedPower,
    incidentAngleDeg,
    refractionAngleDeg,
    reflectionAngleDeg,
    n1,
    n2,
    fresnelReflectance: fresnelR,
    interaction,
  });
}


/**
 * WO-R2-POC-CORRECTION §5.4 — Russian Roulette.
 *
 * Once a branch falls below `rrWeightFloor` of the ray's initial power and has
 * done at least `rrStartBounce` bounces, it survives with p = w / floor (clamped
 * to `rrMinSurvival`) and its weight is divided by p. The estimator stays
 * unbiased (E[w] is preserved), so the killed share is NOT booked as absorbed or
 * residual power — it is a Monte Carlo sample, not a physical sink. The counters
 * report how often it happened so the variance can be judged.
 */
function russianRoulette(
  s: { power: number; bounce: number },
  initialPower: number,
  model: OpticalModel,
  rng: () => number,
  profile: TraceProfile,
): boolean {
  if (s.bounce < model.rrStartBounce) return false;
  const floor = model.rrWeightFloor * initialPower;
  if (floor <= 0 || s.power >= floor) return false;
  const p = Math.max(model.rrMinSurvival, s.power / floor);
  if (rng() >= p) {
    profile.rrKilled += 1;
    profile.rrKilledPower += s.power;
    return true;
  }
  const before = s.power;
  s.power /= p;
  profile.rrSurvived += 1;
  // R2.1 CP5 — the weight this sample gained is booked so the run keeps an
  // exact conservation identity; it is an estimator adjustment, not energy.
  profile.rrGainedPower += s.power - before;
  return false;
}

/**
 * Trace one emitted ray through the scene, splitting at every dielectric and
 * reflector interface. Branches are followed depth-first with an explicit
 * stack; each branch keeps its own power and deterministic RNG stream.
 */
interface BranchEnergy {
  topLeakage: number;
  bottomLeakage: number;
  sideLeakage: number;
  absorbedTerminal: number;
  terminatedPower: number;
  coupledPower: number;
  coupledDirectPower: number;
  coupledReflectorPower: number;
  reflectorPower: number;
  guardIncident: number;
  guardAbsorbed: number;
  guardReflected: number;
  entranceIncident: number;
  entranceReflected: number;
  entranceTransmitted: number;
  entranceFirstEntry: number;
  entranceReEntry: number;
  /** §4.5 — power leaving through the top face into the out-coupling side. */
  guidedPower: number;
  /** R2.1 CP3 — Output Surface Accounting (top face events). */
  topIncident: number;
  topReflected: number;
  topTransmitted: number;
  topReEntered: number;
  /** R2.1 CP3 — power that finally left the assembly through the LGP end face. */
  endFaceLeakage: number;
  /** R2.1 CP1 — Effective Extraction Pattern accounting. */
  patternHits: number;
  patternInteractions: number;
  patternScattered: number;
  patternAbsorbed: number;
}

function traceEmittedRay(
  scene: Scene,
  model: OpticalModel,
  ray: EmittedRay,
  rayIndex: number,
  seed: number,
  builder: TraceBufferBuilder,
  detail: SegmentDetailSink | null,
  recorder: DetectorRecorder | null,
  measure: MeasureCacheBuilder | null,
  shouldCancel: (() => boolean) | undefined,
  profile: TraceProfile,
): { outcome: BranchOutcome; segments: number; energy: BranchEnergy; absorbed: number; residual: number } {
  const index = sceneIndex(scene);
  const emissionAngleDeg = (Math.acos(Math.min(1, Math.max(-1, ray.direction.x))) * 180) / Math.PI;
  const minPower = Math.max(model.minPowerAbs, model.minPowerFraction * ray.power);
  // Branch floor: a split branch below this share of the ray's own power is
  // booked as residual instead of being traced. Without it an (almost) closed
  // diffuse cavity spawns an exponential tree of 1e-6 branches that never
  // reaches the power threshold within the segment budget.
  const branchFloor = Math.max(minPower, model.branchFloorShare * ray.power);
  const stack: BranchState[] = [];
  let absorbedPower = 0;
  let residualPower = 0;
  let segmentCount = 0;
  let branchCounter = 0;
  let primaryOutcome: BranchOutcome | null = null;
  const branchEnergy: BranchEnergy = {
    topLeakage: 0,
    bottomLeakage: 0,
    sideLeakage: 0,
    absorbedTerminal: 0,
    terminatedPower: 0,
    coupledPower: 0,
    coupledDirectPower: 0,
    coupledReflectorPower: 0,
    reflectorPower: 0,
    guardIncident: 0,
    guardAbsorbed: 0,
    guardReflected: 0,
    entranceIncident: 0,
    entranceReflected: 0,
    entranceTransmitted: 0,
    entranceFirstEntry: 0,
    entranceReEntry: 0,
    guidedPower: 0,
    topIncident: 0,
    topReflected: 0,
    topTransmitted: 0,
    topReEntered: 0,
    endFaceLeakage: 0,
    patternHits: 0,
    patternInteractions: 0,
    patternScattered: 0,
    patternAbsorbed: 0,
  };

  const account = (o: BranchOutcome): void => {
    if (o.termination === 'absorbed') {
      branchEnergy.absorbedTerminal += o.finalPower;
      return;
    }
    if (o.termination === 'escaped') {
      if (o.exitSurfaceId === SURFACE_ID.LGP_TOP) branchEnergy.topLeakage += o.finalPower;
      else if (o.exitSurfaceId === SURFACE_ID.LGP_BOTTOM) branchEnergy.bottomLeakage += o.finalPower;
      else branchEnergy.sideLeakage += o.finalPower;
      if (o.exitSurfaceId === SURFACE_ID.LGP_EXIT) branchEnergy.endFaceLeakage += o.finalPower;
      return;
    }
    branchEnergy.terminatedPower += o.finalPower;
  };

  stack.push({
    px: ray.origin.x,
    py: ray.origin.y,
    pz: ray.origin.z,
    dx: ray.direction.x,
    dy: ray.direction.y,
    dz: ray.direction.z,
    power: ray.power,
    bounce: 0,
    medium: 'air',
    cadBodyId: null,
    cadN: 0,
    cadAlpha: 0,
    branch: 0,
    seed,
    pathLength: 0,
    usedReflector: false,
    enteredLgp: false,
    enteredCadGuide: false,
    internalReflections: 0,
    tirCount: 0,
    lastSurfaceId: -1,
  });

  const finish = (
    s: BranchState,
    termination: TerminationReason,
    exitSurfaceId: number,
    finalPower: number,
  ): BranchOutcome => ({
    termination,
    finalPower,
    exitSurfaceId,
    endPosition: vec3(s.px, s.py, s.pz),
    endDirection: vec3(s.dx, s.dy, s.dz),
    pathLength: s.pathLength,
    tirCount: s.tirCount,
    internalReflections: s.internalReflections,
    usedReflector: s.usedReflector,
    enteredLgp: s.enteredLgp,
    enteredCadGuide: s.enteredCadGuide,
    lastSurfaceId: s.lastSurfaceId,
  });

  let guarded = false;
  while (stack.length > 0 && !guarded) {
    if (shouldCancel && shouldCancel()) {
      const s = stack.pop() as BranchState;
      const outcome = finish(s, 'cancelled', s.lastSurfaceId, s.power);
      account(outcome);
      if (!primaryOutcome) primaryOutcome = outcome;
      break;
    }
    const s = stack.pop() as BranchState;
    let rng = mulberry32(s.seed);
    let branchOutcome: BranchOutcome | null = null;

    for (;;) {
      if (s.power <= minPower) {
        residualPower += s.power;
        branchOutcome = finish(s, 'power-threshold', s.lastSurfaceId, 0);
        break;
      }
      if (s.bounce > model.maxBounces) {
        branchOutcome = finish(s, 'max-bounces', s.lastSurfaceId, s.power);
        break;
      }
      if (segmentCount > model.maxSegmentsPerRay) {
        branchOutcome = finish(s, 'guarded', s.lastSurfaceId, s.power);
        break;
      }

      profile.intersectionCalls += 1;
      const hitIdx = index.nearest(s.px, s.py, s.pz, s.dx, s.dy, s.dz);
      const hitT = index.hitT;
      // ---- CP5 §8 — Hybrid intersection: the nearest valid impact wins ------
      // Analytical candidates (native Parts) and mesh/BVH candidates (imported
      // CAD Bodies) compete on distance; neither is preferred by construction.
      const ihit =
        model.imported.length > 0
          ? intersectImported(scene, s.px, s.py, s.pz, s.dx, s.dy, s.dz)
          : null;
      // A mesh face that coincides with an analytical boundary (an imported LGP
      // under the shading plane, an imported Reflector under its analytic plane)
      // must not win by a floating-point hair: the boundary condition keeps
      // priority, so the same impact is classified the same way in both solvers.
      if (ihit && (hitIdx < 0 || ihit.t < hitT - 1e-9)) {
        const body = ihit.body;
        const roleCode = body.triRole[ihit.triangle];
        const nOut = ihit.normal;
        const cosN = s.dx * nOut.x + s.dy * nOut.y + s.dz * nOut.z;
        const entering = cosN < 0;
        const incidentAngleDeg = (Math.acos(Math.min(1, Math.abs(cosN))) * 180) / Math.PI;
        const segStartPower = s.power;
        const segPathStart = s.pathLength;
        const alpha = s.medium === 'lgp' ? model.alphaBulk : s.medium === 'cad' ? s.cadAlpha : 0;
        let incidentPower =
          s.medium !== 'air' && model.bulkAbsorption
            ? beerLambert(s.power, alpha, ihit.t)
            : s.power;
        absorbedPower += s.power - incidentPower;
        s.pathLength += ihit.t;
        s.lastSurfaceId = body.surfaceId;
        const surfaceRef: SurfaceDef | null =
          detail != null
            ? {
                id: body.surfaceId,
                label: `${body.label} · CAD face ${body.faceInfo[body.mesh.faceIds[ihit.triangle]]?.faceId ?? '?'}`,
                kind: 'imported',
                origin: ihit.point,
                normal: nOut,
                uAxis: vec3(0, 0, 1),
                vAxis: vec3(1, 0, 0),
                uMin: 0,
                uMax: 0,
                vMin: 0,
                vMax: 0,
                geometryRevision: 0,
                partId: body.partId,
              }
            : null;
        const pushImported = (
          interaction: InteractionType,
          classification: RayClassification,
          medium: Medium,
        ): void => {
          builder.push(
            s.px, s.py, s.pz, ihit.point.x, ihit.point.y, ihit.point.z,
            rayIndex, body.surfaceId, segStartPower, segPathStart,
            emissionAngleDeg, ray.sourceId, interaction, classification, medium,
          );
          measure?.push(
            s.px, s.py, s.pz, ihit.point.x, ihit.point.y, ihit.point.z,
            segStartPower, s.medium, body.surfaceId, 0, rayIndex,
          );
          segmentCount += 1;
        };

        // ---- Dielectric CAD Body --------------------------------------------
        if (roleCode === 1) {
          const nested = entering && s.medium !== 'air';
          const foreignExit = !entering && s.cadBodyId !== body.partId;
          if (nested || foreignExit) {
            // An ambiguous medium boundary is never resolved by guessing a
            // normal: the interface is booked as absorption (WO §8).
            absorbedPower += incidentPower;
            pushImported('absorption', 'absorbed', s.medium);
            pushDetail(
              detail, vec3(s.px, s.py, s.pz), ihit.point, ihit.t, surfaceRef, s.medium,
              segStartPower, incidentPower, 0, 0, incidentPower, incidentAngleDeg,
              null, null, s.medium === 'lgp' ? model.nLgp : s.medium === 'cad' ? s.cadN : 1,
              s.medium === 'lgp' ? model.nLgp : s.medium === 'cad' ? s.cadN : 1, null,
              'absorption', s.branch,
            );
            branchOutcome = finish(s, 'absorbed', body.surfaceId, 0);
            break;
          }
          // R2.1 CP1/WP-04 — Effective Extraction on a STEP-imported waveguide.
          // The bottom face is auto-detected from its downward normal (or the
          // user-assigned face) and the pattern is evaluated in LGP-local
          // coordinates. The interaction is sampled exactly like the analytical
          // face, so a STEP round-trip cannot change the extraction statistics.
          if (
            model.extraction &&
            body.waveguide &&
            !entering &&
            s.cadBodyId === body.partId &&
            nOut.z < -0.5
          ) {
            const runtime = model.extraction;
            const local = toLocalPoint(runtime.frame, ihit.point);
            const probability = evaluatePattern(runtime.config, local.x, local.y, {
              length: runtime.frame.length,
              width: runtime.frame.width,
              shadingLength: runtime.shadingLength,
            });
            if (probability > 0) {
              branchEnergy.patternHits += 1;
              if (rng() < probability) {
                const absorbedNow = incidentPower * runtime.config.absorptance;
                const scatterPower = incidentPower - absorbedNow;
                absorbedPower += absorbedNow;
                branchEnergy.patternAbsorbed += absorbedNow;
                branchEnergy.patternInteractions += 1;
                branchEnergy.patternScattered += scatterPower;
                const dir = sampleScatterDirection(
                  {
                    model: runtime.config.scattering,
                    inwardNormal: { x: -nOut.x, y: -nOut.y, z: -nOut.z },
                    incident: vec3(s.dx, s.dy, s.dz),
                    directionalAngleDeg: runtime.config.directionalAngleDeg,
                    directionalAzimuthDeg: runtime.config.directionalAzimuthDeg,
                    mixedDiffuseRatio: runtime.config.mixedDiffuseRatio,
                  },
                  rng(),
                  rng(),
                );
                pushImported('extraction-scatter', 'internal-reflection', s.medium);
                pushDetail(
                  detail, vec3(s.px, s.py, s.pz), ihit.point, ihit.t, surfaceRef, s.medium,
                  segStartPower, incidentPower, scatterPower, 0, absorbedNow, incidentAngleDeg,
                  null, null, body.refractiveIndex, body.refractiveIndex, null,
                  'extraction-scatter', s.branch,
                );
                recorder?.segment(
                  s.px, s.py, s.pz, ihit.point.x, ihit.point.y, ihit.point.z,
                  segStartPower, ihit.t, true,
                );
                measure?.push(
                  s.px, s.py, s.pz, ihit.point.x, ihit.point.y, ihit.point.z,
                  segStartPower, s.medium, body.surfaceId, 0, rayIndex,
                );
                s.bounce += 1;
                s.px = ihit.point.x + dir.x * model.eps;
                s.py = ihit.point.y + dir.y * model.eps;
                s.pz = ihit.point.z + dir.z * model.eps;
                s.dx = dir.x;
                s.dy = dir.y;
                s.dz = dir.z;
                s.power = scatterPower;
                s.lastSurfaceId = body.surfaceId;
                s.seed = mixSeed(mixSeed(s.seed, s.bounce, 0xe7a1), 1, 0xe7a1);
                rng = mulberry32(s.seed);
                if (scatterPower <= minPower) {
                  if (scatterPower > 0) residualPower += scatterPower;
                  s.power = 0;
                  branchOutcome = finish(s, 'power-threshold', body.surfaceId, 0);
                  break;
                }
                continue;
              }
            }
          }
          const n1 = entering
            ? s.medium === 'lgp'
              ? model.nLgp
              : s.medium === 'cad'
                ? s.cadN
                : 1
            : body.refractiveIndex;
          const n2 = entering ? body.refractiveIndex : 1;
          const inter = dielectricInteraction(vec3(s.dx, s.dy, s.dz), nOut, n1, n2);
          const guideCrossing =
            body.waveguide && entering && body.entranceFaceIndices.has(body.mesh.faceIds[ihit.triangle]);
          // CP3 §10 applies to the imported entrance face exactly as it does to
          // the analytical one: expand the transmitted horizontal angle, keep
          // vertical, keep power. A Face declared as a physical serration
          // surface disables the equivalent model (effectiveSerration).
          const transmittedDir =
            inter.refracted && model.serration.active && guideCrossing
              ? expandHorizontalDirection(inter.refracted, model.serration.expansion, {
                  preserveVertical: model.serration.preserveVertical,
                })
              : inter.refracted;
          const reflectedPower = incidentPower * inter.reflectance;
          const transmittedPower = inter.tir ? 0 : incidentPower * inter.transmittance;
          // §5.3 — in the fast solver the interface outcome is SAMPLED, so the
          // entrance bookkeeping must record the sampled weight, not the
          // deterministic Fresnel fraction (E[1{transmit}] = T, so E[w·1] = T·w).
          const fastInterface = model.solver === 'fast';
          let fastTransmit = false;
          if (fastInterface) {
            const total = reflectedPower + transmittedPower;
            fastTransmit = transmittedDir !== null && total > 0 && rng() < transmittedPower / total;
          }
          const isFirstEntry = guideCrossing && !s.enteredCadGuide;
          const interaction: InteractionType = inter.tir
            ? 'tir'
            : entering
              ? 'refraction-in'
              : 'refraction-out';
          pushImported(interaction, entering ? 'direct-coupling' : 'internal-reflection', s.medium);
          pushDetail(
            detail, vec3(s.px, s.py, s.pz), ihit.point, ihit.t, surfaceRef, s.medium,
            segStartPower, incidentPower, reflectedPower, transmittedPower, 0,
            inter.incidentAngleDeg, inter.refractionAngleDeg, inter.reflectionAngleDeg,
            n1, n2, inter.reflectance, interaction, s.branch,
          );
          recorder?.segment(
            s.px, s.py, s.pz, ihit.point.x, ihit.point.y, ihit.point.z,
            segStartPower, ihit.t, s.medium !== 'air',
            guideCrossing
              ? { transmittedPower: fastInterface ? (fastTransmit ? incidentPower : 0) : transmittedPower, isFirstEntry }
              : undefined,
          );
          if (guideCrossing) {
            branchEnergy.entranceIncident += incidentPower;
            if (fastInterface) {
              if (fastTransmit) {
                branchEnergy.entranceTransmitted += incidentPower;
                if (isFirstEntry) {
                  branchEnergy.entranceFirstEntry += incidentPower;
                  branchEnergy.coupledPower += incidentPower;
                  if (s.usedReflector) branchEnergy.coupledReflectorPower += incidentPower;
                  else branchEnergy.coupledDirectPower += incidentPower;
                } else {
                  branchEnergy.entranceReEntry += incidentPower;
                }
              } else {
                branchEnergy.entranceReflected += incidentPower;
              }
            } else {
              branchEnergy.entranceReflected += reflectedPower;
              branchEnergy.entranceTransmitted += transmittedPower;
              if (isFirstEntry) {
                branchEnergy.entranceFirstEntry += transmittedPower;
                branchEnergy.coupledPower += transmittedPower;
                if (s.usedReflector) branchEnergy.coupledReflectorPower += transmittedPower;
                else branchEnergy.coupledDirectPower += transmittedPower;
              } else {
                branchEnergy.entranceReEntry += transmittedPower;
              }
            }
          }

          const bounce = s.bounce + 1;
          const seedNext = mixSeed(s.seed, bounce, 0xc4d5);
          if (fastInterface) {
            // §5.3 — sample ONE branch with the Fresnel probability; the ray keeps
            // its full incident power, so E[picked] = the deterministic split.
            const chooseTransmit = fastTransmit;
            const dir = chooseTransmit && transmittedDir ? transmittedDir : inter.reflected;
            const medium: Medium = chooseTransmit ? (entering ? 'cad' : 'air') : s.medium;
            profile.fresnelEvaluations += 1;
            s.px = ihit.point.x + dir.x * model.eps;
            s.py = ihit.point.y + dir.y * model.eps;
            s.pz = ihit.point.z + dir.z * model.eps;
            s.dx = dir.x; s.dy = dir.y; s.dz = dir.z;
            s.power = incidentPower;
            s.bounce = bounce;
            s.medium = medium;
            s.cadBodyId = medium === 'cad' ? body.partId : null;
            s.cadN = medium === 'cad' ? body.refractiveIndex : 0;
            s.cadAlpha = medium === 'cad' ? body.absorptionCoefficient : 0;
            s.seed = mixSeed(seedNext, 1, 0xc4d5);
            s.lastSurfaceId = importedExitSurface(body, nOut);
            s.enteredCadGuide = s.enteredCadGuide || guideCrossing;
            if (medium === 'cad' && !inter.tir) s.internalReflections += 1;
            if (inter.tir) s.tirCount += 1;
            rng = mulberry32(s.seed);
            if (russianRoulette(s, ray.power, model, rng, profile)) {
              branchOutcome = finish(s, 'power-threshold', body.surfaceId, 0);
              break;
            }
            continue;
          }
          const transmitDominant = transmittedPower > reflectedPower && transmittedDir !== null;
          const mainDir = transmitDominant && transmittedDir ? transmittedDir : inter.reflected;
          const mainPower = transmitDominant ? transmittedPower : reflectedPower;
          const mainMedium: Medium = transmitDominant ? (entering ? 'cad' : 'air') : s.medium;
          const altDir = transmitDominant ? inter.reflected : transmittedDir;
          const altPower = transmitDominant ? reflectedPower : transmittedPower;
          const altMedium: Medium = transmitDominant ? s.medium : entering ? 'cad' : 'air';

          if (altPower > branchFloor && altDir) {
            profile.branchSplits += 1;
            stack.push({
              px: ihit.point.x + altDir.x * model.eps,
              py: ihit.point.y + altDir.y * model.eps,
              pz: ihit.point.z + altDir.z * model.eps,
              dx: altDir.x, dy: altDir.y, dz: altDir.z,
              power: altPower, bounce, medium: altMedium,
              cadBodyId: altMedium === 'cad' ? body.partId : null,
              cadN: altMedium === 'cad' ? body.refractiveIndex : 0,
              cadAlpha: altMedium === 'cad' ? body.absorptionCoefficient : 0,
              branch: ++branchCounter,
              seed: mixSeed(seedNext, 2, 0xc4d5),
              pathLength: s.pathLength,
              usedReflector: s.usedReflector,
              enteredLgp: s.enteredLgp,
              enteredCadGuide: altMedium === 'cad' ? true : s.enteredCadGuide,
              internalReflections: s.internalReflections + (s.medium === 'cad' && !inter.tir ? 1 : 0),
              tirCount: s.tirCount + (inter.tir ? 1 : 0),
              lastSurfaceId: body.surfaceId,
            });
          } else if (altPower > 0) {
            residualPower += altPower;
          }
          if (mainPower <= minPower) {
            if (mainPower > 0) residualPower += mainPower;
            branchOutcome = finish(s, 'power-threshold', body.surfaceId, 0);
            break;
          }
          s.px = ihit.point.x + mainDir.x * model.eps;
          s.py = ihit.point.y + mainDir.y * model.eps;
          s.pz = ihit.point.z + mainDir.z * model.eps;
          s.dx = mainDir.x; s.dy = mainDir.y; s.dz = mainDir.z;
          s.power = mainPower;
          s.bounce = bounce;
          s.medium = mainMedium;
          s.cadBodyId = mainMedium === 'cad' ? body.partId : null;
          s.cadN = mainMedium === 'cad' ? body.refractiveIndex : 0;
          s.cadAlpha = mainMedium === 'cad' ? body.absorptionCoefficient : 0;
          s.seed = mixSeed(seedNext, 1, 0xc4d5);
          s.lastSurfaceId = importedExitSurface(body, nOut);
          s.enteredCadGuide = s.enteredCadGuide || guideCrossing;
          s.internalReflections += s.medium === 'cad' && !inter.tir ? 1 : 0;
          s.tirCount += inter.tir ? 1 : 0;
          rng = mulberry32(s.seed);
          continue;
        }

        // ---- Reflector / Guard / Absorber CAD Body ---------------------------
        if (roleCode === 3) {
          absorbedPower += incidentPower;
          pushImported('absorption', 'absorbed', s.medium);
          pushDetail(
            detail, vec3(s.px, s.py, s.pz), ihit.point, ihit.t, surfaceRef, s.medium,
            segStartPower, incidentPower, 0, 0, incidentPower, incidentAngleDeg,
            null, null, 1, 1, null, 'absorption', s.branch,
          );
          branchOutcome = finish(s, 'absorbed', body.surfaceId, 0);
          break;
        }
        if (roleCode === 2 || roleCode === 4) {
          const isGuard = roleCode === 4;
          if (!entering) {
            // Back side of an opaque housing / reflector shell.
            absorbedPower += incidentPower;
            pushImported('absorption', 'absorbed', s.medium);
            branchOutcome = finish(s, 'absorbed', body.surfaceId, 0);
            break;
          }
          const absorbed = incidentPower * (1 - body.reflectance);
          const outPower = incidentPower * body.reflectance;
          absorbedPower += absorbed;
          if (isGuard) {
            branchEnergy.guardIncident += incidentPower;
            branchEnergy.guardAbsorbed += absorbed;
            branchEnergy.guardReflected += outPower;
          } else {
            branchEnergy.reflectorPower += outPower;
          }
          const isDiffuseDominant = body.diffuseRatio > 0.5;
          pushImported(
            isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect',
            isGuard ? 'absorbed' : 'reflector-assisted-coupling',
            s.medium,
          );
          pushDetail(
            detail, vec3(s.px, s.py, s.pz), ihit.point, ihit.t, surfaceRef, s.medium,
            segStartPower, incidentPower, outPower, 0, absorbed, incidentAngleDeg,
            null, incidentAngleDeg, 1, 1, null,
            isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect', s.branch,
          );
          const facing =
            cosN > 0
              ? { x: -nOut.x, y: -nOut.y, z: -nOut.z }
              : { x: nOut.x, y: nOut.y, z: nOut.z };
          const specDir = {
            x: s.dx - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.x,
            y: s.dy - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.y,
            z: s.dz - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.z,
          };
          const diffusePick = rng() < body.diffuseRatio;
          const mainDir = diffusePick ? orientToHemisphere(sampleLambertian(rng(), rng()), facing) : specDir;
          if (outPower <= minPower) {
            if (outPower > 0) residualPower += outPower;
            branchOutcome = finish(s, 'power-threshold', body.surfaceId, 0);
            break;
          }
          s.px = ihit.point.x + mainDir.x * model.eps;
          s.py = ihit.point.y + mainDir.y * model.eps;
          s.pz = ihit.point.z + mainDir.z * model.eps;
          s.dx = mainDir.x; s.dy = mainDir.y; s.dz = mainDir.z;
          s.power = outPower;
          s.bounce += 1;
          s.medium = 'air';
          s.cadBodyId = null;
          s.cadN = 0;
          s.cadAlpha = 0;
          s.seed = mixSeed(mixSeed(s.seed, s.bounce, 0x6a5d), 1, 0x6a5d);
          rng = mulberry32(s.seed);
          continue;
        }
        // A triangle without an optical Role is never intersected (triActive=0);
        // reaching this point means the Body has no usable role — absorb, don't guess.
        absorbedPower += incidentPower;
        branchOutcome = finish(s, 'absorbed', body.surfaceId, 0);
        break;
      }
      if (hitIdx < 0) {
        // CP2 §11 — Impact Position Clipping. A ray that leaves the scene has
        // no further impact; its render segment is not extended. Physics does not
        // stop here: the detector observation and the measurement cache still
        // see the real (bounded) propagation, because rendering and physics
        // termination are separate concerns.
        const t = escapeDistance(scene, vec3(s.px, s.py, s.pz));
        const ex = s.px + s.dx * t;
        const ey = s.py + s.dy * t;
        const ez = s.pz + s.dz * t;
        if (model.escapeRender === 'bounds' || segmentCount === 0) {
          // No impact at all: the only truthful render is the path clipped at the
          // scene bound (there is no impact position to end on).
          const tRender = Math.min(t, boxExitDistance(scene, vec3(s.px, s.py, s.pz), vec3(s.dx, s.dy, s.dz)));
          builder.push(
            s.px, s.py, s.pz,
            s.px + s.dx * tRender, s.py + s.dy * tRender, s.pz + s.dz * tRender,
            rayIndex, SURFACE_ID.FREE_SPACE, s.power, s.pathLength,
            emissionAngleDeg, ray.sourceId, 'escape', 'side-leakage', s.medium,
          );
        }
        // The Ray Inspector keeps the bounded escape leg: it is real propagation
        // (physics), just not a rendered ray extension (CP2 §11 separation).
        pushDetail(
          detail, vec3(s.px, s.py, s.pz), vec3(ex, ey, ez), t, null, s.medium,
          s.power, s.power, 0, s.power, 0, null, null, null, null, null, null, 'escape',
          s.branch,
        );
        recorder?.segment(s.px, s.py, s.pz, ex, ey, ez, s.power, t, s.medium !== 'air');
        measure?.push(s.px, s.py, s.pz, ex, ey, ez, s.power, s.medium, SURFACE_ID.FREE_SPACE, 0, rayIndex);
        segmentCount++;
        s.pathLength += t;
        s.px = ex;
        s.py = ey;
        s.pz = ez;
        branchOutcome = finish(s, 'escaped', s.lastSurfaceId, s.power);
        break;
      }

      const surf = scene.surfaces[hitIdx];
      const hx = s.px + s.dx * hitT;
      const hy = s.py + s.dy * hitT;
      const hz = s.pz + s.dz * hitT;
      const cosOut = s.dx * surf.normal.x + s.dy * surf.normal.y + s.dz * surf.normal.z;
      const incidentAngleDeg = (Math.acos(Math.min(1, Math.abs(cosOut))) * 180) / Math.PI;
      const mediumAlpha = s.medium === 'lgp' ? model.alphaBulk : s.medium === 'cad' ? s.cadAlpha : 0;
      let incidentPower =
        s.medium !== 'air' && model.bulkAbsorption
          ? beerLambert(s.power, mediumAlpha, hitT)
          : s.power;
      absorbedPower += s.power - incidentPower;
      const segStartPower = s.power;
      const segPathStart = s.pathLength;
      s.pathLength += hitT;

      // ---- R2.1 CP1 — Effective Extraction Pattern (WP-01 §1.3–§1.5) ---------
      // The pattern is an optical property of the LGP Bottom Surface, evaluated at
      // the impact position in LGP-local coordinates. A pattern interaction
      // replaces the regular surface interaction for the share it takes: the
      // scattered share continues INSIDE the LGP along a re-distributed direction
      // and is then traced by the normal Snell/Fresnel/TIR/Reflector logic.
      //
      //   Incident = Scattered + Absorbed            (no power is created)
      //
      // Fast Monte Carlo and the deterministic solver sample the pattern
      // interaction ONCE with P_ext and keep the ray's power (probability is
      // never also applied as a weight). The deterministic solver differs only
      // in that it follows every Fresnel branch instead of sampling the
      // interface, so both solvers estimate the same scattering lobe.
      if (model.extraction && s.medium === 'lgp' && surf.id === SURFACE_ID.LGP_BOTTOM) {
        const runtime = model.extraction;
        const local = toLocalPoint(runtime.frame, vec3(hx, hy, hz));
        const probability = evaluatePattern(runtime.config, local.x, local.y, {
          length: runtime.frame.length,
          width: runtime.frame.width,
          shadingLength: runtime.shadingLength,
        });
        if (probability > 0) {
          branchEnergy.patternHits += 1;
          const inward = { x: -surf.normal.x, y: -surf.normal.y, z: -surf.normal.z };
          const scatterOpts = {
            model: runtime.config.scattering,
            inwardNormal: inward,
            incident: vec3(s.dx, s.dy, s.dz),
            directionalAngleDeg: runtime.config.directionalAngleDeg,
            directionalAzimuthDeg: runtime.config.directionalAzimuthDeg,
            mixedDiffuseRatio: runtime.config.mixedDiffuseRatio,
          };
          if (rng() < probability) {
              const absorbedNow = incidentPower * runtime.config.absorptance;
              const scatterPower = incidentPower - absorbedNow;
              absorbedPower += absorbedNow;
              branchEnergy.patternAbsorbed += absorbedNow;
              branchEnergy.patternInteractions += 1;
              branchEnergy.patternScattered += scatterPower;
              const dir = sampleScatterDirection(scatterOpts, rng(), rng());
              builder.push(
                s.px, s.py, s.pz, hx, hy, hz,
                rayIndex, surf.id, segStartPower, segPathStart,
                emissionAngleDeg, ray.sourceId, 'extraction-scatter', 'internal-reflection', s.medium,
              );
              pushDetail(
                detail, vec3(s.px, s.py, s.pz), vec3(hx, hy, hz), hitT, surf, s.medium,
                segStartPower, incidentPower, scatterPower, 0, absorbedNow, incidentAngleDeg,
                null, null, model.nLgp, model.nLgp, null, 'extraction-scatter', s.branch,
              );
              recorder?.segment(s.px, s.py, s.pz, hx, hy, hz, segStartPower, hitT, true);
              measure?.push(s.px, s.py, s.pz, hx, hy, hz, segStartPower, s.medium, surf.id, 0, rayIndex);
              segmentCount++;
              s.bounce += 1;
              s.px = hx + dir.x * model.eps;
              s.py = hy + dir.y * model.eps;
              s.pz = hz + dir.z * model.eps;
              s.dx = dir.x;
              s.dy = dir.y;
              s.dz = dir.z;
              s.power = scatterPower;
              s.lastSurfaceId = surf.id;
              s.seed = mixSeed(mixSeed(s.seed, s.bounce, 0xe7a1), 1, 0xe7a1);
              rng = mulberry32(s.seed);
              if (scatterPower <= minPower) {
                if (scatterPower > 0) residualPower += scatterPower;
                branchOutcome = finish(s, 'power-threshold', surf.id, 0);
                break;
              }
              continue;
            }
            // No interaction at this hit: the regular surface physics applies.
        }
      }

      // ---- Physical shading boundary (PHY-FIX-06) ---------------------------
      //   absorbing  : T = 0, A = absorptance, R = 1 − A  (specular back into LGP)
      //   reflecting : T = 0, R = reflectance, A = 1 − R
      // Residual power never passes through the opaque boundary in its old
      // direction; energy is conserved exactly by A + R = 1.
      if (surf.id === SURFACE_ID.SHADING_ABSORBER) {
        const shading = model.shading;
        const absorbFraction = shading
          ? shading.mode === 'reflecting'
            ? 1 - shading.reflectance
            : shading.absorptance
          : 1;
        const reflectFraction = Math.max(0, Math.min(1, 1 - absorbFraction));
        const absorbed = incidentPower * absorbFraction;
        const reflected = incidentPower * reflectFraction;
        absorbedPower += absorbed;
        // Reflect back into the medium the ray came from (specular about the
        // surface plane); never continue along the incoming direction.
        const facing =
          s.dx * surf.normal.x + s.dy * surf.normal.y + s.dz * surf.normal.z > 0
            ? { x: -surf.normal.x, y: -surf.normal.y, z: -surf.normal.z }
            : surf.normal;
        const reflDir = {
          x: s.dx - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.x,
          y: s.dy - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.y,
          z: s.dz - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.z,
        };
        builder.push(
          s.px, s.py, s.pz, hx, hy, hz,
          rayIndex, surf.id, segStartPower, segPathStart,
          emissionAngleDeg, ray.sourceId,
          reflectFraction > 0 ? 'specular-reflect' : 'absorption', 'absorbed',
          s.medium,
        );
        pushDetail(
          detail, vec3(s.px, s.py, s.pz), vec3(hx, hy, hz), hitT, surf, s.medium,
          segStartPower, incidentPower, reflected, 0, absorbed, incidentAngleDeg,
          null, incidentAngleDeg, s.medium === 'lgp' ? model.nLgp : s.medium === 'cad' ? s.cadN : 1,
          s.medium === 'lgp' ? model.nLgp : s.medium === 'cad' ? s.cadN : 1, null,
          reflectFraction > 0 ? 'specular-reflect' : 'absorption',
          s.branch,
        );
        recorder?.segment(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, hitT, s.medium !== 'air',
        );
        measure?.push(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, s.medium, surf.id, 0, rayIndex,
        );
        segmentCount++;
        s.lastSurfaceId = surf.id;
        s.bounce++;
        if (reflected <= minPower) {
          if (reflected > 0) residualPower += reflected;
          branchOutcome = finish(s, 'absorbed', surf.id, 0);
          break;
        }
        s.px = hx + reflDir.x * model.eps;
        s.py = hy + reflDir.y * model.eps;
        s.pz = hz + reflDir.z * model.eps;
        s.dx = reflDir.x;
        s.dy = reflDir.y;
        s.dz = reflDir.z;
        s.power = reflected;
        continue;
      }

      // ---- Optical Guard (CP2 §7) -------------------------------------------
      // Guards are opaque housing walls: the non-reflected power is absorbed and
      // the reflected power is split into a specular and a diffuse share. A ray
      // that hits a Guard keeps being traced (it can re-enter the LGP), which is
      // what makes Guard ON/OFF change the leakage KPI.
      const guard = model.guards.get(surf.id);
      if (guard) {
        profile.guardHits += 1;
        if (cosOut >= 0) {
          // Back side of a housing wall: opaque, fully absorbing.
          absorbedPower += incidentPower;
          branchEnergy.guardIncident += incidentPower;
          branchEnergy.guardAbsorbed += incidentPower;
          builder.push(
            s.px, s.py, s.pz, hx, hy, hz,
            rayIndex, surf.id, segStartPower, segPathStart,
            emissionAngleDeg, ray.sourceId, 'absorption', 'absorbed', s.medium,
          );
          measure?.push(
            s.px, s.py, s.pz, hx, hy, hz,
            segStartPower, s.medium, surf.id, 0, rayIndex,
          );
          segmentCount++;
          branchOutcome = finish(s, 'absorbed', surf.id, 0);
          break;
        }
        const absorbed = incidentPower * (1 - guard.reflectance);
        const outPower = incidentPower * guard.reflectance;
        absorbedPower += absorbed;
        branchEnergy.guardIncident += incidentPower;
        branchEnergy.guardAbsorbed += absorbed;
        branchEnergy.guardReflected += outPower;
        const specPower = outPower * (1 - guard.diffuseRatio);
        const diffPower = outPower * guard.diffuseRatio;
        const isDiffuseDominant = diffPower > specPower;
        builder.push(
          s.px, s.py, s.pz, hx, hy, hz,
          rayIndex, surf.id, segStartPower, segPathStart,
          emissionAngleDeg, ray.sourceId,
          isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect',
          'absorbed', s.medium,
        );
        pushDetail(
          detail, vec3(s.px, s.py, s.pz), vec3(hx, hy, hz), hitT, surf, s.medium,
          segStartPower, incidentPower, outPower, 0, absorbed, incidentAngleDeg,
          null, incidentAngleDeg, 1, 1, null,
          isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect',
          s.branch,
        );
        recorder?.segment(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, hitT, s.medium !== 'air',
        );
        measure?.push(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, s.medium, surf.id, 0, rayIndex,
        );
        segmentCount++;

        const bounce = s.bounce + 1;
        const seedNext = mixSeed(s.seed, bounce, 0x6a5d);
        // Reflect the direction about the Guard plane.
        const facing =
          s.dx * surf.normal.x + s.dy * surf.normal.y + s.dz * surf.normal.z > 0
            ? { x: -surf.normal.x, y: -surf.normal.y, z: -surf.normal.z }
            : surf.normal;
        const specDir = {
          x: s.dx - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.x,
          y: s.dy - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.y,
          z: s.dz - 2 * (s.dx * facing.x + s.dy * facing.y + s.dz * facing.z) * facing.z,
        };
        // One reflected direction per hit, sampled from the specular / diffuse
        // mix (Monte Carlo). A diffuse housing would otherwise split into two
        // branches on every hit and grow exponentially over a closed cavity;
        // this keeps the power of the ray intact and the energy balance exact.
        const diffusePick = rng() < guard.diffuseRatio;
        const mainDir = diffusePick
          ? orientToHemisphere(sampleLambertian(rng(), rng()), facing)
          : specDir;

        if (outPower <= minPower) {
          if (outPower > 0) residualPower += outPower;
          branchOutcome = finish(s, 'power-threshold', surf.id, 0);
          break;
        }
        s.px = hx + mainDir.x * model.eps;
        s.py = hy + mainDir.y * model.eps;
        s.pz = hz + mainDir.z * model.eps;
        s.dx = mainDir.x;
        s.dy = mainDir.y;
        s.dz = mainDir.z;
        s.power = outPower;
        s.bounce = bounce;
        s.medium = 'air';
        s.cadBodyId = null;
        s.cadN = 0;
        s.cadAlpha = 0;
        s.seed = mixSeed(seedNext, 1, 0x6a5d);
        s.lastSurfaceId = surf.id;
        rng = mulberry32(s.seed);
        continue;
      }

      // ---- Reflector --------------------------------------------------------
      if (surf.id === SURFACE_ID.REFLECTOR) {
        profile.reflectorHits += 1;
        const refl = model.reflector;
        if (!refl || cosOut >= 0) {
          absorbedPower += incidentPower;
          builder.push(
            s.px, s.py, s.pz, hx, hy, hz,
            rayIndex, surf.id, segStartPower, segPathStart,
            emissionAngleDeg, ray.sourceId, 'absorption', 'absorbed', s.medium,
          );
          measure?.push(
            s.px, s.py, s.pz, hx, hy, hz,
            segStartPower, s.medium, surf.id, 0, rayIndex,
          );
          segmentCount++;
          branchOutcome = finish(s, 'absorbed', surf.id, 0);
          break;
        }
        const absorbed = incidentPower * (1 - refl.reflectance);
        absorbedPower += absorbed;
        const outPower = incidentPower * refl.reflectance;
        branchEnergy.reflectorPower += outPower;
        const specPower = outPower * refl.specularRatio;
        const diffPower = outPower * (1 - refl.specularRatio);
        const isDiffuseDominant = diffPower > specPower;
        builder.push(
          s.px, s.py, s.pz, hx, hy, hz,
          rayIndex, surf.id, segStartPower, segPathStart,
          emissionAngleDeg, ray.sourceId,
          isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect',
          'reflector-assisted-coupling', s.medium,
        );
        pushDetail(
          detail, vec3(s.px, s.py, s.pz), vec3(hx, hy, hz), hitT, surf, s.medium,
          segStartPower, incidentPower, outPower, 0, absorbed, incidentAngleDeg,
          null, incidentAngleDeg, 1, 1, null,
          isDiffuseDominant ? 'lambertian-reflect' : 'specular-reflect',
          s.branch,
        );
        recorder?.segment(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, hitT, s.medium !== 'air',
        );
        measure?.push(
          s.px, s.py, s.pz, hx, hy, hz,
          segStartPower, s.medium, surf.id, 0, rayIndex,
        );
        segmentCount++;
        const lamber = sampleLambertian(rng(), rng());
        const bounce = s.bounce + 1;
        const seedNext = mixSeed(s.seed, bounce, 0x9f11);
        const specDir = { x: s.dx, y: s.dy, z: -s.dz };

        const mainDir = isDiffuseDominant ? lamber : specDir;
        const mainPower = isDiffuseDominant ? diffPower : specPower;
        const altDir = isDiffuseDominant ? specDir : lamber;
        const altPower = isDiffuseDominant ? specPower : diffPower;

        if (model.solver === 'fast') {
          // §5.5 — one sampled reflection direction; the reflected power is the
          // whole (1 − absorbed) share, so no second branch is created.
          const chooseDiffuse = rng() < 1 - refl.specularRatio;
          const dir = chooseDiffuse ? lamber : specDir;
          s.px = hx + dir.x * model.eps;
          s.py = hy + dir.y * model.eps;
          s.pz = hz + dir.z * model.eps;
          s.dx = dir.x; s.dy = dir.y; s.dz = dir.z;
          s.power = outPower;
          s.bounce = bounce;
          s.medium = 'air';
          s.cadBodyId = null;
          s.cadN = 0;
          s.cadAlpha = 0;
          s.seed = mixSeed(seedNext, 1, 0x7a3);
          s.usedReflector = true;
          s.lastSurfaceId = surf.id;
          rng = mulberry32(s.seed);
          if (russianRoulette(s, ray.power, model, rng, profile)) {
            branchOutcome = finish(s, 'power-threshold', surf.id, 0);
            break;
          }
          continue;
        }

        if (altPower > branchFloor) {
          profile.branchSplits += 1;
          stack.push({
            px: hx + altDir.x * model.eps,
            py: hy + altDir.y * model.eps,
            pz: hz + altDir.z * model.eps,
            dx: altDir.x, dy: altDir.y, dz: altDir.z,
            power: altPower, bounce, medium: 'air',
            cadBodyId: null, cadN: 0, cadAlpha: 0,
            branch: ++branchCounter,
            seed: mixSeed(seedNext, 2, 0x7a3),
            pathLength: s.pathLength,
            usedReflector: true,
            enteredLgp: s.enteredLgp,
            enteredCadGuide: s.enteredCadGuide,
            internalReflections: s.internalReflections,
            tirCount: s.tirCount,
            lastSurfaceId: surf.id,
          });
        } else if (altPower > 0) {
          residualPower += altPower;
        }

        if (mainPower <= minPower) {
          if (mainPower > 0) residualPower += mainPower;
          branchOutcome = finish(s, 'power-threshold', surf.id, 0);
          break;
        }

        s.px = hx + mainDir.x * model.eps;
        s.py = hy + mainDir.y * model.eps;
        s.pz = hz + mainDir.z * model.eps;
        s.dx = mainDir.x; s.dy = mainDir.y; s.dz = mainDir.z;
        s.power = mainPower;
        s.bounce = bounce;
        s.medium = 'air';
        s.cadBodyId = null;
        s.cadN = 0;
        s.cadAlpha = 0;
        s.seed = mixSeed(seedNext, 1, 0x7a3);
        s.usedReflector = true;
        s.lastSurfaceId = surf.id;
        rng = mulberry32(s.seed);
        continue;
      }

      // ---- Dielectric LGP face ---------------------------------------------
      const inside = s.medium === 'lgp';
      const n1 = inside ? model.nLgp : 1;
      const n2 = inside ? 1 : model.nLgp;
      const inter = dielectricInteraction(
        { x: s.dx, y: s.dy, z: s.dz },
        surf.normal,
        n1,
        n2,
      );
      const reflectedPower = incidentPower * inter.reflectance;
      const transmittedPower = inter.tir ? 0 : incidentPower * inter.transmittance;
      const enterLgp = !inside && inter.refracted !== null;
      const isEntranceCrossing = enterLgp && surf.id === SURFACE_ID.LGP_ENTRANCE;
      const isFirstEntry = isEntranceCrossing && !s.enteredLgp;
      // CP3 §10 — Effective Serration is applied at the planar entrance face:
      // the transmitted direction is expanded horizontally (θ ×2), the vertical
      // angle is kept and the transmitted power is untouched, so the optical
      // power is preserved exactly. A physical serrated CAD surface switches the
      // equivalent model off (effectiveSerration.active === false).
      const transmittedDir =
        inter.refracted && model.serration.active && surf.id === SURFACE_ID.LGP_ENTRANCE
          ? expandHorizontalDirection(inter.refracted, model.serration.expansion, {
              preserveVertical: model.serration.preserveVertical,
            })
          : inter.refracted;
      // §5.3 — the fast solver samples the interface outcome, so the entrance
      // bookkeeping records the sampled weight (E[w·1{transmit}] = T·w).
      const fastInterface = model.solver === 'fast';
      let fastTransmit = false;
      if (fastInterface) {
        const total = reflectedPower + transmittedPower;
        fastTransmit = transmittedDir !== null && total > 0 && rng() < transmittedPower / total;
      }

      // R2.1 CP3 — Output Surface Accounting (WP-05 §5.2). Every top-face event is
      // booked into exactly one direction of the six-term ledger:
      //   inside → out : incident += I, reflected += R, transmitted += T
      //   outside → in : reEntered += T (a re-entry is never output)
      // TIR (T = 0) therefore lands in `fresnelReflected`, never in `transmitted`.
      if (surf.id === SURFACE_ID.LGP_TOP) {
        if (inside) {
          branchEnergy.topIncident += incidentPower;
          branchEnergy.topReflected += fastInterface
            ? fastTransmit
              ? 0
              : incidentPower
            : reflectedPower;
          branchEnergy.topTransmitted += fastInterface
            ? fastTransmit
              ? incidentPower
              : 0
            : transmittedPower;
        } else if (enterLgp) {
          branchEnergy.topReEntered += fastInterface
            ? fastTransmit
              ? incidentPower
              : 0
            : transmittedPower;
        }
      }

      let interaction: InteractionType;
      if (inter.tir) interaction = 'tir';
      else if (inside) interaction = 'refraction-out';
      else interaction = 'refraction-in';

      builder.push(
        s.px, s.py, s.pz, hx, hy, hz,
        rayIndex, surf.id, segStartPower, segPathStart,
        emissionAngleDeg, ray.sourceId, interaction,
        inside ? 'internal-reflection' : 'direct-coupling', s.medium,
      );
      pushDetail(
        detail, vec3(s.px, s.py, s.pz), vec3(hx, hy, hz), hitT, surf, s.medium,
        segStartPower, incidentPower, reflectedPower, transmittedPower, 0,
        inter.incidentAngleDeg, inter.refractionAngleDeg, inter.reflectionAngleDeg,
        n1, n2, inter.reflectance, interaction,
        s.branch,
      );
      recorder?.segment(
        s.px, s.py, s.pz, hx, hy, hz,
        segStartPower, hitT, s.medium !== 'air',
        isEntranceCrossing
          ? { transmittedPower: fastInterface ? (fastTransmit ? incidentPower : 0) : transmittedPower, isFirstEntry }
          : undefined,
      );
      measure?.push(
        s.px, s.py, s.pz, hx, hy, hz,
        segStartPower, s.medium, surf.id, 0, rayIndex,
      );
      segmentCount++;

      const bounce = s.bounce + 1;
      if (bounce > profile.maxBouncesSeen) profile.maxBouncesSeen = bounce;
      profile.bounces += 1;
      const seedNext = mixSeed(s.seed, bounce, 0xd3f1);
      const nextInternal = s.internalReflections + (inside && !inter.tir ? 1 : 0);
      const nextTir = s.tirCount + (inter.tir ? 1 : 0);
      if (isEntranceCrossing) {
        // PHY-FIX-05 — incidence, Fresnel reflection and transmission are
        // booked separately. Coupling efficiency uses the FIRST entry only;
        // a later re-entry is reported but never counted twice.
        branchEnergy.entranceIncident += incidentPower;
        if (fastInterface) {
          if (fastTransmit) {
            branchEnergy.entranceTransmitted += incidentPower;
            if (isFirstEntry) {
              branchEnergy.entranceFirstEntry += incidentPower;
              branchEnergy.coupledPower += incidentPower;
              if (s.usedReflector) branchEnergy.coupledReflectorPower += incidentPower;
              else branchEnergy.coupledDirectPower += incidentPower;
            } else {
              branchEnergy.entranceReEntry += incidentPower;
            }
          } else {
            branchEnergy.entranceReflected += incidentPower;
          }
        } else {
          branchEnergy.entranceReflected += reflectedPower;
          branchEnergy.entranceTransmitted += transmittedPower;
          if (isFirstEntry) {
            branchEnergy.entranceFirstEntry += transmittedPower;
            branchEnergy.coupledPower += transmittedPower;
            if (s.usedReflector) branchEnergy.coupledReflectorPower += transmittedPower;
            else branchEnergy.coupledDirectPower += transmittedPower;
          } else {
            branchEnergy.entranceReEntry += transmittedPower;
          }
        }
      }

      // §4.5 — Guided Power: LGP-internal light that crosses the top face into
      // the out-coupling side. It is an observation of the traced paths, not a
      // new sink (the same power is also part of Final Escape).
      if (inside && surf.id === SURFACE_ID.LGP_TOP) {
        branchEnergy.guidedPower += fastInterface ? (fastTransmit ? incidentPower : 0) : transmittedPower;
      }
      if (fastInterface) {
        // §5.3 — probabilistic Fresnel at the LGP boundary. P(T) = T / (R + T)
        // and the surviving ray keeps the incident power; TIR (T = 0) always
        // reflects exactly as the deterministic solver does.
        const chooseTransmit = fastTransmit;
        const dir = chooseTransmit && transmittedDir ? transmittedDir : inter.reflected;
        const medium: Medium = chooseTransmit ? (inside ? 'air' : 'lgp') : s.medium;
        profile.fresnelEvaluations += 1;
        s.px = hx + dir.x * model.eps;
        s.py = hy + dir.y * model.eps;
        s.pz = hz + dir.z * model.eps;
        s.dx = dir.x; s.dy = dir.y; s.dz = dir.z;
        s.power = incidentPower;
        s.bounce = bounce;
        s.medium = medium;
        s.seed = mixSeed(seedNext, 1, 0x1f2e);
        s.enteredLgp = s.enteredLgp || (chooseTransmit && !inside);
        s.internalReflections = nextInternal;
        s.tirCount = nextTir;
        s.lastSurfaceId = surf.id;
        rng = mulberry32(s.seed);
        if (russianRoulette(s, ray.power, model, rng, profile)) {
          branchOutcome = finish(s, 'power-threshold', surf.id, 0);
          break;
        }
        continue;
      }
      const transmitDominant = transmittedPower > reflectedPower && transmittedDir !== null;
      const mainDir = transmitDominant && transmittedDir ? transmittedDir : inter.reflected;
      const mainPower = transmitDominant ? transmittedPower : reflectedPower;
      const mainMedium: Medium = transmitDominant ? (inside ? 'air' : 'lgp') : s.medium;
      const altDir = transmitDominant ? inter.reflected : transmittedDir;
      const altPower = transmitDominant ? reflectedPower : transmittedPower;
      const altMedium: Medium = transmitDominant ? s.medium : inside ? 'air' : 'lgp';

      if (altPower > branchFloor && altDir) {
        profile.branchSplits += 1;
        stack.push({
          px: hx + altDir.x * model.eps,
          py: hy + altDir.y * model.eps,
          pz: hz + altDir.z * model.eps,
          dx: altDir.x, dy: altDir.y, dz: altDir.z,
          power: altPower, bounce, medium: altMedium,
          cadBodyId: altMedium === 'air' ? null : s.cadBodyId,
          cadN: altMedium === 'air' ? 0 : s.cadN,
          cadAlpha: altMedium === 'air' ? 0 : s.cadAlpha,
          branch: ++branchCounter,
          seed: mixSeed(seedNext, 2, 0x1f2e),
          pathLength: s.pathLength,
          usedReflector: s.usedReflector,
          // A branch is "entered" only if THAT branch crossed into the guide.
          // Inheriting the main branch's flag made a reflected branch's later
          // first entry look like a re-entry and under-counted coupling.
          enteredLgp: altMedium === 'lgp' ? true : s.enteredLgp,
          enteredCadGuide: s.enteredCadGuide,
          internalReflections: nextInternal,
          tirCount: nextTir,
          lastSurfaceId: surf.id,
        });
      } else if (altPower > 0) {
        residualPower += altPower;
      }

      if (mainPower <= minPower) {
        if (mainPower > 0) residualPower += mainPower;
        branchOutcome = finish(s, 'power-threshold', surf.id, 0);
        break;
      }

      s.px = hx + mainDir.x * model.eps;
      s.py = hy + mainDir.y * model.eps;
      s.pz = hz + mainDir.z * model.eps;
      s.dx = mainDir.x; s.dy = mainDir.y; s.dz = mainDir.z;
      s.power = mainPower;
      s.bounce = bounce;
      s.medium = mainMedium;
      s.seed = mixSeed(seedNext, 1, 0x1f2e);
      s.enteredLgp = s.enteredLgp || enterLgp;
      s.internalReflections = nextInternal;
      s.tirCount = nextTir;
      s.lastSurfaceId = surf.id;
    }

    if (branchOutcome) {
      account(branchOutcome);
      if (!primaryOutcome) primaryOutcome = branchOutcome;
    }
  }

  const outcome =
    primaryOutcome ??
    finish(
      {
        px: ray.origin.x, py: ray.origin.y, pz: ray.origin.z,
        dx: ray.direction.x, dy: ray.direction.y, dz: ray.direction.z,
        power: ray.power, bounce: 0, medium: 'air', cadBodyId: null, cadN: 0, cadAlpha: 0,
        branch: 0, seed, pathLength: 0,
        usedReflector: false, enteredLgp: false, enteredCadGuide: false, internalReflections: 0, tirCount: 0,
        lastSurfaceId: -1,
      },
      'guarded',
      -1,
      ray.power,
    );

  return {
    outcome,
    segments: segmentCount,
    energy: branchEnergy,
    absorbed: absorbedPower,
    residual: residualPower,
  };
}

export interface TraceRun {
  result: TraceResult;
  /** Full detail is present only when `collectPaths` was requested. */
  detailRays: Map<number, RayPath>;
}

function resolveSolver(
  project: ProjectFile,
  options: TraceOptions,
  scene: Scene,
  rayCount: number,
): SolverKind {
  const mode = options.solver ?? project.simulation.solverMode ?? 'deterministic';
  if (mode === 'deterministic' || mode === 'fast') return mode;
  // auto: a Guard cavity is where branch explosion happens, and a large run is
  // never inspected ray-by-ray — both are Fast Monte Carlo candidates.
  return scene.guards.length > 0 || rayCount >= 2000 ? 'fast' : 'deterministic';
}

function buildOpticalModel(
  project: ProjectFile,
  options: TraceOptions,
  scene: Scene,
  rayCount: number,
): OpticalModel {
  const reflector = activeReflector(project);
  return {
    nLgp: project.materials.lgp.refractiveIndex,
    alphaBulk: project.materials.lgp.absorptionCoefficient,
    bulkAbsorption: project.simulation.bulkAbsorption,
    reflector:
      reflector.enabled && reflector.reflectance > 0
        ? { reflectance: reflector.reflectance, specularRatio: reflector.specularRatio }
        : null,
    shading:
      activeShading(project).mode === 'reference'
        ? null
        : {
            mode: activeShading(project).mode as 'absorbing' | 'reflecting',
            absorptance: activeShading(project).absorptance,
            reflectance: activeShading(project).reflectance,
          },
    guards: new Map(
      scene.guards.map((g) => [g.surfaceId, { reflectance: g.reflectance, diffuseRatio: g.diffuseRatio }]),
    ),
    serration: (() => {
      const state = effectiveSerration(project);
      return {
        active: state.active,
        expansion: state.expansion,
        preserveVertical: project.serration?.preserveVertical !== false,
      };
    })(),
    extraction: (() => {
      const resolved = resolveExtraction(project);
      if (!resolved.active) return null;
      return {
        config: resolved.config,
        frame: resolved.frame,
        shadingLength: activeShading(project).length,
        imported: resolved.imported,
      };
    })(),
    imported: scene.imported,
    escapeRender: options.escapeRenderMode ?? 'impact',
    branchFloorShare: options.branchFloorShare ?? 0.001,
    solver: resolveSolver(project, options, scene, rayCount),
    rrStartBounce: options.rrStartBounce ?? 8,
    rrMinSurvival: options.rrMinSurvival ?? 0.1,
    rrWeightFloor: options.rrWeightFloor ?? 0.05,
    eps: NUMERIC.SELF_INTERSECTION_EPS,
    minPowerAbs: options.minPowerAbs ?? project.simulation.minPowerAbs ?? NUMERIC.MIN_POWER_ABS,
    minPowerFraction:
      options.minPowerFraction ?? project.simulation.minPowerFraction ?? NUMERIC.MIN_POWER_REL,
    maxBounces: options.maxBounces ?? project.simulation.maxBounces ?? NUMERIC.MAX_BOUNCES_DEFAULT,
    maxSegmentsPerRay: NUMERIC.MAX_SEGMENTS_PER_RAY,
  };
}

/**
 * Trace a batch of emitted rays.
 *
 * Deterministic for a given project, ray list and seed: every branch derives its
 * RNG stream from (seed, ray index, bounce, branch), so no result depends on
 * traversal order or on how many rays are traced at once (PHY-15).
 */
export function traceRays(
  project: ProjectFile,
  rays: EmittedRay[],
  options: TraceOptions = {},
  importedMeshes: Record<string, ImportedMeshData | undefined> = {},
): TraceRun {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const scene = buildScene(project, importedMeshes);
  const model = buildOpticalModel(project, options, scene, rays.length);
  const profile: TraceProfile = {
    solver: model.solver,
    intersectionCalls: 0,
    fresnelEvaluations: 0,
    branchSplits: 0,
    guardHits: 0,
    reflectorHits: 0,
    bounces: 0,
    maxBouncesSeen: 0,
    rrKilled: 0,
    rrSurvived: 0,
    rrKilledPower: 0,
    rrGainedPower: 0,
  };
  const seed = options.seed ?? project.simulation.randomSeed;
  const builder = new TraceBufferBuilder(Math.max(4096, rays.length * 6));
  const byClassification = Object.fromEntries(
    RAY_CLASSIFICATIONS.map((c) => [c, 0]),
  ) as Record<RayClassification, number>;
  const byClassificationPower = Object.fromEntries(
    RAY_CLASSIFICATIONS.map((c) => [c, 0]),
  ) as Record<RayClassification, number>;
  const detailRays = new Map<number, RayPath>();
  let initial = 0;
  let segmentsTotal = 0;
  let absorbedPower = 0;
  let residualPower = 0;
  let topLeakage = 0;
  let bottomLeakage = 0;
  let sideLeakage = 0;
  let absorbedTerminal = 0;
  let terminatedPower = 0;
  let coupledPower = 0;
  let coupledDirectPower = 0;
  let coupledReflectorPower = 0;
  let reflectorPower = 0;
  let guardIncident = 0;
  let guardAbsorbed = 0;
  let guardReflected = 0;
  let entranceIncident = 0;
  let entranceReflected = 0;
  let entranceTransmitted = 0;
  let entranceFirstEntry = 0;
  let entranceReEntry = 0;
  let guidedPower = 0;
  let topIncident = 0;
  let topReflected = 0;
  let topTransmitted = 0;
  let topReEntered = 0;
  let endFaceLeakage = 0;
  let patternHits = 0;
  let patternInteractions = 0;
  let patternScattered = 0;
  let patternAbsorbed = 0;
  const recorder = new DetectorRecorder(project);
  const measure = new MeasureCacheBuilder();
  const measureStride = Math.max(
    1,
    Math.floor(options.measurementStride ?? Math.max(1, Math.ceil(rays.length / 4000))),
  );
  let cancelled = false;
  let processed = 0;

  for (let i = 0; i < rays.length; i++) {
    if (options.shouldCancel && options.shouldCancel()) {
      cancelled = true;
      break;
    }
    const ray = rays[i];
    const globalIndex = (options.rayIndexOffset ?? 0) + i;
    recorder.beginRay(ray.sourceId);
    const sink: SegmentDetailSink | null = options.collectPaths ? { segments: [] } : null;
    const stride = Math.max(1, Math.floor(options.bufferStride ?? 1));
    const bufferRay = globalIndex % stride === 0;
    const measureRay = globalIndex % measureStride === 0;
    const rayStart = builder.count;
    const measureStart = measure.count;
    if (measureRay) {
      measure.rays += 1;
      measure.currentSource = ray.sourceId;
    }
    const {
      outcome,
      segments,
      energy: branchEnergy,
      absorbed: rayAbsorbed,
      residual: rayResidual,
    } = traceEmittedRay(
      scene,
      model,
      ray,
      globalIndex,
      mixSeed(seed, globalIndex, 0),
      bufferRay ? builder : NOOP_BUILDER,
      sink,
      recorder,
      measureRay ? measure : null,
      options.shouldCancel,
      profile,
    );
    const classification = classifyOutcome(outcome);
    recorder.endRay(classification);
    if (bufferRay) builder.backfillClassification(rayStart, CLASSIFICATION_CODE[classification] ?? 8);
    if (measureRay) measure.backfillClassification(measureStart, CLASSIFICATION_CODE[classification] ?? 8);
    segmentsTotal += segments;
    processed++;
    initial += ray.power;
    absorbedPower += rayAbsorbed;
    residualPower += rayResidual;

    topLeakage += branchEnergy.topLeakage;
    bottomLeakage += branchEnergy.bottomLeakage;
    coupledPower += branchEnergy.coupledPower;
    coupledDirectPower += branchEnergy.coupledDirectPower;
    coupledReflectorPower += branchEnergy.coupledReflectorPower;
    reflectorPower += branchEnergy.reflectorPower;
    guardIncident += branchEnergy.guardIncident;
    guardAbsorbed += branchEnergy.guardAbsorbed;
    guardReflected += branchEnergy.guardReflected;
    entranceIncident += branchEnergy.entranceIncident;
    entranceReflected += branchEnergy.entranceReflected;
    entranceTransmitted += branchEnergy.entranceTransmitted;
    entranceFirstEntry += branchEnergy.entranceFirstEntry;
    entranceReEntry += branchEnergy.entranceReEntry;
    guidedPower += branchEnergy.guidedPower;
    topIncident += branchEnergy.topIncident;
    topReflected += branchEnergy.topReflected;
    topTransmitted += branchEnergy.topTransmitted;
    topReEntered += branchEnergy.topReEntered;
    endFaceLeakage += branchEnergy.endFaceLeakage;
    patternHits += branchEnergy.patternHits;
    patternInteractions += branchEnergy.patternInteractions;
    patternScattered += branchEnergy.patternScattered;
    patternAbsorbed += branchEnergy.patternAbsorbed;
    sideLeakage += branchEnergy.sideLeakage;
    absorbedTerminal += branchEnergy.absorbedTerminal;
    terminatedPower += branchEnergy.terminatedPower;
    byClassification[classification] += 1;
    byClassificationPower[classification] += outcome.finalPower;

    if (sink) {
      detailRays.set(globalIndex, {
        id: globalIndex,
        sourceId: ray.sourceId,
        initialPower: ray.power,
        finalPower: outcome.finalPower,
        segments: sink.segments,
        classification,
        termination: outcome.termination,
        pathLength: outcome.pathLength,
        internalReflections: outcome.internalReflections,
        tirCount: outcome.tirCount,
        directCoupling: outcome.enteredLgp && !outcome.usedReflector,
        reflectorAssisted: outcome.enteredLgp && outcome.usedReflector,
        exitSurfaceId: outcome.exitSurfaceId,
        endPosition: outcome.endPosition,
        endDirection: outcome.endDirection,
        emissionThetaDeg: ray.thetaDeg,
        emissionPhiDeg: ray.phiDeg,
      });
    }

    if (options.onProgress && (i % 200 === 0 || i === rays.length - 1)) {
      options.onProgress(processed, rays.length);
    }
  }

  const accounted =
    topLeakage +
    bottomLeakage +
    sideLeakage +
    absorbedTerminal +
    terminatedPower +
    absorbedPower +
    residualPower;
  const balanceError = initial - accounted;
  // R2.1 CP5 — Russian Roulette reweights samples instead of moving power, so a
  // single Fast run can differ from the emitted power by that weight change.
  // Booking it makes the physical check exact:
  //   initial + gained − killed − accounted = 0  (up to float rounding)
  const estimator =
    profile.rrKilled > 0 || profile.rrSurvived > 0
      ? {
          rrKilled: profile.rrKilled,
          killedPower: profile.rrKilledPower,
          rrSurvived: profile.rrSurvived,
          gainedPower: profile.rrGainedPower,
          netAdjustment: profile.rrGainedPower - profile.rrKilledPower,
        }
      : undefined;
  const conservationError = initial + profile.rrGainedPower - profile.rrKilledPower - accounted;
  const energy: EnergyReport = {
    initial,
    entrance: {
      incident: entranceIncident,
      reflected: entranceReflected,
      transmitted: entranceTransmitted,
      firstEntry: entranceFirstEntry,
      reEntry: entranceReEntry,
    },
    coupledPower,
    coupledDirectPower,
    coupledReflectorPower,
    reflectorPower,
    guard: { incident: guardIncident, absorbed: guardAbsorbed, reflected: guardReflected },
    output: {
      incident: topIncident,
      fresnelReflected: topReflected,
      transmitted: topTransmitted,
      reEntered: topReEntered,
      netOutput: topTransmitted - topReEntered,
      finalEscaped: topLeakage,
    },
    extraction: {
      active: model.extraction != null,
      patternHits,
      patternInteractions,
      scatteredPower: patternScattered,
      absorbedPower: patternAbsorbed,
    },
    endFaceLeakage,
    optical: {
      guardIncident,
      guardReflected,
      guardAbsorbed,
      reEntry: entranceReEntry,
      guided: guidedPower,
      finalEscape: topLeakage + bottomLeakage + sideLeakage,
      residual: residualPower,
    },
    topLeakage,
    bottomLeakage,
    sideLeakage,
    absorbed: absorbedTerminal + absorbedPower,
    terminated: terminatedPower,
    residual: residualPower,
    accounted,
    balanceError,
    relativeError: initial > 0 ? balanceError / initial : 0,
    estimator,
    conservationError,
    conservationRelError: initial > 0 ? conservationError / initial : 0,
  };
  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  const summary: RayCountSummary = {
    rays: processed,
    segments: segmentsTotal,
    byClassification,
    byClassificationPower,
  };
  const stats: TraceStats = {
    elapsedMs,
    raysPerSecond: elapsedMs > 0 ? (processed * 1000) / elapsedMs : 0,
    segments: segmentsTotal,
  };
  const detection = recorder.result as DetectionResult;
  detection.entrance = {
    incident: entranceIncident,
    reflected: entranceReflected,
    transmitted: entranceTransmitted,
    firstEntry: entranceFirstEntry,
    reEntry: entranceReEntry,
  };
  const result: TraceResult = {
    energy,
    summary,
    stats,
    buffer: builder.finalize(),
    detection,
    measurement: measure.finalize(processed),
    profile: options.profile === false ? undefined : profile,
  };
  if (cancelled) result.summary.rays = processed;
  return { result, detailRays };
}

/** Discards all write operations (used when a ray is computed but not rendered). */
const NOOP_BUILDER: TraceBufferBuilder = Object.create(TraceBufferBuilder.prototype) as TraceBufferBuilder;
NOOP_BUILDER.count = 0;
NOOP_BUILDER.positions = EMPTY_F32;
NOOP_BUILDER.rayIndex = EMPTY_U32;
NOOP_BUILDER.surfaceId = EMPTY_U16;
NOOP_BUILDER.power = EMPTY_F32;
NOOP_BUILDER.pathLength = EMPTY_F32;
NOOP_BUILDER.emissionAngleDeg = EMPTY_F32;
NOOP_BUILDER.sourceId = EMPTY_U16;
NOOP_BUILDER.interaction = EMPTY_U8;
NOOP_BUILDER.classification = EMPTY_U8;
NOOP_BUILDER.medium = EMPTY_U8;
NOOP_BUILDER.ensure = () => undefined;
NOOP_BUILDER.push = () => undefined;
NOOP_BUILDER.backfillClassification = () => undefined;

/** Convenience: trace a single emitted ray and return the full path. */
export function traceSingleRay(
  project: ProjectFile,
  ray: EmittedRay,
  options: TraceOptions = {},
): RayPath {
  const run = traceRays(project, [ray], { ...options, collectPaths: true });
  const path = run.detailRays.get(0);
  if (path) return path;
  throw new Error('GEISLI: single ray was not traced.');
}

/** Convenience: trace a batch with full detail (fan mode). */
export function traceDetailed(
  project: ProjectFile,
  rays: EmittedRay[],
  options: TraceOptions = {},
): RayPath[] {
  const run = traceRays(project, rays, { ...options, collectPaths: true });
  return Array.from(run.detailRays.values());
}

/** Convenience wrapper used by the UI to read the active LED configuration. */
export function activeLedCount(project: ProjectFile): number {
  return activeLed(project).count;
}
