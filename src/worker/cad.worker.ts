/// <reference lib="webworker" />
/**
 * GEISLI Engine v2.0 — CP0 CAD kernel worker.
 *
 * The kernel is a ~23 MB WebAssembly module; it must never ride the main thread
 * or the first app paint. The worker owns load + STEP work and answers with one
 * serialisable report. `?url` keeps the WASM a real static asset next to the
 * worker chunk, so the same bundle works from the GitHub Pages subpath without
 * a CDN or a server.
 */
import initOpenCascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { runCp0 } from '../engine/cad/cp0';
import type { Cp0Report } from '../engine/cad/cp0';

export type CadWorkerRequest = { type: 'cp0' };
export type CadWorkerResponse =
  | { type: 'stage'; stage: 'kernel-load' | 'cp0-run' }
  | { type: 'result'; report: Cp0Report }
  | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: CadWorkerResponse) => ctx.postMessage(message);

let kernelPromise: Promise<unknown> | null = null;

function loadKernel() {
  if (!kernelPromise) {
    kernelPromise = initOpenCascade({
      locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : path),
    });
  }
  return kernelPromise;
}

ctx.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  if (event.data?.type !== 'cp0') return;
  try {
    post({ type: 'stage', stage: 'kernel-load' });
    const loadStart = Date.now();
    const oc = (await loadKernel()) as Parameters<typeof runCp0>[0];
    const kernelLoadMs = Date.now() - loadStart;
    post({ type: 'stage', stage: 'cp0-run' });
    post({ type: 'result', report: { ...runCp0(oc), kernelLoadMs } });
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
