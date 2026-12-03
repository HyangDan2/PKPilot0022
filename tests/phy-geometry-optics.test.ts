import { describe, expect, it } from 'vitest';
import { buildScene, intersectScene, intersectSurface, ledCenter } from '../src/engine/geometry';
import {
  criticalAngle,
  dielectricInteraction,
  fresnelReflectance,
  refract,
} from '../src/engine/optics';
import { createDefaultProject } from '../src/engine/project';
import { SURFACE_ID, PMMA_CRITICAL_ANGLE_DEG } from '../src/engine/constants';
import { DEG, RAD, normalize, reflect, vec3 } from '../src/engine/vec3';
import { createSingleRay, createEmissionPlan } from '../src/engine/emission';
import { traceSingleRay, traceRays } from '../src/engine/tracer';

const N_PMMA = 1.49;
const N_AIR = 1.0;

describe('PHY-01 Ray–Plane intersection', () => {
  it('hits an axis-aligned plane at the analytical distance', () => {
    const scene = buildScene(createDefaultProject());
    const top = scene.surfaces.find((s) => s.id === SURFACE_ID.LGP_TOP)!;
    const hit = intersectSurface(0.01, 1, 5, 0, 0, -1, top);
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(5 - 0.75, 12);
    expect(hit!.point.z).toBeCloseTo(0.75, 12);
  });

  it('returns null for a ray parallel to the plane', () => {
    const scene = buildScene(createDefaultProject());
    const top = scene.surfaces.find((s) => s.id === SURFACE_ID.LGP_TOP)!;
    expect(intersectSurface(0, 0, 0.75, 1, 0, 0, top)).toBeNull();
  });

  it('rejects hits outside the finite rectangle', () => {
    const scene = buildScene(createDefaultProject());
    const top = scene.surfaces.find((s) => s.id === SURFACE_ID.LGP_TOP)!;
    // x = 30.5 is outside the 30 mm long face
    expect(intersectSurface(30.5, 0, 5, 0, 0, -1, top)).toBeNull();
    // y = 16 is outside the 30 mm wide face
    expect(intersectSurface(10, 16, 5, 0, 0, -1, top)).toBeNull();
  });
});

describe('PHY-02 Ray–Box intersection', () => {
  it('finds the entrance face (X = 0) for a ray emitted from the LED plane', () => {
    const project = createDefaultProject();
    const scene = buildScene(project);
    const center = ledCenter(project, 2);
    const hit = intersectScene(scene, center.x, center.y, center.z, 1, 0, 0);
    expect(hit).not.toBeNull();
    expect(hit!.surface.id).toBe(SURFACE_ID.LGP_ENTRANCE);
    expect(hit!.t).toBeCloseTo(0.2, 12);
    expect(hit!.point.x).toBeCloseTo(0, 12);
  });

  it('selects the nearest of several candidate surfaces', () => {
    const project = createDefaultProject();
    const scene = buildScene(project);
    // start inside the LGP near the entrance, aim at the top face
    const hit = intersectScene(scene, 5, 0, 0, 0, 0, 1);
    expect(hit!.surface.id).toBe(SURFACE_ID.LGP_TOP);
    expect(hit!.t).toBeCloseTo(0.75, 12);
  });

  it('identifies the exit end for an in-plane ray', () => {
    const scene = buildScene(createDefaultProject());
    const hit = intersectScene(scene, 1, 0, 0, 1, 0, 0);
    expect(hit!.surface.id).toBe(SURFACE_ID.LGP_EXIT);
    expect(hit!.t).toBeCloseTo(29, 12);
  });
});

