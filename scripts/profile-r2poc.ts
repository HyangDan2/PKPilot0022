/**
 * WO-R2-POC-CORRECTION §5.2 — GEISLI profiling / performance report.
 *
 *   npx vite-node scripts/profile-r2poc.ts [rays...]
 *
 * Measures, for the same Guard geometry and the same machine:
 *   - the deterministic solver (branch tracing) as the reference,
 *   - the Fast Monte Carlo solver (probabilistic Fresnel + Russian Roulette),
 *   - the intersection cost in isolation (plane index vs one-Node-object-per-hit),
 *   - solver counters (bounces, branch splits, guard hits, segments, RR),
 *   - retained memory of the measurement cache and the render buffer,
 *   - the KPI difference between the two solvers (accuracy gate).
 */
import { createEmissionPlan } from '../src/engine/emission';
import { computeKpi } from '../src/engine/analysis';
import { createDefaultProject } from '../src/engine/project';
import { applyBluPreset } from '../src/engine/presets';
import { buildScene, intersectScene } from '../src/engine/geometry';
import { traceRays } from '../src/engine/tracer';
import type { SolverKind } from '../src/engine/tracer';
import type { ProjectFile } from '../src/engine/project';

const args = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n > 0);
const counts = args.length ? args : [500, 2000, 10000, 100000];
const referenceCounts = [500, 2000];

const project = createDefaultProject();
applyBluPreset(project, 'entrance-shielded-blu');

function run(
  target: ProjectFile,
  rays: number,
  solver: SolverKind,
  branchFloorShare?: number,
  bufferStride = Math.max(1, Math.ceil(rays / 10000)),
) {
  const plan = createEmissionPlan(target, { rayCount: rays, seed: target.simulation.randomSeed });
  const t0 = performance.now();
  const { result } = traceRays(target, plan, {
    solver,
    branchFloorShare,
    bufferStride,
  });
  const ms = performance.now() - t0;
  const kpi = computeKpi(result, target);
  const p = result.profile!;
  return {
    rays,
    solver,
    ms: +ms.toFixed(1),
    msPer1000: +((ms / rays) * 1000).toFixed(3),
    segments: result.summary.segments,
    segPerRay: +(result.summary.segments / rays).toFixed(1),
    bounces: p.bounces,
    maxBounces: p.maxBouncesSeen,
    branchSplits: p.branchSplits,
    guardHits: p.guardHits,
    rrKilled: p.rrKilled,
    rrSurvived: p.rrSurvived,
    coupling: +kpi.couplingEfficiency.toFixed(6),
    guided: +kpi.guidedPower.toFixed(8),
    leak: +(result.energy.topLeakage + result.energy.bottomLeakage + result.energy.sideLeakage).toFixed(6),
    absorbed: +result.energy.absorbed.toFixed(6),
    guardAbsorbed: +(result.energy.guard?.absorbed ?? 0).toFixed(6),
    relErr: result.energy.relativeError.toExponential(2),
    cacheMB: +((result.measurement.positions.byteLength + result.measurement.power.byteLength) / 1048576).toFixed(2),
    bufferMB: +((result.buffer.positions.byteLength + result.buffer.power.byteLength) / 1048576).toFixed(2),
  };
}

console.log('## Solver comparison — Entrance Shielded BLU (Guards ON)');
for (const rays of counts) {
  const solvers: SolverKind[] = referenceCounts.includes(rays) ? ['deterministic', 'fast'] : ['fast'];
  for (const solver of solvers) {
    console.log(JSON.stringify(run(project, rays, solver)));
  }
}

// ---- intersection micro-benchmark (one scene, repeated rays) ---------------
const scene = buildScene(project);
const plan = createEmissionPlan(project, { rayCount: 2000, seed: 7 });
let sink = 0;
const t0 = performance.now();
const N = 300000;
for (let i = 0; i < N; i += 1) {
  const r = plan[i % plan.length];
  const h = intersectScene(scene, r.origin.x, r.origin.y, r.origin.z, r.direction.x, r.direction.y, r.direction.z);
  if (h) sink += h.t;
}
const intersectNs = ((performance.now() - t0) * 1e6) / N;
console.log(
  JSON.stringify({ intersection: 'SceneIndex nearest (LGP slab fast path)', calls: N, nsPerCall: +intersectNs.toFixed(1), sink: +sink.toFixed(3) }),
);

// ---- accuracy: fast vs deterministic on the same ray count -----------------
console.log('## Accuracy — Fast Monte Carlo vs Deterministic (§5.9)');
const ref = run(project, 100000, 'deterministic', 0.0002, 400);
const fast = run(project, 100000, 'fast');
const rel = (a: number, b: number): number => (Math.abs(a) < 1e-12 ? 0 : ((b - a) / a) * 100);
console.log(
  JSON.stringify({
    rays: 100000,
    couplingRelDiffPct: +rel(ref.coupling, fast.coupling).toFixed(3),
    guidedRelDiffPct: +rel(ref.guided, fast.guided).toFixed(3),
    leakRelDiffPct: +rel(ref.leak, fast.leak).toFixed(3),
    absorbedRelDiffPct: +rel(ref.absorbed, fast.absorbed).toFixed(3),
    guardAbsorbedRelDiffPct: +rel(ref.guardAbsorbed, fast.guardAbsorbed).toFixed(3),
  }),
);
