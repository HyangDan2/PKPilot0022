/**
 * GEISLI Engine v2.0 — core type definitions.
 *
 * This module is pure TypeScript: it must never import React, Three.js or any
 * browser-only API. Everything here runs unchanged in a Web Worker, in Node
 * (Vitest) or on the main thread.
 *
 * Coordinate system (right-handed, millimetres):
 *   X : propagation into the LGP (entrance face at X = 0, LEDs at X < 0)
 *   Y : LED array / pitch direction
 *   Z : LGP thickness direction (top face at +Z)
 *
 * Emission direction from horizontal angle theta and vertical angle phi:
 *   dx = cos(phi) * cos(theta)
 *   dy = cos(phi) * sin(theta)
 *   dz = sin(phi)
 * UI uses degrees, the engine works in radians.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type RayClassification =
  | 'direct-coupling'
  | 'reflector-assisted-coupling'
  | 'internal-reflection'
  | 'total-internal-reflection'
  | 'top-leakage'
  | 'bottom-leakage'
  | 'side-leakage'
  | 'absorbed'
  | 'terminated';

export const RAY_CLASSIFICATIONS: RayClassification[] = [
  'direct-coupling',
  'reflector-assisted-coupling',
  'internal-reflection',
  'total-internal-reflection',
  'top-leakage',
  'bottom-leakage',
  'side-leakage',
  'absorbed',
  'terminated',
];

export const RAY_CLASSIFICATION_LABEL: Record<RayClassification, string> = {
  'direct-coupling': 'Direct Coupling',
  'reflector-assisted-coupling': 'Reflector-assisted Coupling',
  'internal-reflection': 'Internal Reflection',
  'total-internal-reflection': 'Total Internal Reflection',
  'top-leakage': 'Top Leakage',
  'bottom-leakage': 'Bottom Leakage',
  'side-leakage': 'Side Leakage',
  absorbed: 'Absorbed',
  terminated: 'Terminated',
};

export type InteractionType =
  | 'emission'
  | 'refraction-in'
  | 'refraction-out'
  | 'fresnel-reflect'
  | 'tir'
  | 'specular-reflect'
  | 'lambertian-reflect'
  | 'absorption'
  | 'escape'
  | 'termination'
  /** R2.1 CP1 — a pattern (extraction) scattering event on the LGP bottom face. */
  | 'extraction-scatter';

export type Medium = 'air' | 'lgp' | 'cad';

export interface SurfaceRef {
  id: number;
  label: string;
}

/** One straight propagation leg terminated by an optical interaction. */
export interface RaySegment {
  /** Segment start position (mm). */
  start: Vec3;
  /** Segment end position (mm). */
  end: Vec3;
  /** Geometric length in mm. */
  length: number;
  /** Surface the segment ended on; -1 when it escaped to free space. */
  surfaceId: number;
  surfaceLabel: string;
  /** Medium the light travelled in during this segment. */
  medium: Medium;
  /** Branch index: 0 is the primary chain, >0 are split-off branches. */
  branch: number;
  /** Optical power at the start of the segment (W). */
  startPower: number;
  /** Optical power incident on the surface after medium attenuation (W). */
  incidentPower: number;
  /** Power carried away by the reflected branch (W). */
  reflectedPower: number;
  /** Power carried away by the transmitted branch (W). */
  transmittedPower: number;
  /** Power absorbed at this interaction (W). */
  absorbedPower: number;
  /** Angle between the incident ray and the surface normal, degrees. */
  incidentAngleDeg: number | null;
  /** Refraction angle (from the normal), degrees. */
  refractionAngleDeg: number | null;
  /** Reflection angle (from the normal), degrees. */
  reflectionAngleDeg: number | null;
  /** Refractive index on the incident side. */
  n1: number | null;
  /** Refractive index on the transmission side. */
  n2: number | null;
  /** Unpolarised Fresnel reflectance of this interface (0..1). */
  fresnelReflectance: number | null;
  interaction: InteractionType;
}

export type TerminationReason =
  | 'escaped'
  | 'absorbed'
  | 'max-bounces'
  | 'power-threshold'
  | 'guarded'
  | 'cancelled';

export interface RayPath {
  id: number;
  /** LED index that emitted the ray (0-based). */
  sourceId: number;
  initialPower: number;
  finalPower: number;
  segments: RaySegment[];
  classification: RayClassification;
  termination: TerminationReason;
  /** Total geometric path length, mm. */
  pathLength: number;
  /** Number of Fresnel/TIR internal reflections inside the LGP. */
  internalReflections: number;
  tirCount: number;
  /** True when the ray entered the LGP through the entrance face directly. */
  directCoupling: boolean;
  /** True when the ray reached the LGP after a reflector bounce. */
  reflectorAssisted: boolean;
  /** Surface through which the ray finally left the LGP (0 if never left). */
  exitSurfaceId: number;
  endPosition: Vec3;
  endDirection: Vec3;
  /** Horizontal/nominal emission angle in degrees (theta). */
  emissionThetaDeg: number;
  /** Vertical/nominal emission angle in degrees (phi). */
  emissionPhiDeg: number;
}