describe('PHY-03 Normal incidence', () => {
  it('Fresnel reflectance at normal incidence matches ((n1-n2)/(n1+n2))²', () => {
    const r = fresnelReflectance(1, N_AIR, N_PMMA);
    const expected = Math.pow((N_AIR - N_PMMA) / (N_AIR + N_PMMA), 2);
    expect(r.reflectance).toBeCloseTo(expected, 15);
    expect(r.transmittance).toBeCloseTo(1 - expected, 15);
    expect(r.tir).toBe(false);
  });

  it('sends the refracted ray straight on (0°) and books 4.0 % reflection', () => {
    const inter = dielectricInteraction(vec3(1, 0, 0), vec3(-1, 0, 0), N_AIR, N_PMMA);
    expect(inter.incidentAngleDeg).toBeCloseTo(0, 12);
    expect(inter.refractionAngleDeg).toBeCloseTo(0, 12);
    expect(inter.reflectance).toBeCloseTo(Math.pow((N_AIR - N_PMMA) / (N_AIR + N_PMMA), 2), 12);
    expect(inter.refracted!.x).toBeCloseTo(1, 12);
    expect(inter.reflected.x).toBeCloseTo(-1, 12);
  });
});

describe('PHY-04 Snell refraction', () => {
  it('air → PMMA at 45° refracts to asin(sin45 / 1.49)', () => {
    const d = normalize(vec3(Math.cos(45 * DEG), 0, Math.sin(45 * DEG)));
    const inter = dielectricInteraction(d, vec3(0, 0, 1), N_AIR, N_PMMA);
    const expected = Math.asin(Math.sin(45 * DEG) / N_PMMA) * RAD;
    expect(inter.incidentAngleDeg).toBeCloseTo(45, 10);
    expect(inter.refractionAngleDeg).toBeCloseTo(expected, 10);
    expect(inter.refracted).not.toBeNull();
  });

  it('obeys the vector form of Snell law (transmitted ray stays in the plane of incidence)', () => {
    const d = normalize(vec3(0.4, 0.5, -0.76));
    const n = vec3(0, 0, 1);
    const t = refract(d, n, 1 / N_PMMA)!;
    const normalPart = t.x * n.y - t.y * n.x;
    expect(normalPart).toBeCloseTo(0, 12);
    const sinI = Math.hypot(d.x, d.y);
    const sinT = Math.hypot(t.x, t.y);
    expect(sinT / sinI).toBeCloseTo(1 / N_PMMA, 10);
  });

  it('internal PMMA → air at 30° leaves at 48.16°', () => {
    const inter = dielectricInteraction(
      normalize(vec3(Math.sin(30 * DEG), 0, -Math.cos(30 * DEG))),
      vec3(0, 0, -1),
      N_PMMA,
      N_AIR,
    );
    expect(inter.incidentAngleDeg).toBeCloseTo(30, 10);
    const expected = Math.asin(N_PMMA * Math.sin(30 * DEG)) * RAD;
    expect(inter.refractionAngleDeg).toBeCloseTo(expected, 8);
  });
});

