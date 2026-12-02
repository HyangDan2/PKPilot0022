import type { Vec3 } from './types';

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

export const length = (a: Vec3): number => Math.sqrt(dot(a, a));

export function normalize(a: Vec3): Vec3 {
  const len = length(a);
  if (!Number.isFinite(len) || len < 1e-15) return vec3(0, 0, 0);
  return scale(a, 1 / len);
}

export const negate = (a: Vec3): Vec3 => vec3(-a.x, -a.y, -a.z);

export function reflect(d: Vec3, n: Vec3): Vec3 {
  // d - 2 (d·n) n ; n may point either way.
  const k = 2 * dot(d, n);
  return vec3(d.x - k * n.x, d.y - k * n.y, d.z - k * n.z);
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}

export function distance(a: Vec3, b: Vec3): number {
  return length(sub(a, b));
}

export function isFiniteVec(a: Vec3): boolean {
  return Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);
}

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

/**
 * Direction vector from horizontal angle theta and vertical angle phi (radians).
 * dx = cos(phi) cos(theta), dy = cos(phi) sin(theta), dz = sin(phi)
 */
export function directionFromAngles(thetaRad: number, phiRad: number): Vec3 {
  const cp = Math.cos(phiRad);
  return vec3(cp * Math.cos(thetaRad), cp * Math.sin(thetaRad), Math.sin(phiRad));
}

/** Inverse of directionFromAngles; returns {theta, phi} in radians. */
export function anglesFromDirection(d: Vec3): { theta: number; phi: number } {
  const len = length(d);
  if (len < 1e-15) return { theta: 0, phi: 0 };
  const x = d.x / len;
  const y = d.y / len;
  const z = d.z / len;
  return { theta: Math.atan2(y, x), phi: Math.asin(clamp(z, -1, 1)) };
}

export const angleBetweenDeg = (a: Vec3, b: Vec3): number => {
  const denom = length(a) * length(b);
  if (denom < 1e-15) return 0;
  const c = clamp(dot(a, b) / denom, -1, 1);
  return Math.acos(c) * RAD;
};

/** Rotate a vector about the Z axis by `rad`. */
export function rotateZ(v: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return vec3(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}

/** Rotate a vector about the Y axis by `rad`. */
export function rotateY(v: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
