/**
 * WO-R2-POC-CAD / CP2–CP3 — measurement report (not part of the product UI).
 *
 * Prints the numbers quoted in docs/CAD-CP1-CP3.md:
 *   Guard ON/OFF, Guard absorption, Impact Clipping, Serration ON/OFF, and the
 *   cache-based detector re-measurement timing.
 *
 * Run: npx vite-node scripts/r2-cp2-cp3-report.ts
 */
import { computeKpi } from '../src/engine/analysis';
import { createEmissionPlan } from '../src/engine/emission';
import { guardParts, partById } from '../src/engine/parts';
import { createDefaultProject } from '../src/engine/project';
import type { ProjectFile } from '../src/engine/project';
import { remeasureDetector, gridFlux } from '../src/engine/remeasure';
import { effectiveSerration, horizontalAnglePercentiles } from '../src/engine/serration';
import { traceRays } from '../src/engine/tracer';
import { SURFACE_ID } from '../src/engine/constants';

const RAYS = 2000;

const trace = (project: ProjectFile, rays = RAYS) =>
  traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: project.simulation.randomSeed })).result;

const setGuards = (project: ProjectFile, enabled: boolean): void => {
  for (const guard of guardParts(project)) guard.enabled = enabled;
};

const pct = (v: number): string => `${(v * 100).toFixed(3)} %`;
const w = (v: number): string => `${v.toFixed(5)} W`;

