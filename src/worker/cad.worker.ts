/// <reference lib="webworker" />
/**
 * GEISLI Engine v2.0 — CAD kernel worker (CP0 PoC + CP1 Part B-Rep).
 *
 * The kernel is a ~23 MB WebAssembly module; it must never ride the main thread
 * or the first app paint. The worker owns load + B-Rep + STEP work:
 *
 *   'cp0'        — run the CP0 STEP read/write proof of concept
 *   'part-sync'  — build/reuse the native Part B-Rep (only changed revisions)
 *   'part-mesh'  — tessellate one cached Part for the viewport
 *
 * `?url` keeps the WASM a real static asset next to the worker chunk, so the same
 * bundle works from the GitHub Pages subpath without a CDN or a server.
 */
import initOpenCascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { PartBrepCache } from '../engine/cad/partBrep';
import type { PartBrepInfo, PartMeshData } from '../engine/cad/partBrep';
import { runCp0 } from '../engine/cad/cp0';
import type { Cp0Report } from '../engine/cad/cp0';
import type { OcctApi } from '../engine/cad/occt';
import type { ProjectFile } from '../engine/project';

export type CadWorkerRequest =
  | { type: 'cp0' }
  | { type: 'part-sync'; project: ProjectFile }
  | { type: 'part-mesh'; partId: string };

export type CadWorkerResponse =
  | { type: 'stage'; stage: 'kernel-load' | 'cp0-run' | 'part-sync' | 'part-mesh' }
  | { type: 'result'; report: Cp0Report }
  | {
      type: 'parts';
      info: PartBrepInfo[];
      built: string[];
      reused: string[];
      removed: string[];
      builds: number;
      stepWrites: number;
      kernelLoadMs: number;
      syncMs: number;
    }
  | { type: 'mesh'; mesh: PartMeshData }
  | { type: 'error'; message: string };

type CadWorkerResponseWithId = CadWorkerResponse & { id?: number };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: CadWorkerResponse) => ctx.postMessage(message);

const postWithId = (message: CadWorkerResponse, id?: number) =>
  ctx.postMessage({ ...message, id } as CadWorkerResponseWithId);

let kernelPromise: Promise<OcctApi> | null = null;
let kernelLoadMs = 0;
const brepCache = new PartBrepCache();

function loadKernel(): Promise<OcctApi> {
  if (!kernelPromise) {
    const start = Date.now();
    kernelPromise = initOpenCascade({
      locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : path),
    }).then((api) => {
      kernelLoadMs = Date.now() - start;
      return api as OcctApi;
    });
  }
  return kernelPromise;
}

ctx.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  const request = event.data;
  const id = (request as { id?: number }).id;
  try {
    if (request?.type === 'cp0') {
      post({ type: 'stage', stage: 'kernel-load' });
      const oc = await loadKernel();
      post({ type: 'stage', stage: 'cp0-run' });
      post({ type: 'result', report: { ...runCp0(oc), kernelLoadMs } });
      return;
    }
    if (request?.type === 'part-sync') {
      postWithId({ type: 'stage', stage: request.type }, id);
      const oc = await loadKernel();
      const start = Date.now();
      const synced = brepCache.sync(oc, request.project.parts);
      postWithId({
        type: 'parts',
        info: brepCache.info(),
        built: synced.built,
        reused: synced.reused,
        removed: synced.removed,
        builds: brepCache.builds,
        stepWrites: brepCache.stepWrites,
        kernelLoadMs,
        syncMs: Date.now() - start,
      }, id);
      return;
    }
    if (request?.type === 'part-mesh') {
      postWithId({ type: 'stage', stage: 'part-mesh' }, id);
      const oc = await loadKernel();
      const mesh = brepCache.mesh(oc, request.partId);
      if (!mesh) throw new Error(`Part ${request.partId} is not in the B-Rep cache.`);
      postWithId({ type: 'mesh', mesh }, id);
      return;
    }
    throw new Error(`Unknown CAD worker request: ${(request as { type: string }).type}`);
  } catch (error) {
    postWithId({ type: 'error', message: error instanceof Error ? error.message : String(error) }, id);
  }
};

export {};
