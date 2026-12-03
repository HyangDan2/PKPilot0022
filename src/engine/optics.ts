import type { Vec3 } from './types';
import { clamp, dot, negate, normalize, reflect, vec3, RAD } from './vec3';

/**
 * Unpolarised Fresnel reflectance for a dielectric interface.
 *
 * @param cosI cosine of the incidence angle (>= 0, measured to the normal)
 * @param n1   refractive index of the incident medium
 * @param n2   refractive index of the transmission medium
 */
export function fresnelReflectance(cosI: number, n1: number, n2: number): {
  reflectance: number;
  transmittance: number;
  tir: boolean;
  cosT: number;
} {
  const c = clamp(cosI, 0, 1);
  const eta = n1 / n2;
  const sinT2 = eta * eta * (1 - c * c);
  if (sinT2 >= 1) {
    return { reflectance: 1, transmittance: 0, tir: true, cosT: 0 };
  }
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (n1 * c - n2 * cosT) / (n1 * c + n2 * cosT);
  const rp = (n2 * c - n1 * cosT) / (n2 * c + n1 * cosT);
  const reflectance = clamp((rs * rs + rp * rp) / 2, 0, 1);
  return { reflectance, transmittance: 1 - reflectance, tir: false, cosT };
}

/** Critical angle (radians) for total internal reflection, or null when n1 <= n2. */
export function criticalAngle(n1: number, n2: number): number | null {
  if (!(n1 > n2)) return null;
  return Math.asin(clamp(n2 / n1, -1, 1));
}

/** Snell's law: returns the refracted (transmitted) direction, or null on TIR. */
export function refract(d: Vec3, nFacing: Vec3, eta: number): Vec3 | null {
  const cosI = -dot(d, nFacing);
  if (cosI <= 0) return null;
  const sinT2 = eta * eta * (1 - cosI * cosI);
  if (sinT2 >= 1) return null;
  const cosT = Math.sqrt(1 - sinT2);
  return normalize({
    x: eta * d.x + (eta * cosI - cosT) * nFacing.x,
    y: eta * d.y + (eta * cosI - cosT) * nFacing.y,
    z: eta * d.z + (eta * cosI - cosT) * nFacing.z,
  });
}

export interface DielectricInteraction {
  reflectance: number;
  transmittance: number;
  tir: boolean;
  /** Direction of the reflected branch. */
  reflected: Vec3;
  /** Direction of the refracted branch (null on TIR). */
  refracted: Vec3 | null;
  incidentAngleDeg: number;
  refractionAngleDeg: number | null;
  reflectionAngleDeg: number;
}

/**
 * Full dielectric interface interaction with an outward-facing surface normal.
 * Handles incidence from either side; angles are measured to the normal.
 */
export function dielectricInteraction(
  d: Vec3,
  nOutward: Vec3,
  n1: number,
  n2: number,
): DielectricInteraction {
  const facing = dot(d, nOutward) > 0 ? negate(nOutward) : nOutward;
  const cosI = clamp(-dot(d, facing), 0, 1);
  const { reflectance, transmittance, tir, cosT } = fresnelReflectance(cosI, n1, n2);
  const reflected = normalize(reflect(d, facing));
  const refracted = tir ? null : refract(d, facing, n1 / n2);
  const incidentAngleDeg = Math.acos(clamp(cosI, -1, 1)) * RAD;
  return {
    reflectance,
    transmittance,
    tir,
    reflected,
    refracted,
    incidentAngleDeg,
    refractionAngleDeg: tir ? null : Math.acos(clamp(cosT, -1, 1)) * RAD,
    reflectionAngleDeg: incidentAngleDeg,
  };
}

/** Beer–Lambert attenuation over a path of `distanceMm` inside an absorbing medium. */
export function beerLambert(power: number, absorptionCoefficient: number, distanceMm: number): number {
  if (absorptionCoefficient <= 0 || distanceMm <= 0) return power;
  return power * Math.exp(-absorptionCoefficient * distanceMm);
}

/** Returns the reflected direction for a perfect specular surface. */
export function specularReflect(d: Vec3, nOutward: Vec3): Vec3 {
  return normalize(reflect(d, nOutward));
}

/**
 * Cosine-weighted (Lambertian) sample of the hemisphere around +Z.
 * `u1`, `u2` are uniform random numbers in [0, 1).
 */
export function sampleLambertian(u1: number, u2: number): Vec3 {
  const r = Math.sqrt(u1);
  const phi = 2 * Math.PI * u2;
  const z = Math.sqrt(Math.max(0, 1 - u1));
  return vec3(r * Math.cos(phi), r * Math.sin(phi), z);
}

/** Isotropic (uniform over the sphere) sample — used by Uniform angular distribution. */
export function sampleUniformSphere(u1: number, u2: number): Vec3 {
  const z = 2 * u1 - 1;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  const phi = 2 * Math.PI * u2;
  return vec3(r * Math.cos(phi), r * Math.sin(phi), z);
}

/**
 * Rotate a direction from the emitter's local frame (+X = emitting normal) into
 * world space using the LED tilts. Horizontal tilt rotates about Z, vertical
 * tilt about Y.
 */
export function applyTilt(d: Vec3, horizontalTiltRad: number, verticalTiltRad: number): Vec3 {
  const ch = Math.cos(horizontalTiltRad);
  const sh = Math.sin(horizontalTiltRad);
  const x1 = ch * d.x - sh * d.y;
  const y1 = sh * d.x + ch * d.y;
  const z1 = d.z;
  const cv = Math.cos(verticalTiltRad);
  const sv = Math.sin(verticalTiltRad);
  return normalize(vec3(cv * x1 + sv * z1, y1, -sv * x1 + cv * z1));
}

/** Reflectance split helper for a partially specular reflector. */
export function splitReflectance(reflectance: number, specularRatio: number): {
  absorbed: number;
  specular: number;
  diffuse: number;
} {
  const r = clamp(reflectance, 0, 1);
  const s = clamp(specularRatio, 0, 1);
  const absorbed = 1 - r;
  return { absorbed, specular: r * s, diffuse: r * (1 - s) };
}

/** Scalar triple product; useful for geometric sanity checks. */
export const triple = (a: Vec3, b: Vec3, c: Vec3): number =>
  a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x);

/** Area of a rectangle with half extents (mm). */
export const rectArea = (width: number, height: number): number => width * height;

/** Cosine of the angle between two vectors, clamped. */
export const cosBetween = (a: Vec3, b: Vec3): number => {
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  if (la < 1e-15 || lb < 1e-15) return 0;
  return clamp(dot(a, b) / (la * lb), -1, 1);
};

/** Convenience: advance a point along a unit direction by a length. */
export const advance = (p: Vec3, d: Vec3, t: number): Vec3 => ({
  x: p.x + d.x * t,
  y: p.y + d.y * t,
  z: p.z + d.z * t,
});
