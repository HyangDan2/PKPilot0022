import { createEmissionPlan } from './src/engine/emission';
import { createDefaultProject } from './src/engine/project';
import { applyBluPreset } from './src/engine/presets';
import { traceRays } from './src/engine/tracer';
import { remeasureDetector } from './src/engine/remeasure';
const p = createDefaultProject(); applyBluPreset(p,'entrance-shielded-blu');
for (const n of [500, 2000, 10000, 100000]) {
  const plan = createEmissionPlan(p,{rayCount:n,seed:p.simulation.randomSeed});
  const {result} = traceRays(p, plan, {solver:'fast', bufferStride: Math.max(1, Math.ceil(n/10000))});
  const cache = result.measurement;
  let total = 0; const R = 30;
  for (let i=0;i<R;i++) { const t0=performance.now(); remeasureDetector(p, cache, 'det-primary', { position: 2 + i*0.1 }); total += performance.now()-t0; }
  const grid = remeasureDetector(p, cache, 'det-primary', { position: 5 });
  console.log(JSON.stringify({rays:n, cacheRays: cache.rays, totalRays: cache.totalRays, segments: cache.count, cacheKB: Math.round((cache.positions.byteLength+cache.power.byteLength)/1024), previewMs: +(total/R).toFixed(2), net:+((grid? Array.from(grid.forward).reduce((a,b)=>a+b,0):0).toFixed(4))}));
}
