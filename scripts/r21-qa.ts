/**
 * R2.1 CP4 — QA-02 (Pattern Functional Verification) and QA-05 (Integrated
 * Design Experiment) runner.
 *
 *   npx vite-node scripts/r21-qa.ts            (full run, writes docs)
 *   npx vite-node scripts/r21-qa.ts --quick    (REF-A…G + Experiment B only)
 *
 * Every case keeps the same LED input power, ray count and seed so the KPIs are
 * comparable. All numbers are radiometric; nothing here is a luminance.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { computeKpi, computeOutputKpi } from '../src/engine/analysis';
import { createEmissionPlan } from '../src/engine/emission';
import { createExtractionConfig, type ExtractionPatternType } from '../src/engine/extraction';
import { applyBluPreset, createDemoProject, ensureOutputDetector } from '../src/engine/presets';
import type { ProjectFile } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';

const QUICK = process.argv.includes('--quick');

interface Row {
  case: string;
  serration: string;
  extraction: string;
  rays: number;
  workerMs: number;
  coupling: number | null;
  shadingEdgeU: number | null;
  mixingMm: number | null;
  mixingStatus: string;
  outputEff: number | null;
  outputU: number | null;
  outputUConfidence: string;
  roiEndU: number | null;
  outputColumnU: number | null;
  outputColumnConfidence: string;
  meanDensity: number | null;
  endFaceLeak: number;
  patternAbsorption: number;
  finalEscape: number;
  extractionEff: number | null;
  patternInteractions: number;
  balanceRel: number;
}

const baseDemo = (): ProjectFile => {
  const project = createDemoProject();
  applyBluPreset(project, 'entrance-shielded-blu');
  ensureOutputDetector(project);
  project.simulation.solverMode = 'fast';
  project.simulation.rayCount = 2000;
  project.geometry.lgp = { length: 30, width: 30, thickness: 1.5 };
  project.shading.length = 2;
  project.analysis.roiStartX = 2;
  project.analysis.roiEndX = 30;
  return project;
};

const setExtraction = (
  project: ProjectFile,
  type: ExtractionPatternType,
  opts: Partial<ReturnType<typeof createExtractionConfig>> = {},
): void => {
  project.extraction = createExtractionConfig({
    enabled: type !== 'none',
    mode: type === 'none' ? 'none' : 'effective',
    patternType: type,
    autoStart: true,
    startX: project.shading.length,
    endX: project.geometry.lgp.length,
    ...opts,
  });
};

function runCase(
  name: string,
  setup: (p: ProjectFile) => void,
  rays: number,
  seed = 20261202,
): Row {
  const project = baseDemo();
  project.simulation.rayCount = rays;
  project.simulation.randomSeed = seed;
  setup(project);
  const t0 = performance.now();
  const result = traceRays(
    project,
    createEmissionPlan(project, { rayCount: rays, seed }),
    { seed, solver: 'fast', bufferStride: Math.max(1, Math.ceil(rays / 500)) },
  ).result;
  const workerMs = performance.now() - t0;
  const kpi = computeKpi(result, project);
  const output = computeOutputKpi(result, project);
  return {
    case: name,
    serration: project.serration.enabled ? 'ON' : 'OFF',
    extraction: project.extraction.patternType,
    rays,
    workerMs,
    coupling: kpi.couplingEfficiency,
    shadingEdgeU: kpi.shadingEdgeUniformity?.uniformity ?? null,
    mixingMm: kpi.mixing.distanceMm,
    mixingStatus: kpi.mixing.status,
    outputEff: output.outputEfficiency,
    outputU: output.uniformity?.uniformity ?? null,
    outputUConfidence: output.uniformity?.confidence.level ?? 'n/a',
    roiEndU: kpi.uniformity?.uniformity ?? null,
    outputColumnU: output.columnUniformity?.uniformity ?? null,
    outputColumnConfidence: output.columnUniformity?.confidence.level ?? 'n/a',
    meanDensity: output.meanPowerDensity,
    endFaceLeak: output.endFaceLeakage,
    patternAbsorption: output.patternAbsorption,
    finalEscape: output.finalEscapedPower,
    extractionEff: output.extractionEfficiency,
    patternInteractions: output.patternInteractions,
    balanceRel: result.energy.relativeError,
  };
}

const pct = (v: number | null, d = 2): string => (v == null ? '—' : `${(v * 100).toFixed(d)} %`);
const num = (v: number | null, d = 4): string => (v == null ? '—' : v.toFixed(d));

const rows: Row[] = [];

// ---------------------------------------------------------------- QA-02 REF-A…G
const QA02_RAYS = 2000;
rows.push(runCase('REF-A', (p) => { p.serration.enabled = false; setExtraction(p, 'none'); }, QA02_RAYS));
rows.push(runCase('REF-B', (p) => { p.serration.enabled = true; setExtraction(p, 'none'); }, QA02_RAYS));
rows.push(runCase('REF-C', (p) => {
  p.serration.enabled = false;
  setExtraction(p, 'uniform', { uniformProbability: 0.1 });
}, QA02_RAYS));
rows.push(runCase('REF-D', (p) => {
  p.serration.enabled = false;
  setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
}, QA02_RAYS));
rows.push(runCase('REF-E', (p) => {
  p.serration.enabled = true;
  setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
}, QA02_RAYS));
rows.push(runCase('REF-F', (p) => {
  p.serration.enabled = true;
  setExtraction(p, 'nonlinear', { startProbability: 0.05, endProbability: 0.35, gamma: 2 });
}, QA02_RAYS));
rows.push(runCase('REF-G', (p) => {
  p.serration.enabled = true;
  // A synthetic 4 × 4 map: rear-weighted gradient with a stronger far edge.
  const cols = 4;
  const rowsN = 4;
  const values: number[] = [];
  for (let r = 0; r < rowsN; r++) {
    for (let c = 0; c < cols; c++) values.push(0.02 + 0.3 * (c / (cols - 1)));
  }
  setExtraction(p, 'custom', {
    map: {
      name: 'QA02-synthetic-4x4.csv',
      columns: cols,
      rows: rowsN,
      xMin: 0,
      xMax: 30,
      yMin: -15,
      yMax: 15,
      values,
      rawMax: 0.32,
      normalized: false,
      flipX: false,
      flipY: false,
      rotationDeg: 0,
    },
  });
}, QA02_RAYS));

const expA: Row[] = [];
const expB: Row[] = [];

// ------------------------------------------------- QA-05 Experiment A — mixing
if (!QUICK) {
  for (const serration of [false, true]) {
    for (const shading of [1, 2, 3]) {
      for (const pitch of [4, 6]) {
        expA.push(
          runCase(`A · serration ${serration ? 'ON' : 'OFF'} · shading ${shading} mm · pitch ${pitch} mm`, (p) => {
            p.serration.enabled = serration;
            p.shading.length = shading;
            p.analysis.roiStartX = shading;
            p.lightSources[0].pitch = pitch;
            setExtraction(p, 'none');
          }, 800),
        );
      }
    }
  }
}

// -------------------------------------- QA-05 Experiment B — extraction design
const bCases: Array<[string, ExtractionPatternType, Record<string, number>]> = [
  ['B · uniform 5 %', 'uniform', { uniformProbability: 0.05 }],
  ['B · uniform 10 %', 'uniform', { uniformProbability: 0.1 }],
  ['B · uniform 20 %', 'uniform', { uniformProbability: 0.2 }],
  ['B · linear 5→35 %', 'linear', { startProbability: 0.05, endProbability: 0.35 }],
  ['B · linear 2→20 %', 'linear', { startProbability: 0.02, endProbability: 0.2 }],
  ['B · nonlinear γ2 5→35 %', 'nonlinear', { startProbability: 0.05, endProbability: 0.35, gamma: 2 }],
  ['B · nonlinear γ0.5 5→35 %', 'nonlinear', { startProbability: 0.05, endProbability: 0.35, gamma: 0.5 }],
];
for (const [name, type, values] of bCases) {
  expB.push(
    runCase(name, (p) => {
      p.serration.enabled = false;
      setExtraction(p, type, values as never);
    }, 2000),
  );
}

// ------------------------------------- QA-05 Experiment C — integrated BLU
const expC: Row[] = [];
if (!QUICK) {
  const c10k = 10000;
  expC.push(runCase('C · Propagation Only · 10k', (p) => { p.serration.enabled = false; setExtraction(p, 'none'); }, c10k));
  expC.push(runCase('C · Uniform Extraction · 10k', (p) => {
    p.serration.enabled = false;
    setExtraction(p, 'uniform', { uniformProbability: 0.1 });
  }, c10k));
  expC.push(runCase('C · Gradient Extraction · 10k', (p) => {
    p.serration.enabled = false;
    setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
  }, c10k));
  expC.push(runCase('C · Serration + Gradient · 10k', (p) => {
    p.serration.enabled = true;
    setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
  }, c10k));
  // Ray-count / seed convergence of the representative case.
  expC.push(runCase('C · Serration + Gradient · 10k · seed 77', (p) => {
    p.serration.enabled = true;
    setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
  }, c10k, 77));
  expC.push(runCase('C · Serration + Gradient · 100k', (p) => {
    p.serration.enabled = true;
    setExtraction(p, 'linear', { startProbability: 0.05, endProbability: 0.35 });
  }, 100000));
}

// ------------------------------------------------------------------- report
const table = (title: string, list: Row[]): string => {
  const head =
    '| Case | Serration | Pattern | Rays | Worker ms | Coupling | Shading-edge U | ROI-end U | Mixing | Output η | Output U (2D) | Output U (Y column) | U confidence | Mean W/mm² | End-face leak (W) | Pattern abs (W) | Final escape (W) | Balance |';
  const sep =
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const body = list
    .map((r) =>
      `| ${r.case} | ${r.serration} | ${r.extraction} | ${r.rays.toLocaleString()} | ${r.workerMs.toFixed(0)} | ${pct(r.coupling)} | ${pct(r.shadingEdgeU, 1)} | ${pct(r.roiEndU, 1)} | ${
        r.mixingMm == null ? r.mixingStatus : `${r.mixingMm.toFixed(2)} mm`
      } | ${pct(r.outputEff)} | ${pct(r.outputU, 1)} | ${pct(r.outputColumnU, 1)} | ${r.outputColumnConfidence} | ${num(r.meanDensity, 5)} | ${num(r.endFaceLeak, 4)} | ${num(r.patternAbsorption, 4)} | ${num(r.finalEscape, 4)} | ${r.balanceRel.toExponential(1)} |`,
    )
    .join('\n');
  return `### ${title}\n\n${head}\n${sep}\n${body}\n`;
};

const md = [
  '# LUMINÉA R2.1 (CP1~CP4) — QA-02 / QA-05 실행 결과',
  '',
  `- 실행: scripts/r21-qa.ts · 엔진 GEISLI v2.1 · solver Fast Monte Carlo`,
  '- 공통 조건: LGP 30 × 30 × 1.5 mm, PMMA n 1.49, LED 5개 / pitch 5 mm / 2 × 1 mm, Shading 2 mm, Reflector 98 %, Entrance Shielded BLU, Output XY Detector (top air 0.1 mm)',
  '- 단위: W / W/mm² / % (radiometric, 휘도 아님)',
  '',
  table('QA-02 — Pattern Functional Verification (REF-A … REF-G)', rows),
  ...(expA.length ? [table('QA-05 Experiment A — Optical Mixing', expA)] : []),
  table('QA-05 Experiment B — Extraction Distribution', expB),
  ...(expC.length ? [table('QA-05 Experiment C — Integrated BLU', expC)] : []),
  '',
  '> PoC 설계 실험 결과이며 실제 제품 성능 검증이 아니다.',
  '',
].join('\n');

mkdirSync('docs', { recursive: true });
writeFileSync('docs/R21-QA-02-05.md', md);
writeFileSync('docs/r21-qa.json', JSON.stringify({ qa02: rows, experimentA: expA, experimentB: expB, experimentC: expC }, null, 2));
console.log(md);
