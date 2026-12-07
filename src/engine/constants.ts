/** GEISLI Engine v2.0 — physical constants, surface registry and material data. */

/**
 * Stable surface identifiers. These are part of the Project JSON contract and
 * the Ray Inspector, so values must never be renumbered.
 */
export const SURFACE_ID = {
  FREE_SPACE: 0,
  LGP_ENTRANCE: 1,
  LGP_EXIT: 2,
  LGP_TOP: 3,
  LGP_BOTTOM: 4,
  LGP_SIDE_POS_Y: 5,
  LGP_SIDE_NEG_Y: 6,
  REFLECTOR: 7,
  SHADING_ABSORBER: 8,
  // R2 CP2 — Optical Guards (WO-R2-POC-CAD §7). Appended, never renumbered.
  GUARD_UPPER: 9,
  GUARD_LOWER: 10,
  GUARD_REAR: 11,
  GUARD_END: 12,
  GUARD_LEFT: 13,
  GUARD_RIGHT: 14,
} as const;

export const GUARD_SURFACE_ID: Record<string, number> = {
  'guard-upper': 9,
  'guard-lower': 10,
  'guard-rear': 11,
  'guard-end': 12,
  'guard-left': 13,
  'guard-right': 14,
};

export const SURFACE_LABEL: Record<number, string> = {
  0: 'Free space',
  1: 'LGP Entrance (X=0)',
  2: 'LGP Exit End (X=L)',
  3: 'LGP Top Face',
  4: 'LGP Bottom Face',
  5: 'LGP Side +Y',
  6: 'LGP Side −Y',
  7: 'Reflector',
  8: 'Shading Absorber',
  9: 'Upper Guard',
  10: 'Lower Guard',
  11: 'Rear Guard',
  12: 'End Guard',
  13: 'Left Guard',
  14: 'Right Guard',
};

export const INTERACTION_CODE: Record<string, number> = {
  emission: 0,
  'refraction-in': 1,
  'refraction-out': 2,
  'fresnel-reflect': 3,
  tir: 4,
  'specular-reflect': 5,
  'lambertian-reflect': 6,
  absorption: 7,
  escape: 8,
  termination: 9,
  'extraction-scatter': 10,
};

export const CLASSIFICATION_CODE: Record<string, number> = {
  'direct-coupling': 0,
  'reflector-assisted-coupling': 1,
  'internal-reflection': 2,
  'total-internal-reflection': 3,
  'top-leakage': 4,
  'bottom-leakage': 5,
  'side-leakage': 6,
  absorbed: 7,
  terminated: 8,
};

export const N_AIR = 1.0;

export interface MaterialPreset {
  id: string;
  name: string;
  refractiveIndex: number;
  /** Linear absorption coefficient at 550 nm, 1/mm. */
  absorptionCoefficient: number;
}

export const MATERIAL_PRESETS: MaterialPreset[] = [
  { id: 'pmma', name: 'PMMA', refractiveIndex: 1.49, absorptionCoefficient: 0.0005 },
  { id: 'pc', name: 'Polycarbonate (PC)', refractiveIndex: 1.586, absorptionCoefficient: 0.0008 },
  { id: 'glass', name: 'Soda-lime glass', refractiveIndex: 1.52, absorptionCoefficient: 0.0004 },
  { id: 'air', name: 'Air', refractiveIndex: 1.0, absorptionCoefficient: 0 },
];

/**
 * Default numerical-stability limits.
 *  - SELF_INTERSECTION_EPS: the ray origin is pushed this far (mm) past every
 *    surface it interacts with, so a ray can never re-hit the same plane.
 *  - MIN_POWER_ABS: absolute power floor (W) of a branch.
 *  - MIN_POWER_REL: fraction of the ray's initial power below which a branch is
 *    dropped and booked as residual power.
 */
export const NUMERIC = {
  SELF_INTERSECTION_EPS: 1e-7,
  PARALLEL_EPS: 1e-12,
  MIN_POWER_ABS: 1e-9,
  MIN_POWER_REL: 1e-6,
  MAX_BOUNCES_DEFAULT: 128,
  MAX_SEGMENTS_PER_RAY: 8192,
  MAX_TOTAL_SEGMENTS: 4_000_000,
} as const;

export const PMMA_CRITICAL_ANGLE_DEG = (Math.asin(1 / 1.49) * 180) / Math.PI; // ≈ 42.1553°