export interface EntranceEnergy {
  /** Power incident on the entrance face X = 0 (W). */
  incident: number;
  /** Power reflected at the entrance interface (Fresnel, W). */
  reflected: number;
  /** Power transmitted through the entrance interface (W). */
  transmitted: number;
  /** Part of `transmitted` from the first entry of a ray (W) — Coupling basis. */
  firstEntry: number;
  /** Part of `transmitted` from re-entry after the ray had left the LGP (W). */
  reEntry: number;
}

/**
 * R2.1 CP5 — Monte Carlo estimator weight ledger.
 *
 * Russian Roulette keeps the estimator unbiased by changing a sample's weight
 * instead of removing power physically: a surviving branch is divided by its
 * survival probability and a killed branch simply stops carrying power. Wings
 * added (`gainedPower`) and removed (`killedPower`) by that rule are NOT a
 * physical source or sink. Booking them separately makes the exact identity
 *
 *   initial + gainedPower − killedPower − accounted = conservationError ≈ 0
 *
 * hold on a single run, so a real leak can never hide inside the Markov-chain
 * noise (see R2.1 CP5 root-cause report).
 */
export interface EstimatorWeightLedger {
  /** Branches killed by Russian Roulette. */
  rrKilled: number;
  /** Power those kills removed from the traced set (W). */
  killedPower: number;
  /** Branches that survived Russian Roulette and were re-weighted. */
  rrSurvived: number;
  /** Extra weight the survivals added to the ledger (W). */
  gainedPower: number;
  /** Weight change carried into the buckets: gainedPower − killedPower (W). */
  netAdjustment: number;
}

export interface EnergyReport {
  initial: number;
  /**
   * PHY-FIX-05 — entrance Fresnel accounting. `coupledPower` equals
   * `entrance.firstEntry`: a re-entry is never counted twice in the coupling
   * efficiency.
   */
  entrance: EntranceEnergy;
  /** Power that actually crossed the entrance face into the LGP (W). */
  coupledPower: number;
  /** Part of coupledPower that entered without any reflector bounce (W). */
  coupledDirectPower: number;
  /** Part of coupledPower that entered after ≥1 reflector bounce (W). */
  coupledReflectorPower: number;
  /** Power reflected by the reflector at least once (W, not an energy bucket). */
  reflectorPower: number;
  /**
   * WO-R2-POC-CORRECTION §4.5 — Optical Accounting of a Guarded cavity.
   * These are separated values, not new sinks: Guided is the power that left the
   * LGP through the top face into the out-coupling side, Final Escape the total
   * power that left the assembly, Residual the untracked remainder.
   */
  optical?: OpticalAccounting;
  /** Power reflected by the reflector at least once (W, not an energy bucket). */
  /** CP2 — Optical Guard bookkeeping (W). Incident is a diagnostic; the */
  /** absorbed share is already inside `absorbed` and the reflected share is not */
  /** an energy bucket (it is still being traced). */
  guard?: { incident: number; absorbed: number; reflected: number };
  /**
   * R2.1 CP3 — Output Surface Accounting (WP-05 §5.2). Six separate values, so a
   * TIR event can never be read as output and a re-entry is never counted twice.
   */
  output?: OutputSurfaceAccounting;
  /** R2.1 CP1 — Effective Extraction Pattern accounting (WP-01 §1.5). */
  extraction?: ExtractionAccounting;
  /** R2.1 CP3 — power that finally left the assembly through the LGP end face. */
  endFaceLeakage?: number;
  topLeakage: number;
  bottomLeakage: number;
  sideLeakage: number;
  absorbed: number;
  terminated: number;
  residual: number;
  /** Sum of all accounted buckets. */
  accounted: number;
  /**
   * initial - accounted, the raw ledger difference of a single run. For the
   * Fast (Monte Carlo) solver this also contains the Russian Roulette weight
   * adjustment (`estimator`), which is an estimator property, not a sink.
   */
  balanceError: number;
  /** balanceError / initial. */
  relativeError: number;
  /**
   * R2.1 CP5 — the Monte Carlo weight adjustment that sits between the physical
   * buckets and the emitted power. Absent on a run where no branch was
   * re-weighted. Use `conservationError` for the physics check.
   */
  estimator?: EstimatorWeightLedger;
  /** initial + gainedPower − killedPower − accounted (W). ~0 up to rounding. */
  conservationError: number;
  /** conservationError / initial. The energy-conservation figure of merit. */
  conservationRelError: number;
}

