import { NUMERIC } from './constants';
import { sampleDirection, directionFromDeg } from './distribution';
import { ledCenter } from './geometry';
import { applyTilt, sampleLambertian } from './optics';
import { activeLed } from './project';
import type { ProjectFile } from './project';
import type { Vec3 } from './types';
import { DEG, normalize, vec3 } from './vec3';

/** Deterministic, fast 32-bit PRNG (Mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable per-ray seed so results never depend on traversal order or worker count. */
export function mixSeed(seed: number, index: number, salt = 0): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (index + 0x85ebca6b), 0xcc9e2d51) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x1b873593) >>> 0;
  h = (h ^ (salt + 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export interface EmittedRay {
  origin: Vec3;
  direction: Vec3;
  power: number;
  sourceId: number;
  thetaDeg: number;
  phiDeg: number;
}

export interface EmissionOptions {
  rayCount: number;
  seed: number;
}

/** Number of rays allocated to each LED, with the remainder spread over the first LEDs. */
export function raysPerLed(totalRays: number, ledCount: number): number[] {
  const base = Math.floor(totalRays / ledCount);
  const rest = totalRays - base * ledCount;
  return Array.from({ length: ledCount }, (_, i) => base + (i < rest ? 1 : 0));
}

/**
 * Build the deterministic emission plan for a distribution simulation.
 * Every LED receives (approximately) the same number of rays and every ray
 * carries the same power, which keeps total flux independent of the shape of
 * the distribution (WO-03 §7.3 normalisation).
 */
export function createEmissionPlan(project: ProjectFile, options: EmissionOptions): EmittedRay[] {
  const led = activeLed(project);
  // CP5 §7 — imported LED Emitter Faces join the plan. Their share of the ray
  // budget follows their share of the emitted power, so the total flux (and the
  // Monte-Carlo sample size) stays what the project declares.
  const emitters = project.parts
    .filter((part) => part.geometrySource === 'imported' && part.enabled && part.opticalRole === 'led-emitter')
    .flatMap((part) => (part.emitters ?? []).filter((e) => e.enabled && e.powerW > 0).map((e) => ({ partId: part.id, emitter: e })));
  const emitterPower = emitters.reduce((sum, e) => sum + e.emitter.powerW, 0);
  const ledPower = led.powerPerLed * led.count;
  const totalPower = ledPower + emitterPower;
  const requested = Math.max(1, Math.floor(options.rayCount));
  const ledRays = totalPower > 0 ? Math.max(emitters.length > 0 ? 0 : 1, Math.round((requested * ledPower) / totalPower)) : requested;
  const counts = raysPerLed(Math.max(1, ledRays), led.count);
  const total = counts.reduce((a, b) => a + b, 0);
  const perRayPower = (led.powerPerLed * led.count) / Math.max(1, total);
  const hTilt = led.horizontalTiltDeg * DEG;
  const vTilt = led.verticalTiltDeg * DEG;
  const out: EmittedRay[] = [];

  for (let ledIndex = 0; ledIndex < led.count; ledIndex++) {
    const n = counts[ledIndex];
    const rng = mulberry32(mixSeed(options.seed, ledIndex, 0x51ed));
    const center = ledCenter(project, ledIndex);
    for (let k = 0; k < n; k++) {
      const origin =
        led.sourceType === 'point'
          ? center
          : vec3(
              center.x,
              center.y + (rng() - 0.5) * led.emittingWidth,
              center.z + (rng() - 0.5) * led.emittingHeight,
            );
      const sampled = sampleDirection(led.distribution, rng);
      const local = directionFromDeg(sampled.thetaDeg, sampled.phiDeg);
      const direction = normalize(applyTilt(local, hTilt, vTilt));
      out.push({
        origin,
        direction,
        power: perRayPower,
        sourceId: ledIndex,
        thetaDeg: sampled.thetaDeg,
        phiDeg: sampled.phiDeg,
      });
    }
  }

  // Imported emitter Faces: area-uniform origin, cosine-lobe direction around
  // the declared emission normal, power split proportional to each Face.
  emitters.forEach(({ emitter }, emitterIndex) => {
    const share = totalPower > 0 ? emitter.powerW / totalPower : 0;
    const n = Math.max(1, Math.round(requested * share));
    const rng = mulberry32(mixSeed(options.seed, 0x5eed + emitterIndex, 0x51ed));
    const dir = normalize(emitter.direction);
    const helper = Math.abs(dir.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
    let uAxis = normalize({
      x: helper.y * dir.z - helper.z * dir.y,
      y: helper.z * dir.x - helper.x * dir.z,
      z: helper.x * dir.y - helper.y * dir.x,
    });
    if (Math.hypot(uAxis.x, uAxis.y, uAxis.z) < 1e-9) uAxis = vec3(1, 0, 0);
    const vAxis = normalize({
      x: dir.y * uAxis.z - dir.z * uAxis.y,
      y: dir.z * uAxis.x - dir.x * uAxis.z,
      z: dir.x * uAxis.y - dir.y * uAxis.x,
    });
    const cosHalf = Math.cos(Math.max(1, Math.min(89, emitter.halfAngleDeg)) * DEG);
    for (let k = 0; k < n; k += 1) {
      const su = (rng() - 0.5) * emitter.uSizeMm;
      const sv = (rng() - 0.5) * emitter.vSizeMm;
      const origin = vec3(
        emitter.origin.x + uAxis.x * su + vAxis.x * sv,
        emitter.origin.y + uAxis.y * su + vAxis.y * sv,
        emitter.origin.z + uAxis.z * su + vAxis.z * sv,
      );
      // Cosine-weighted direction inside the declared cone.
      let sample = sampleLambertian(rng(), rng());
      const facing = sample.z < cosHalf ? Math.sqrt(Math.max(0, 1 - cosHalf * cosHalf)) / Math.max(1e-9, Math.hypot(sample.x, sample.y)) : 1;
      if (sample.z < cosHalf) sample = vec3(sample.x * facing, sample.y * facing, cosHalf);
      const direction = normalize(vec3(
        uAxis.x * sample.x + vAxis.x * sample.y + dir.x * sample.z,
        uAxis.y * sample.x + vAxis.y * sample.y + dir.y * sample.z,
        uAxis.z * sample.x + vAxis.z * sample.y + dir.z * sample.z,
      ));
      out.push({
        origin,
        direction,
        power: emitter.powerW / n,
        sourceId: led.count + emitterIndex,
        thetaDeg: (Math.atan2(direction.y, direction.x) * 180) / Math.PI,
        phiDeg: (Math.asin(Math.max(-1, Math.min(1, direction.z))) * 180) / Math.PI,
      });
    }
  });
  return out;
}

/** Total input flux of the active LED array (W). */
export function totalInputPower(project: ProjectFile): number {
  const led = activeLed(project);
  return led.powerPerLed * led.count;
}

export interface SingleRayOptions {
  ledIndex: number;
  thetaDeg: number;
  phiDeg: number;
  power?: number;
  /** Optional explicit aperture position offset (mm, in the LED plane). */
  originOverride?: Vec3;
}

/** Exact single ray from a chosen LED at a chosen absolute emission angle. */
export function createSingleRay(project: ProjectFile, options: SingleRayOptions): EmittedRay {
  const led = activeLed(project);
  const center = ledCenter(project, Math.min(Math.max(0, options.ledIndex), led.count - 1));
  const direction = directionFromDeg(options.thetaDeg, options.phiDeg);
  return {
    origin: options.originOverride ?? center,
    direction,
    power: options.power ?? 1,
    sourceId: Math.min(Math.max(0, options.ledIndex), led.count - 1),
    thetaDeg: options.thetaDeg,
    phiDeg: options.phiDeg,
  };
}

export type FanAxis = 'horizontal' | 'vertical' | 'combined';

export interface FanOptions {
  axis: FanAxis;
  ledIndex: number;
  startDeg: number;
  endDeg: number;
  stepDeg: number;
  phiStartDeg: number;
  phiEndDeg: number;
  phiStepDeg: number;
  power?: number;
}

export const MAX_FAN_RAYS = 4096;

/** Fan of rays within an angular range (WO-03 §7.2). */
export function createFanRays(project: ProjectFile, options: FanOptions): EmittedRay[] {
  const out: EmittedRay[] = [];
  const step = Math.max(0.05, Math.abs(options.stepDeg));
  const phiStep = Math.max(0.05, Math.abs(options.phiStepDeg));
  const lo = Math.min(options.startDeg, options.endDeg);
  const hi = Math.max(options.startDeg, options.endDeg);
  const pLo = Math.min(options.phiStartDeg, options.phiEndDeg);
  const pHi = Math.max(options.phiStartDeg, options.phiEndDeg);
  const power = options.power ?? 1;

  if (options.axis === 'horizontal') {
    for (let a = lo; a <= hi + 1e-9 && out.length < MAX_FAN_RAYS; a += step) {
      out.push(createSingleRay(project, { ledIndex: options.ledIndex, thetaDeg: a, phiDeg: 0, power }));
    }
  } else if (options.axis === 'vertical') {
    for (let p = pLo; p <= pHi + 1e-9 && out.length < MAX_FAN_RAYS; p += phiStep) {
      out.push(createSingleRay(project, { ledIndex: options.ledIndex, thetaDeg: 0, phiDeg: p, power }));
    }
  } else {
    outer: for (let p = pLo; p <= pHi + 1e-9; p += phiStep) {
      for (let a = lo; a <= hi + 1e-9; a += step) {
        out.push(createSingleRay(project, { ledIndex: options.ledIndex, thetaDeg: a, phiDeg: p, power }));
        if (out.length >= MAX_FAN_RAYS) break outer;
      }
    }
  }
  return out;
}

/** Aperture centre of LED `ledIndex` (mm) — entrance diagnostics. */
export function apertureCenter(project: ProjectFile, ledIndex: number): Vec3 {
  return ledCenter(project, ledIndex);
}

export const RAY_SELF_EPS = NUMERIC.SELF_INTERSECTION_EPS;
