/**
 * GEISLI Engine v1.0 — headless benchmark / energy audit.
 *
 *   npx vite-node scripts/benchmark.ts            # 10k / 100k / 1M
 *   npx vite-node scripts/benchmark.ts 250000     # specific ray count
 *
 * Detector instrumentation is included, exactly as in the browser worker.
 */
import { createEmissionPlan } from '../src/engine/emission';
import { createDefaultProject } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';
import { computeKpi } from '../src/engine/analysis';

const args = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n > 0);
const counts = args.length ? args : [10000, 100000, 1000000];
const rows: Array<Record<string, number | string>> = [];

for (const rayCount of counts) {
  const project = createDefaultProject();
  const t0 = performance.now();
  const rays = createEmissionPlan(project, { rayCount, seed: project.simulation.randomSeed });
  const emissionMs = performance.now() - t0;
  // Same render budget policy as the app: the buffer keeps every N-th ray.
  const bufferStride = Math.max(1, Math.ceil(rayCount / 10000));
  const { result } = traceRays(project, rays, { bufferStride });
  const kpi = computeKpi(result, project);
  const e = result.energy;
  const mem = process.memoryUsage();
  const row = {
    rays: rayCount,
    elapsed_ms: Number(result.stats.elapsedMs.toFixed(1)),
    emission_ms: Number(emissionMs.toFixed(1)),
    throughput_rays_s: Math.round(result.stats.raysPerSecond),
    segments: result.summary.segments,
    render_segments: result.buffer.count,
    buffer_stride: bufferStride,
    coupling_efficiency: Number((kpi.couplingEfficiency * 100).toFixed(3)),
    guided_power_W: Number(kpi.guidedPower.toFixed(6)),
    uniformity: Number((kpi.uniformity?.uniformity ?? 0).toFixed(4)),
    mixing_distance_mm: kpi.mixing.distanceMm == null ? 'n/a' : Number(kpi.mixing.distanceMm.toFixed(2)),
    energy_balance_rel: Number(e.relativeError.toExponential(3)),
    heap_used_mb: Math.round(mem.heapUsed / 1048576),
    rss_mb: Math.round(mem.rss / 1048576),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}

console.log('\n| Preset | Rays | Elapsed | Throughput | Segments | Render buffer | Heap |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
const presetName = (rays: number): string =>
  rays <= 1000 ? 'Interactive' : rays <= 10000 ? 'Preview' : rays <= 100000 ? 'Standard' : 'Precision';
for (const row of rows) {
  console.log(
    `| ${presetName(Number(row.rays))} | ${Number(row.rays).toLocaleString()} | ${row.elapsed_ms} ms | ${Number(
      row.throughput_rays_s,
    ).toLocaleString()} rays/s | ${Number(row.segments).toLocaleString()} | ${Number(
      row.render_segments,
    ).toLocaleString()} | ${row.heap_used_mb} MB |`,
  );
}
