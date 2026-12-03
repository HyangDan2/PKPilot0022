/**
 * CP0 evidence dump — `npx vite-node scripts/cad-cp0-report.ts`
 * Prints the full CP0 report as JSON (the same object the browser worker returns)
 * plus a short human summary. Used to record the WO-R2-POC-CAD numbers.
 */
import { loadOcct } from '../src/engine/cad/occt';
import { runCp0 } from '../src/engine/cad/cp0';

const WASM_PATH = new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url).pathname;

const t0 = Date.now();
const oc = await loadOcct({ wasmUrl: WASM_PATH });
const kernelLoadMs = Date.now() - t0;
const report = { ...runCp0(oc), kernelLoadMs };

console.log(JSON.stringify(report, null, 2));
console.log(
  `\nCP0 ${report.ok ? 'PASS' : 'FAIL'} · kernel ${kernelLoadMs} ms · STEP ${report.stepWrite.schema} ${report.stepWrite.bytes} B · ` +
    `solids ${report.built.solids}→${report.stepRead.stats.solids} · faces ${report.built.faces}→${report.stepRead.stats.faces} · ` +
    `bbox Δ ${report.roundTrip.bboxMaxDelta} mm · tris ${report.mesh.triangles}`,
);