/**
 * R2.1 CP3 — Output Surface Accounting (WP-05 §5.2).
 *
 *   incident         power incident on the LGP top face from inside
 *   fresnelReflected power reflected there (TIR included — it is NOT output)
 *   transmitted      power that actually crossed the top interface (Fresnel T)
 *   reEntered        power that crossed the top interface back INTO the LGP
 *   netOutput        transmitted − reEntered (surface-level net output)
 *   finalEscaped     power that finally left the assembly through the top face
 */
export interface OutputSurfaceAccounting {
  incident: number;
  fresnelReflected: number;
  transmitted: number;
  reEntered: number;
  netOutput: number;
  finalEscaped: number;
}

/** R2.1 CP1 — Effective extraction pattern accounting. */
export interface ExtractionAccounting {
  /** Pattern was active in this run (Effective Extraction). */
  active: boolean;
  /** Surface hits inside the pattern domain (candidate extraction events). */
  patternHits: number;
  /** Hits where an extraction interaction actually occurred (sampled/weighted). */
  patternInteractions: number;
  /** Power carried by the scattered branches (W). */
  scatteredPower: number;
  /** Power absorbed by the pattern itself (W) — part of `absorbed`. */
  absorbedPower: number;
}

export interface OpticalAccounting {
  /** Power incident on Guard surfaces (W). */
  guardIncident: number;
  /** Power reflected by Guard surfaces (W). */
  guardReflected: number;
  /** Power absorbed by Guard surfaces (W). */
  guardAbsorbed: number;
  /** Power that re-entered the LGP after leaving it (W). */
  reEntry: number;
  /** Power that left the LGP through its top face into the out-coupling side (W). */
  guided: number;
  /** Total power that finally escaped the assembly (W). */
  finalEscape: number;
  /** Power not resolved by the solver (W). */
  residual: number;
}

export interface RayCountSummary {
  rays: number;
  segments: number;
  byClassification: Record<RayClassification, number>;
  byClassificationPower: Record<RayClassification, number>;
}

export interface TraceStats {
  elapsedMs: number;
  raysPerSecond: number;
  segments: number;
}

export interface TraceResult {
  energy: EnergyReport;
  summary: RayCountSummary;
  stats: TraceStats;
  /** Compact render buffers (structure-of-arrays) for the 3D viewport. */
  buffer: TraceBuffer;
  /** Non-invasive detector accumulators and the virtual X-scan. */
  detection: import('./detector').DetectionResult;
  /** CP3 — segments for cache-based detector re-measurement (subsampled). */
  measurement: MeasureSegmentCache;
  /**
   * WO-R2-POC-CORRECTION §5.2 — solver counters of this run (deterministic or
   * fast), used by the profiling report and the status bar.
   */
  profile?: TraceProfile;
}

export interface TraceProfile {
  solver: 'deterministic' | 'fast';
  intersectionCalls: number;
  fresnelEvaluations: number;
  branchSplits: number;
  guardHits: number;
  reflectorHits: number;
  bounces: number;
  maxBouncesSeen: number;
  rrKilled: number;
  rrSurvived: number;
  rrKilledPower: number;
  /** R2.1 CP5 — weight added back by surviving Russian Roulette branches (W). */
  rrGainedPower: number;
}

/**
 * CP3 — cache used by the Interactive Detector.
 *
 * A detector move must never re-run the ray tracing. The whole traced path is
 * kept here (subsampled when the run is large, `rays / totalRays` gives the
 * share represented) and `remeasure.ts` intersects it with the new plane.
 */
export interface MeasureSegmentCache {
  /** Rays represented in the cache. */
  rays: number;
  /** Rays traced by the run. */
  totalRays: number;
  /** Segment count. */
  count: number;
  /** 6 floats per segment: x1,y1,z1,x2,y2,z2 */
  positions: Float32Array;
  /** Optical power at the segment start (W). */
  power: Float32Array;
  /** 1 = segment inside the LGP, 0 = air. */
  medium: Uint8Array;
  surfaceId: Uint16Array;
  /** Final classification of the ray the segment belongs to. */
  classification: Uint8Array;
  rayIndex: Uint32Array;
  sourceId: Uint16Array;
}

/** Structure-of-arrays render buffer; one entry per segment. */
export interface TraceBuffer {
  count: number;
  /** 6 floats per segment: x1,y1,z1,x2,y2,z2 */
  positions: Float32Array;
  /** ray index per segment */
  rayIndex: Uint32Array;
  /** surface id per segment (0 = free space) */
  surfaceId: Uint16Array;
  /** optical power at segment start, W */
  power: Float32Array;
  /** path length accumulated at segment start, mm */
  pathLength: Float32Array;
  /** emission angle magnitude, deg */
  emissionAngleDeg: Float32Array;
  /** source LED index */
  sourceId: Uint16Array;
  /** interaction type code per segment */
  interaction: Uint8Array;
  /** classification code per segment */
  classification: Uint8Array;
  /** medium code per segment: 0 = air, 1 = LGP (CP3 cache re-measurement) */
  medium: Uint8Array;
}