const main = (): void => {
  // ---- CP2: Optical Guard ON/OFF -----------------------------------------
  const off = createDefaultProject();
  setGuards(off, false);
  const offResult = trace(off);
  const offKpi = computeKpi(offResult, off);

  const on = createDefaultProject();
  setGuards(on, true);
  const onResult = trace(on);
  const onKpi = computeKpi(onResult, on);

  const dark = createDefaultProject();
  setGuards(dark, true);
  for (const guard of guardParts(dark)) {
    guard.opticalProperties.reflectance = 0;
    guard.opticalProperties.diffuseRatio = 0;
  }
  const darkResult = trace(dark);

  console.log('=== CP2 Optical Guard (2,000 rays) ===');
  for (const [label, r, k] of [
    ['Guard OFF', offResult, offKpi],
    ['Guard ON (R 85 %, diffuse 90 %)', onResult, onKpi],
  ] as const) {
    console.log(
      `${label}: top ${w(r.energy.topLeakage)} · bottom ${w(r.energy.bottomLeakage)} · side ${w(r.energy.sideLeakage)} · ` +
        `guided ${w(k.guidedPower)} · absorbed ${w(r.energy.absorbed)} · balance ${(r.energy.relativeError * 100).toExponential(2)} %`,
    );
  }
  console.log(
    `Guard hits: incident ${w(onResult.energy.guard?.incident ?? 0)} · reflected ${w(onResult.energy.guard?.reflected ?? 0)} · absorbed ${w(onResult.energy.guard?.absorbed ?? 0)}`,
  );
  console.log(
    `Top leakage change: ${pct((onResult.energy.topLeakage - offResult.energy.topLeakage) / Math.max(1e-12, offResult.energy.topLeakage))} · ` +
      `side ${pct((onResult.energy.sideLeakage - offResult.energy.sideLeakage) / Math.max(1e-12, offResult.energy.sideLeakage))} · ` +
      `absorbed ${pct((onResult.energy.absorbed - offResult.energy.absorbed) / Math.max(1e-12, offResult.energy.absorbed))}`,
  );
  console.log(
    `Guard R=0: top ${w(darkResult.energy.topLeakage)} · guard absorbed ${w(darkResult.energy.guard?.absorbed ?? 0)} · reflected ${w(darkResult.energy.guard?.reflected ?? 0)} · balance ${(darkResult.energy.relativeError * 100).toExponential(2)} %`,
  );

  // ---- CP2: Impact clipping ------------------------------------------------
  let freeSpace = 0;
  const perRay = new Map<number, number>();
  for (let i = 0; i < offResult.buffer.count; i++) {
    if (offResult.buffer.surfaceId[i] === SURFACE_ID.FREE_SPACE) freeSpace += 1;
    perRay.set(offResult.buffer.rayIndex[i], (perRay.get(offResult.buffer.rayIndex[i]) ?? 0) + 1);
  }
  const bounds = traceRays(off, createEmissionPlan(off, { rayCount: 2000, seed: 7 }), {
    escapeRenderMode: 'bounds',
  }).result;
  let boundsFree = 0;
  for (let i = 0; i < bounds.buffer.count; i++) if (bounds.buffer.surfaceId[i] === SURFACE_ID.FREE_SPACE) boundsFree += 1;
  console.log('\n=== CP2 Impact Position Clipping ===');
  console.log(
    `Render segments: ${offResult.buffer.count} · FREE_SPACE ${freeSpace} (rays without any impact render one clipped leg) · 'bounds' mode FREE_SPACE ${boundsFree}`,
  );

  // ---- CP3: Effective Serration ---------------------------------------------
  const serration = createDefaultProject();
  serration.lightSources[0].distribution.horizontalHalfAngleDeg = 30;
  serration.lightSources[0].distribution.verticalHalfAngleDeg = 30;
  serration.lightSources[0].distribution.horizontalCutoffDeg = 89;
  serration.lightSources[0].distribution.verticalCutoffDeg = 89;
  serration.serration.enabled = true;
  const serrated = trace(serration);

  const base = createDefaultProject();
  base.lightSources[0].distribution.horizontalHalfAngleDeg = 30;
  base.lightSources[0].distribution.verticalHalfAngleDeg = 30;
  base.lightSources[0].distribution.horizontalCutoffDeg = 89;
  base.lightSources[0].distribution.verticalCutoffDeg = 89;
  const plain = trace(base);

  const horizontal = (result: typeof plain): { p25: number; p50: number; p75: number; p90: number } => {
    const angles: number[] = [];
    const m = result.measurement;
    // Horizontal angle of the first LGP-internal leg = angle after refraction.
    const seen = new Set<number>();
    for (let k = 0; k < m.count; k++) {
      if (m.medium[k] !== 1) continue;
      const ray = m.rayIndex[k];
      if (seen.has(ray)) continue;
      seen.add(ray);
      const o = k * 6;
      const dx = m.positions[o + 3] - m.positions[o];
      const dy = m.positions[o + 4] - m.positions[o + 1];
      angles.push(Math.atan2(dy, dx) * (180 / Math.PI));
    }
    return horizontalAnglePercentiles(angles);
  };
  const plainH = horizontal(plain);
  const serratedH = horizontal(serrated);
  console.log('\n=== CP3 Effective Serration ===');
  console.log(
    `state: ${JSON.stringify(effectiveSerration(serration))}`,
  );
  console.log(
    `Entrance horizontal |θ| percentiles: OFF p25 ${plainH.p25.toFixed(1)}° p50 ${plainH.p50.toFixed(1)}° p75 ${plainH.p75.toFixed(1)}° p90 ${plainH.p90.toFixed(1)}°`,
  );
  console.log(
    `                              ON  p25 ${serratedH.p25.toFixed(1)}° p50 ${serratedH.p50.toFixed(1)}° p75 ${serratedH.p75.toFixed(1)}° p90 ${serratedH.p90.toFixed(1)}°`,
  );
  console.log(
    `Power: initial ${w(serrated.energy.initial)} · entrance transmitted ${w(serrated.energy.entrance.transmitted)} (OFF ${w(plain.energy.entrance.transmitted)}) · balance ${(serrated.energy.relativeError * 100).toExponential(2)} %`,
  );
  // Mixing: the same design, 3,000 rays, two uniformity thresholds.
  for (const threshold of [0.5, 0.6]) {
    const offCase = createDefaultProject();
    offCase.serration.enabled = false;
    offCase.analysis.uniformityThreshold = threshold;
    const onCase = createDefaultProject();
    onCase.serration.enabled = true;
    onCase.analysis.uniformityThreshold = threshold;
    const offKpi = computeKpi(trace(offCase, 3000), offCase);
    const onKpi = computeKpi(trace(onCase, 3000), onCase);
    console.log(
      `Mixing distance (U ≥ ${threshold}): OFF ${offKpi.mixing.distanceMm?.toFixed(2) ?? 'not reached'} mm → ON ${onKpi.mixing.distanceMm?.toFixed(2) ?? 'not reached'} mm · ROI-end uniformity ${offKpi.uniformity?.uniformity?.toFixed(3) ?? '—'} → ${onKpi.uniformity?.uniformity?.toFixed(3) ?? '—'}`,
    );
  }
  const plainKpi = computeKpi(plain, base);
  const serratedKpi = computeKpi(serrated, serration);
  console.log(
    `YZ detector guided power: OFF ${w(plainKpi.guidedPower)} → ON ${w(serratedKpi.guidedPower)}`,
  );

  // ---- CP3: Cache-based detector re-measurement ------------------------------
  const project = createDefaultProject();
  const result = trace(project, 3000);
  const measured = remeasureDetector(project, result.measurement, 'det-primary');
  const live = result.detection.detectors.find((d) => d.id === 'det-primary')!;
  const t0 = Date.now();
  let last = null;
  for (let i = 0; i < 100; i++) {
    last = remeasureDetector(project, result.measurement, 'det-primary', { position: 2 + i * 0.25 });
  }
  const elapsed = Date.now() - t0;
  console.log('\n=== CP3 Interactive Detector (cache re-measurement) ===');
  console.log(
    `Primary at X=${project.shading.length}: live net ${w(gridFlux(live).net)} · cache net ${w(gridFlux(measured!).net)}`,
  );
  console.log(
    `100 drag positions re-measured from cache in ${elapsed} ms (${(elapsed / 100).toFixed(2)} ms/position, no ray tracing) · last X=26.75 net ${w(gridFlux(last!).net)}`,
  );
  void partById;
};

main();
