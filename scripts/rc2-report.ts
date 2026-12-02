/**
 * RC2 evidence report — prints the numbers quoted in docs/PHYSICS-VERIFICATION.md.
 *   npx vite-node scripts/rc2-report.ts
 */
import { computeKpi, roiUniformity } from '../src/engine/analysis';
import { createEmissionPlan, createSingleRay } from '../src/engine/emission';
import { fresnelReflectance, criticalAngle } from '../src/engine/optics';
import { createDefaultProject } from '../src/engine/project';
import { traceRays, traceSingleRay } from '../src/engine/tracer';
import { createDetectionResult, mergeDetection } from '../src/engine/detector';
import { DEG } from '../src/engine/vec3';

const line = (label: string, value: unknown) => console.log(`${label.padEnd(34)} ${value}`);

console.log('== REF-01 Normal incidence / Fresnel (Air 1.0 → PMMA 1.49, 1.0 W) ==');
{
  const p = createDefaultProject();
  const r = traceRays(p, [createSingleRay(p, { ledIndex: 2, thetaDeg: 0, phiDeg: 0, power: 1 })]).result;
  const a = fresnelReflectance(1, 1, 1.49);
  line('analytic R / T', `${a.reflectance.toFixed(9)} / ${a.transmittance.toFixed(9)}`);
  line('simulated incident', r.energy.entrance.incident.toFixed(9));
  line('simulated reflected', r.energy.entrance.reflected.toFixed(9));
  line('simulated transmitted', r.energy.entrance.transmitted.toFixed(9));
}

console.log('\n== REF-02 Oblique incidence / Snell ==');
{
  const p = createDefaultProject();
  const path = traceSingleRay(p, createSingleRay(p, { ledIndex: 2, thetaDeg: 45, phiDeg: 0, power: 1 }));
  const seg = path.segments.find((s) => s.interaction === 'refraction-in')!;
  const expected = Math.asin(Math.sin(seg.incidentAngleDeg! * DEG) / 1.49) / DEG;
  line('incident angle', `${seg.incidentAngleDeg!.toFixed(6)}°`);
  line('refraction (sim / analytic)', `${seg.refractionAngleDeg!.toFixed(6)}° / ${expected.toFixed(6)}°`);
  line('Fresnel R', seg.fresnelReflectance!.toFixed(9));
}

console.log('\n== REF-03 TIR (φ = 40°, critical 42.16°) ==');
{
  const p = createDefaultProject();
  const path = traceSingleRay(p, createSingleRay(p, { ledIndex: 2, thetaDeg: 0, phiDeg: 40, power: 1 }));
  const tir = path.segments.filter((s) => s.interaction === 'tir');
  line('critical angle', `${(criticalAngle(1.49, 1)! / DEG).toFixed(6)}°`);
  line('TIR segments', tir.length);
  line('min TIR incidence', `${Math.min(...tir.map((s) => s.incidentAngleDeg!)).toFixed(4)}°`);
  line('TIR reflectance', tir.every((s) => s.reflectedPower === s.incidentPower));
}

console.log('\n== REF-04 Reflector-assisted coupling (2500 rays) ==');
{
  const run = (enabled: boolean, spec = 1) => {
    const p = createDefaultProject();
    p.reflectors[0].enabled = enabled;
    p.reflectors[0].specularRatio = spec;
    p.reflectors[0].extension = enabled ? 2 : 0;
    const r = traceRays(p, createEmissionPlan(p, { rayCount: 2500, seed: p.simulation.randomSeed })).result;
    return computeKpi(r, p);
  };
  const off = run(false);
  const on = run(true);
  line('η without reflector', `${(off.couplingEfficiency * 100).toFixed(3)} %`);
  line('η with reflector', `${(on.couplingEfficiency * 100).toFixed(3)} %`);
  line('reflector-assisted power', `${on.reflectorCoupledPower.toFixed(4)} W`);
}

console.log('\n== REF-05 Geometric LED mixing distance ==');
for (const rays of [10000, 100000]) {
  const p = createDefaultProject();
  const list = createEmissionPlan(p, { rayCount: rays, seed: p.simulation.randomSeed });
  const chunk = Math.max(200, Math.min(1500, Math.ceil(list.length / 20)));
  const parts = [];
  for (let s = 0; s < list.length; s += chunk) {
    parts.push(traceRays(p, list.slice(s, s + chunk), { seed: p.simulation.randomSeed, rayIndexOffset: s, bufferStride: 1 }).result);
  }
  const det = createDetectionResult(p);
  for (const r of parts) mergeDetection(det, r.detection);
  const alt = createDetectionResult(p);
  parts.forEach((r, i) => { if (i % 2 === 0) mergeDetection(alt, r.detection); });
  const full = roiUniformity(det, p)!.stats.uniformity;
  const half = roiUniformity(alt, p)!.stats.uniformity;
  const merged = { ...parts[0], detection: det } as typeof parts[0];
  det.convergence = { halfUniformity: half, fullUniformity: full, delta: half! - full! };
  for (const th of [0.5, 0.75]) {
    p.analysis.uniformityThreshold = th;
    const k = computeKpi(merged, p);
    line(`${rays} rays · U≥${th}`, `${k.mixing.status} · ${k.mixing.distanceMm ?? '—'} mm · conf ${k.uniformity?.confidence.level}`);
  }
  line(`${rays} rays · convergence`, `${half!.toFixed(4)} → ${full!.toFixed(4)} (Δ ${(half! - full!).toFixed(4)})`);
  line(`${rays} rays · edge / ROI U`, `${(computeKpi(merged, p).shadingEdgeUniformity!.uniformity! * 100).toFixed(2)} % / ${(full! * 100).toFixed(2)} %`);
}

console.log('\n== Default demo (10k / 100k) ==');
for (const rays of [10000, 100000]) {
  const p = createDefaultProject();
  p.simulation.rayCount = rays;
  const t0 = performance.now();
  const r = traceRays(p, createEmissionPlan(p, { rayCount: rays, seed: p.simulation.randomSeed }), { bufferStride: Math.ceil(rays / 10000) }).result;
  const k = computeKpi(r, p);
  line(`${rays} rays · elapsed`, `${(performance.now() - t0).toFixed(0)} ms`);
  line(`${rays} rays · initial / coupled`, `${r.energy.initial.toFixed(4)} W / ${r.energy.coupledPower.toFixed(4)} W`);
  line(`${rays} rays · η`, `${(k.couplingEfficiency * 100).toFixed(3)} %`);
  line(`${rays} rays · entrance R/T`, `${r.energy.entrance.reflected.toFixed(4)} / ${r.energy.entrance.transmitted.toFixed(4)} W`);
  line(`${rays} rays · guided @ detector`, `${k.guidedPower.toFixed(4)} W`);
  line(`${rays} rays · U edge / ROI`, `${(k.shadingEdgeUniformity!.uniformity! * 100).toFixed(2)} % / ${(k.uniformity!.uniformity! * 100).toFixed(2)} %`);
  line(`${rays} rays · zero-hit bins`, `${(k.uniformity!.confidence.zeroHitRatio * 100).toFixed(1)} % · ESS ${k.uniformity!.confidence.effectiveSampleSize.toFixed(1)}`);
  line(`${rays} rays · mixing`, `${k.mixing.status} · ${k.mixing.distanceMm ?? '—'} mm`);
  line(`${rays} rays · balance rel`, r.energy.relativeError.toExponential(3));
}
