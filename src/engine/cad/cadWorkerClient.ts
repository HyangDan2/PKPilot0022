/**
 * GEISLI Engine v2.0 — main-thread handle for the CAD kernel worker.
 *
 * CP0 drives the PoC directly; CP1 keeps one long-lived session per CAD caller so
 * the 23 MB WASM loads once, when the CAD panel is first opened, and the Part
 * B-Rep cache survives between edits.
 */
import type { PartBrepInfo, PartMeshData } from './partBrep';
import type { StepExportResult, StepImportResult } from './stepExchange';
import type { ImportedMeshData } from './imported';
import type { Cp0Report } from './cp0';
import type { CadWorkerRequest, CadWorkerResponse } from '../../worker/cad.worker';
import type { ProjectFile } from '../project';

export interface CadWorkerRunOptions {
  onStage?: (stage: 'kernel-load' | 'cp0-run') => void;
  timeoutMs?: number;
}

export function runCp0InWorker(options: CadWorkerRunOptions = {}): Promise<Cp0Report> {
  const { onStage, timeoutMs = 120_000 } = options;
  return new Promise<Cp0Report>((resolve, reject) => {
    const worker = new Worker(new URL('../../worker/cad.worker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`CAD worker timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    const finish = (run: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      run();
    };
    worker.onmessage = (event: MessageEvent<CadWorkerResponse>) => {
      const message = event.data;
      if (message.type === 'stage') {
        onStage?.(message.stage as 'kernel-load' | 'cp0-run');
      } else if (message.type === 'result') {
        finish(() => resolve(message.report));
      } else if (message.type === 'error') {
        finish(() => reject(new Error(message.message)));
      }
    };
    worker.onerror = (event) => finish(() => reject(new Error(event.message || 'CAD worker crashed')));
    const request: CadWorkerRequest = { type: 'cp0' };
    worker.postMessage(request);
  });
}

export interface PartSyncResult {
  info: PartBrepInfo[];
  built: string[];
  reused: string[];
  removed: string[];
  builds: number;
  stepWrites: number;
  kernelLoadMs: number;
  syncMs: number;
}

/**
 * Long-lived CAD session. The kernel and the Part B-Rep cache stay inside the
 * worker, so a dimension edit rebuilds one Part instead of reloading 23 MB.
 */
export class CadPartSession {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private onStage: ((stage: string) => void) | null = null;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../../worker/cad.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<CadWorkerResponse & { id?: number }>) => {
      const message = event.data;
      if (message.type === 'stage') {
        this.onStage?.(message.stage);
        return;
      }
      const id = (event.data as { id?: number }).id;
      if (id == null) return;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      if (message.type === 'error') p.reject(new Error(message.message));
      else p.resolve(message);
    };
    worker.onerror = (event) => {
      for (const p of this.pending.values()) p.reject(new Error(event.message || 'CAD worker crashed'));
      this.pending.clear();
    };
    this.worker = worker;
    return worker;
  }

  setStageHandler(handler: ((stage: string) => void) | null): void {
    this.onStage = handler;
  }

  protected request<T>(request: CadWorkerRequest): Promise<T> {
    return this.post<T>(request);
  }

  private post<T>(request: CadWorkerRequest): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ ...request, id });
    });
  }

  async sync(project: ProjectFile): Promise<PartSyncResult> {
    const message = await this.post<CadWorkerResponse>({ type: 'part-sync', project });
    if (message.type !== 'parts') throw new Error('Unexpected CAD worker response for part-sync');
    return {
      info: message.info,
      built: message.built,
      reused: message.reused,
      removed: message.removed,
      builds: message.builds,
      stepWrites: message.stepWrites,
      kernelLoadMs: message.kernelLoadMs,
      syncMs: message.syncMs,
    } as PartSyncResult;
  }

  async mesh(
    partId: string,
    quality: { linearDeflectionMm: number; angularDeflectionRad: number } = {
      linearDeflectionMm: 0.05,
      angularDeflectionRad: 0.3,
    },
  ): Promise<PartMeshData> {
    const message = await this.post<CadWorkerResponse>({
      type: 'part-mesh',
      partId,
      linearDeflectionMm: quality.linearDeflectionMm,
      angularDeflectionRad: quality.angularDeflectionRad,
    });
    if (message.type !== 'mesh') throw new Error('Unexpected CAD worker response for part-mesh');
    return message.mesh;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

// ---------------------------------------------------------------------------
// CP4/CP6 — STEP exchange + imported geometry
// ---------------------------------------------------------------------------

export interface CadExchange {
  importStep(text: string, fileName: string): Promise<StepImportResult>;
  exportStep(project: ProjectFile, partIds: string[] | null, mode: 'selected' | 'assembly'): Promise<StepExportResult>;
  importedMesh(project: ProjectFile, partId: string): Promise<ImportedMeshData | null>;
  ensureSources(project: ProjectFile): Promise<{ hashes: string[]; warnings: string[] }>;
}

/** Exchange methods of the long-lived CAD session (same kernel, same cache). */
export class CadExchangeSession extends CadPartSession implements CadExchange {
  async importStep(text: string, fileName: string): Promise<StepImportResult> {
    const message = await this.request<{ type: 'step-imported'; result: StepImportResult }>({
      type: 'step-import',
      text,
      fileName,
    });
    return message.result;
  }

  async exportStep(
    project: ProjectFile,
    partIds: string[] | null,
    mode: 'selected' | 'assembly',
  ): Promise<StepExportResult> {
    const message = await this.request<{ type: 'step-exported'; result: StepExportResult }>({
      type: 'step-export',
      project,
      partIds: partIds ?? undefined,
      mode,
    });
    return message.result;
  }

  async importedMesh(project: ProjectFile, partId: string): Promise<ImportedMeshData | null> {
    const message = await this.request<{ type: 'imported-mesh-result'; mesh: ImportedMeshData | null }>({
      type: 'imported-mesh',
      project,
      partId,
    });
    return message.mesh;
  }

  async ensureSources(project: ProjectFile): Promise<{ hashes: string[]; warnings: string[] }> {
    const message = await this.request<{ type: 'sources-ready'; hashes: string[]; warnings: string[] }>({
      type: 'ensure-sources',
      project,
    });
    return { hashes: message.hashes, warnings: message.warnings };
  }
}