describe('PHY-05 Fresnel energy split', () => {
  it('R + T = 1 for a sweep of incidence angles', () => {
    for (let a = 0; a <= 89; a += 1) {
      const r = fresnelReflectance(Math.cos(a * DEG), N_PMMA, N_AIR);
      expect(r.reflectance + r.transmittance).toBeCloseTo(1, 14);
      expect(r.reflectance).toBeGreaterThanOrEqual(0);
      expect(r.reflectance).toBeLessThanOrEqual(1);
    }
  });

  it('matches the analytical unpolarised Fresnel value at 30° (PMMA → air)', () => {
    const a = 30 * DEG;
    const cosI = Math.cos(a);
    const sinT = (N_PMMA / N_AIR) * Math.sin(a);
    const cosT = Math.sqrt(1 - sinT * sinT);
    const rs = (N_PMMA * cosI - N_AIR * cosT) / (N_PMMA * cosI + N_AIR * cosT);
    const rp = (N_AIR * cosI - N_PMMA * cosT) / (N_AIR * cosI + N_PMMA * cosT);
    const expected = (rs * rs + rp * rp) / 2;
    expect(fresnelReflectance(cosI, N_PMMA, N_AIR).reflectance).toBeCloseTo(expected, 14);
  });

  it('has zero p-polarised reflectance at Brewster angle (energy still splits correctly)', () => {
    const brewster = Math.atan(N_PMMA / N_AIR) * RAD;
    const r = fresnelReflectance(Math.cos(brewster * DEG), N_AIR, N_PMMA);
    const cosI = Math.cos(brewster * DEG);
    const sinT = (N_AIR / N_PMMA) * Math.sin(brewster * DEG);
    const cosT = Math.sqrt(1 - sinT * sinT);
    const rs = (N_AIR * cosI - N_PMMA * cosT) / (N_AIR * cosI + N_PMMA * cosT);
    expect(r.reflectance).toBeCloseTo((rs * rs) / 2, 12);
    expect(r.reflectance).toBeGreaterThan(0);
    expect(r.transmittance).toBeCloseTo(1 - (rs * rs) / 2, 12);
  });

  it('conserves energy when the split is applied to a 1 W ray', () => {
    const r = fresnelReflectance(Math.cos(35 * DEG), N_AIR, N_PMMA);
    const reflected = 1 * r.reflectance;
    const transmitted = 1 * r.transmittance;
    expect(reflected + transmitted).toBeCloseTo(1, 15);
  });
});

describe('PHY-06 / PHY-07 critical angle and total internal reflection', () => {
  it('critical angle for PMMA (1.49) → air (1.0) is 42.1553°', () => {
    const c = criticalAngle(N_PMMA, N_AIR)!;
    expect(c * RAD).toBeCloseTo(42.15518, 3);
    expect(PMMA_CRITICAL_ANGLE_DEG).toBeCloseTo(42.15518, 3);
    expect(c * RAD).toBeGreaterThan(42.15);
    expect(c * RAD).toBeLessThan(42.16);
  });

  it('returns null when the second medium is denser', () => {
    expect(criticalAngle(N_AIR, N_PMMA)).toBeNull();
  });

  it('reflects 100 % above the critical angle', () => {
    const inter = dielectricInteraction(
      normalize(vec3(Math.cos(45 * DEG), 0, -Math.sin(45 * DEG))),
      vec3(0, 0, -1),
      N_PMMA,
      N_AIR,
    );
    expect(inter.tir).toBe(true);
    expect(inter.reflectance).toBe(1);
    expect(inter.transmittance).toBe(0);
    expect(inter.refracted).toBeNull();
  });

  it('transmits below the critical angle', () => {
    const inter = dielectricInteraction(
      normalize(vec3(Math.sin(40 * DEG), 0, -Math.cos(40 * DEG))),
      vec3(0, 0, -1),
      N_PMMA,
      N_AIR,
    );
    expect(inter.incidentAngleDeg).toBeCloseTo(40, 10);
    expect(inter.tir).toBe(false);
    expect(inter.reflectance).toBeLessThan(1);
    expect(inter.refracted).not.toBeNull();
  });
});

describe('PHY-08 specular reflection', () => {
  it('reflects at equal angle on the other side of the normal', () => {
    const d = normalize(vec3(0.3, 0, -0.95));
    const n = vec3(0, 0, 1);
    const r = reflect(d, n);
    expect(r.x).toBeCloseTo(d.x, 15);
    expect(r.z).toBeCloseTo(-d.z, 15);
    expect(Math.hypot(r.x, r.y, r.z)).toBeCloseTo(1, 12);
    const angleD = Math.acos(-d.z / Math.hypot(d.x, d.y, d.z)) * RAD;
    const angleR = Math.acos(r.z) * RAD;
    expect(angleR).toBeCloseTo(angleD, 10);
  });

  it('45° incidence reflects to 45°', () => {
    const d = normalize(vec3(1, 0, -1));
    const r = reflect(d, vec3(0, 0, 1));
    expect(Math.acos(r.z / Math.hypot(r.x, r.y, r.z)) * RAD).toBeCloseTo(45, 10);
  });
});

