/**
 * GEISLI Engine v1.0 — headless benchmark / energy audit.
 * Run with:  npx vite-node scripts/benchmark.ts [rayCount]
 */
import { createEmissionPlan } from '../src/engine/emission';
import { createDefaultProject } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';

const rayCount = Number(process.argv[2] ?? 10000);
const project = createDefaultProject();
const rays = createEmissionPlan(project, { rayCount, seed: project.simulation.randomSeed });
// Same render budget policy as the app: the buffer keeps every N-th ray.
const bufferStride = Math.max(1, Math.ceil(rayCount / 10000));
const { result } = traceRays(project, rays, { bufferStride });
const e = result.energy;

console.log(`LUMINÉA / GEISLI Engine v1.0 — ${rayCount.toLocaleString()} rays`);
console.log(`elapsed        ${result.stats.elapsedMs.toFixed(1)} ms`);
console.log(`throughput     ${Math.round(result.stats.raysPerSecond).toLocaleString()} rays/s`);
console.log(`segments       ${result.summary.segments.toLocaleString()}`);
console.log(`render buffer  ${result.buffer.count.toLocaleString()} segments (stride ${bufferStride})`);
console.log(`initial        ${e.initial.toFixed(6)} W`);
console.log(`coupled        ${e.coupledPower.toFixed(6)} W  (${((e.coupledPower / e.initial) * 100).toFixed(2)} %)`);
console.log(`reflector      ${e.reflectorPower.toFixed(6)} W  (${((e.reflectorPower / e.initial) * 100).toFixed(2)} %)`);
console.log(`top leakage    ${e.topLeakage.toFixed(6)} W  (${((e.topLeakage / e.initial) * 100).toFixed(2)} %)`);
console.log(`bottom leakage ${e.bottomLeakage.toFixed(6)} W  (${((e.bottomLeakage / e.initial) * 100).toFixed(2)} %)`);
console.log(`side leakage   ${e.sideLeakage.toFixed(6)} W  (${((e.sideLeakage / e.initial) * 100).toFixed(2)} %)`);
console.log(`absorbed       ${e.absorbed.toFixed(6)} W  (${((e.absorbed / e.initial) * 100).toFixed(2)} %)`);
console.log(`terminated     ${e.terminated.toFixed(6)} W  (${((e.terminated / e.initial) * 100).toFixed(2)} %)`);
console.log(`residual       ${e.residual.toFixed(9)} W`);
console.log(`accounted      ${e.accounted.toFixed(9)} W`);
console.log(`balance error  ${e.balanceError.toExponential(3)}  (${(e.relativeError * 100).toExponential(3)} %)`);
console.log('classifications', result.summary.byClassification);
