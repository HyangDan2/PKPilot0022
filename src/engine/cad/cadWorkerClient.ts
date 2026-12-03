/**
 * GEISLI Engine v2.0 — main-thread handle for the CAD kernel worker.
 *
 * Kept out of the app shell until CP1 wires the CAD workspace; the CP0 harness
 * and the browser check drive it directly.
 */
import type { Cp0Report } from './cp0';
import type { CadWorkerRequest, CadWorkerResponse } from '../../worker/cad.worker';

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
        onStage?.(message.stage);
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