describe('PHY-11 multi-bounce propagation', () => {
  it('keeps |dz| constant and every full bounce on the analytical t/|dz| path', () => {
    // In-plane entry with a vertical component → zig-zag between top and bottom.
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 30, power: 1 });
    const path = traceSingleRay(project, ray);
    const chain = path.segments.filter(
      (s) =>
        s.branch === 0 &&
        s.medium === 'lgp' &&
        (s.surfaceId === SURFACE_ID.LGP_TOP || s.surfaceId === SURFACE_ID.LGP_BOTTOM),
    );
    expect(chain.length).toBeGreaterThanOrEqual(3);
    const thickness = project.geometry.lgp.thickness;
    // Snell: 30° in air → 19.6° inside, so |dz| = sin(19.6°) is conserved.
    const dzUnit = Math.abs(chain[1].end.z - chain[1].start.z) / chain[1].length;
    expect(dzUnit).toBeCloseTo(Math.sin(Math.asin(Math.sin(30 * DEG) / N_PMMA)), 6);
    for (const seg of chain.slice(1)) {
      expect(Math.abs(seg.end.z - seg.start.z) / seg.length).toBeCloseTo(dzUnit, 6);
      // The self-intersection epsilon (1e-7 mm) sets the achievable precision.
      expect(seg.length).toBeCloseTo(thickness / dzUnit, 5);
    }
    // Reflection angle equals incidence angle on every internal bounce.
    for (const seg of chain) {
      expect(seg.reflectionAngleDeg).toBeCloseTo(seg.incidentAngleDeg!, 9);
    }
  });

  it('chains segments end-to-start along the primary branch', () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 2, thetaDeg: 0, phiDeg: 25, power: 1 });
    const path = traceSingleRay(project, ray);
    const chain = path.segments.filter((s) => s.branch === 0);
    expect(chain.length).toBeGreaterThan(4);
    for (let i = 1; i < chain.length; i++) {
      const prev = chain[i - 1];
      const next = chain[i];
      const gap = Math.hypot(
        next.start.x - prev.end.x,
        next.start.y - prev.end.y,
        next.start.z - prev.end.z,
      );
      expect(gap).toBeLessThan(1e-4);
    }
    const sum = chain.reduce((acc, s) => acc + s.length, 0);
    expect(sum).toBeCloseTo(path.pathLength, 6);
  });

  it('bounce count stays bounded on the primary chain and the ray terminates', () => {
    const project = createDefaultProject();
    const ray = createSingleRay(project, { ledIndex: 0, thetaDeg: 0, phiDeg: 0.5, power: 1 });
    const path = traceSingleRay(project, ray);
    expect(path.termination).not.toBe('cancelled');
    expect(path.segments.filter((s) => s.branch === 0).length).toBeLessThan(80);
  });
});

describe('demo project sanity', () => {
  it('emits the requested number of rays from the LED array', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 1000, seed: 1 });
    expect(rays).toHaveLength(1000);
    expect(rays.filter((r) => r.sourceId === 0).length).toBe(200);
    const total = rays.reduce((a, r) => a + r.power, 0);
    expect(total).toBeCloseTo(5, 12);
  });

  it('traces 500 rays with a closed energy balance', () => {
    const project = createDefaultProject();
    const rays = createEmissionPlan(project, { rayCount: 500, seed: 7 });
    const { result } = traceRays(project, rays);
    expect(result.summary.rays).toBe(500);
    expect(Math.abs(result.energy.relativeError)).toBeLessThan(1e-9);
    expect(result.energy.topLeakage).toBeGreaterThan(0);
    expect(result.energy.accounted).toBeCloseTo(result.energy.initial, 9);
  });
});
