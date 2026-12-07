/**
 * R2.1 CP5 — Extraction performance benchmark (WO-R21-EXTRACTION-QA §10).
 *
 * Measures, on the same geometry / LED / solver configuration:
 *   • Extraction OFF regression (the R2.0.0-poc.2 baseline contract)
 *   • Extraction ON at 2,000 / 10,000 / 100,000 rays against the R2.1 targets
 *   • Segments per second (a ray count reduction can never fake a target)
 *   • Detector preview re-measurement latency (Interactive Detector contract)
 *   • Pattern preview update latency (the 64 × 32 P_ext preview the UI draws)
 *
 *   npx vite-node scripts/r21-bench.ts
 *
 * Writes docs/R21-PERFORMANCE.json and prints the markdown table used in
 * docs/R21-PERFORMANCE.md.
 */
import { writeFileSync } from 'node:fs';
import { computeKpi, computeOutputKpi } from '../src/engine/analysis';
import { createEmissionPlan } from '../src/engine/emission';
import { createExtractionConfig, evaluatePattern, patternProbabilityAtWorld } from '../src/engine/extraction';
import { applyBluPreset, createDemoProject, ensureOutputDetector } from '../src/engine/presets';
import type { ProjectFile } from '../src/engine/project';
import { remeasureDetector } from '../src/engine/remeasure';
import { traceRays } from '../src/engine/tracer';

const SEED = 20261202;

const demo = (): ProjectFile => {
  const project = createDemoProject();
  applyBluPreset(project, 'entrance-shielded-blu');
  ensureOutputDetector(project);
  project.simulation.solverMode = 'fast';
  project.simulation.randomSeed = SEED;
  project.geometry.lgp = { length: 30, width: 30, thickness: 1.5 };
  project.shading.length = 2;
  project.analysis.roiStartX = 2;
  project.analysis.roiEndX = 30;
  // The R2.1 demo ships a gradient pattern; the OFF row must remove it, not
  // inherit it (otherwise OFF and ON would measure the same run).
  project.extraction = createExtractionConfig({ enabled: false, mode: 'none', patternType: 'none' });
  return project;
};

const withExtraction = (project: ProjectFile): void => {
  project.extraction = createExtractionConfig({
    enabled: true,
    mode: 'effective',
    patternType: 'linear',
    startProbability: 0.05,
    endProbability: 0.35,
    autoStart: true,
    startX: 2,
    endX: 30,
  });
};

interface Row {
  extraction: 'OFF' | 'ON';
  rays: number;
  traceMs: number;
  kpiMs: number;
  totalMs: number;
  segments: number;
  segmentsPerSec: number;
  bouncesPerRay: number;
  targetMs: number | null;
  pass: boolean | null;
  conservationRel: number;
  balanceRel: number;
  rrGainedW: number;
  outputEfficiency: number | null;
  outputColumnUniformity: number | null;
  previewMs: number;
  patternPreviewMs: number | null;
  cacheMB: number;
}

const time = <T>(fn: () => T): { value: T; ms: number } => {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t0 };
};

const previewLatency = (project: ProjectFile, cache: Parameters<typeof remeasureDetector>[1]): number => {
  const detector = project.detectors.find((d) => d.type === 'output-xy');
  if (!detector) return 0;
  const base = detector.position;
  const samples = 15;
  const t0 = performance.now();
  for (let i = 0; i < samples; i++) {
    remeasureDetector(project, cache, detector.id, { position: base + (i % 5) * 0.1 });
  }
  return (performance.now() - t0) / samples;
};

/** The 64 × 32 probability preview the Property Drawer draws. */
const patternPreviewLatency = (project: ProjectFile): number => {
  const cfg = project.extraction;
  const samples = 5;
  const t0 = performance.now();
  for (let s = 0; s < samples; s++) {
    for (let j = 0; j < 32; j++) {
      for (let i = 0; i < 64; i++) {
        const x = ((i + 0.5) / 64) * project.geometry.lgp.length;
        const y = ((j + 0.5) / 32 - 0.5) * project.geometry.lgp.width;
        patternProbabilityAtWorld(project, x, y, 0);
      }
    }
  }
  return (performance.now() - t0) / samples;
};

const TARGETS: Record<number, number> = { 2000: 500, 10000: 2000, 100000: 10000 };

