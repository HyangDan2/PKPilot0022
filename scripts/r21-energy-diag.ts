/**
 * CP5 diagnostic — where does the Fast MC energy balance residual come from?
 *
 * Prints the raw ledger difference and the estimator-corrected conservation
 * error side by side, plus the Russian Roulette counters that explain it.
 */
import { createEmissionPlan } from '../src/engine/emission';
import { createExtractionConfig } from '../src/engine/extraction';
import { applyBluPreset, createDemoProject, ensureOutputDetector } from '../src/engine/presets';
import type { ProjectFile } from '../src/engine/project';
import { traceRays } from '../src/engine/tracer';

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
  project.extraction = createExtractionConfig({ enabled: false, mode: 'none', patternType: 'none' });
  return project;
};

const cases: Array<[string, boolean, number, boolean]> = [
  ['REF-B serration ON (RR on)', true, 2000, true],
  ['REF-A serration OFF (RR on)', false, 2000, true],
  ['REF-B serration ON (RR off)', true, 2000, false],
  ['REF-A serration OFF (RR off)', false, 2000, false],
];

for (const [name, serration, rays, rr] of cases) {
  const project = baseDemo();
  project.serration.enabled = serration;
  const seed = 20261202;
  const result = traceRays(
    project,
    createEmissionPlan(project, { rayCount: rays, seed }),
    {
      seed,
      solver: 'fast',
      bufferStride: 4,
      ...(rr ? {} : { rrStartBounce: 1e9 }),
    },
  ).result;
  const e = result.energy;
  console.log(`\n=== ${name} ===`);
  console.log(`initial            ${e.initial.toFixed(12)} W`);
  console.log(`accounted          ${e.accounted.toFixed(12)} W`);
  console.log(`raw balance        ${e.balanceError.toExponential(3)} W  (rel ${e.relativeError.toExponential(3)})`);
  console.log(
    `RR gained/killed   ${(e.estimator?.gainedPower ?? 0).toExponential(3)} / ${(e.estimator?.killedPower ?? 0).toExponential(3)} W`,
    `(survived ${e.estimator?.rrSurvived ?? 0}, killed ${e.estimator?.rrKilled ?? 0})`,
  );
  console.log(
    `conservation       ${e.conservationError.toExponential(3)} W  (rel ${e.conservationRelError.toExponential(3)})`,
  );
  console.log(`bounces/ray ${((result.profile?.bounces ?? 0) / result.summary.rays).toFixed(2)}  segments/ray ${(result.summary.segments / result.summary.rays).toFixed(2)}`);
}