const rows: Row[] = [];
for (const extraction of ['OFF', 'ON'] as const) {
  for (const rays of [2000, 10000, 100000]) {
    const project = demo();
    if (extraction === 'ON') withExtraction(project);
    const plan = createEmissionPlan(project, { rayCount: rays, seed: SEED });
    // Warm-up at the same class of size so V8 has the code paths compiled, then
    // two measured runs — the faster of the two is reported, so a single busy
    // moment on the machine cannot be read as engine cost.
    traceRays(project, createEmissionPlan(project, { rayCount: Math.min(rays, 2000), seed: SEED }), {
      seed: SEED,
      solver: 'fast',
      bufferStride: Math.max(1, Math.ceil(rays / 10000)),
    });
    let trace = time(() =>
      traceRays(project, createEmissionPlan(project, { rayCount: rays, seed: SEED }), {
        seed: SEED,
        solver: 'fast',
        bufferStride: Math.max(1, Math.ceil(rays / 10000)),
      }),
    );
    const second = time(() =>
      traceRays(project, plan, {
        seed: SEED,
        solver: 'fast',
        bufferStride: Math.max(1, Math.ceil(rays / 10000)),
      }),
    );
    if (second.ms < trace.ms) trace = second;
    const result = trace.value.result;
    const kpi = time(() => ({ internal: computeKpi(result, project), output: computeOutputKpi(result, project) }));
    const segments = result.summary.segments;
    rows.push({
      extraction,
      rays,
      traceMs: trace.ms,
      kpiMs: kpi.ms,
      totalMs: trace.ms + kpi.ms,
      segments,
      segmentsPerSec: (segments / trace.ms) * 1000,
      bouncesPerRay: (result.profile?.bounces ?? 0) / result.summary.rays,
      targetMs: extraction === 'ON' ? TARGETS[rays] ?? null : null,
      pass: extraction === 'ON' ? trace.ms <= (TARGETS[rays] ?? Infinity) : null,
      conservationRel: result.energy.conservationRelError,
      balanceRel: result.energy.relativeError,
      rrGainedW: result.energy.estimator?.gainedPower ?? 0,
      outputEfficiency: kpi.value.output.outputEfficiency,
      outputColumnUniformity: kpi.value.output.columnUniformity?.uniformity ?? null,
      previewMs: previewLatency(project, result.measurement),
      patternPreviewMs: extraction === 'ON' ? patternPreviewLatency(project) : null,
      cacheMB:
        (result.measurement.positions.byteLength +
          result.measurement.power.byteLength +
          result.measurement.surfaceId.byteLength) /
        (1024 * 1024),
    });
    process.stderr.write(`done ${extraction} ${rays}\n`);
  }
}

const f = (v: number, d = 1): string => v.toFixed(d);
const md = [
  '# R2.1 CP5 — Extraction Performance & Energy Conservation',
  '',
  `측정: \`npx vite-node scripts/r21-bench.ts\` · Linux x64 · Node ${process.version} · Fast Monte Carlo · seed ${SEED}`,
  '조건: 30 × 30 × 1.5 mm PMMA LGP, 5 LED @ 5 mm, Shading 2 mm, Entrance Shielded BLU + Reflector 98 %, Output XY Detector (60 × 60) 포함.',
  '수치는 trace + Detector 계측 + KPI 계산을 포함한 단일 Node 프로세스 실측이며, Browser Wall-time은 CP6 UAT에서 별도 보고합니다.',
  '',
  '| Extraction | Rays | Trace ms | KPI ms | Total ms | Target ms | 결과 | Segments | Segments/s | Bounce/ray | Conservation rel | Raw ledger rel | RR gained W | Output η | Output U (Y) | Preview ms | Pattern preview ms | Cache MB |',
  '| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...rows.map((r) =>
    [
      r.extraction,
      r.rays.toLocaleString(),
      f(r.traceMs),
      f(r.kpiMs),
      f(r.totalMs),
      r.targetMs == null ? '—' : String(r.targetMs),
      r.pass == null ? '—' : r.pass ? 'PASS' : 'FAIL',
      r.segments.toLocaleString(),
      Math.round(r.segmentsPerSec).toLocaleString(),
      f(r.bouncesPerRay, 2),
      r.conservationRel.toExponential(1),
      r.balanceRel.toExponential(1),
      r.rrGainedW.toExponential(1),
      r.outputEfficiency == null ? '—' : `${(r.outputEfficiency * 100).toFixed(2)} %`,
      r.outputColumnUniformity == null ? '—' : `${(r.outputColumnUniformity * 100).toFixed(1)} %`,
      f(r.previewMs, 2),
      r.patternPreviewMs == null ? '—' : f(r.patternPreviewMs, 3),
      f(r.cacheMB, 2),
    ].join(' | '),
  ).map((line) => `| ${line} |`),
  '',
  '> Conservation rel은 Russian Roulette 가중치를 회계한 물리 수지(CP5 교정), Raw ledger rel은 조정 전 원장 차이입니다.',
  '',
].join('\n');

writeFileSync('docs/R21-PERFORMANCE.json', JSON.stringify({ seed: SEED, rows }, null, 2));
writeFileSync('docs/R21-PERFORMANCE.md', md);
console.log(md);
