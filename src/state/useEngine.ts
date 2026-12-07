import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createFanRays, createSingleRay } from '../engine/emission';
import type { ProjectFile } from '../engine/project';
import type { SweepConfig, SweepResult } from '../engine/sweep';
import type { DistributionRunConfig, FanRayConfig, SingleRayConfig } from './types';
import type { JobMeta } from '../worker/protocol';
import type { ImportedMeshData } from '../engine/cad/imported';

type ImportedMeshes = Record<string, ImportedMeshData | undefined>;

export interface JobResult {
  result: import('../engine/types').TraceResult;
  paths: import('../engine/types').RayPath[];
  cancelled: boolean;
}

export interface SweepJobResult {
  sweep: SweepResult;
  cancelled: boolean;
}

interface Pending {
  resolve: (value: JobResult | SweepJobResult) => void;
  reject: (reason: Error) => void;
}

/**
 * Thin typed client around the GEISLI Web Worker. Large jobs report progress and
 * can be cancelled; the worker is created once per application lifetime.
 */
export function useEngineWorker() {
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, Pending>());
  const seqRef = useRef(0);
  const activeRef = useRef<number | null>(null);
  // ADD-03: messages from a superseded run are ignored, even if the worker
  // finishes after the cancel or after a newer run started.
  const activeRunRef = useRef<string | null>(null);
  const [progress, setProgress] = useState<{ id: number; done: number; total: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<'trace' | 'sweep' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL('../worker/trace.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<import('../worker/protocol').WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        setProgress({ id: msg.id, done: msg.done, total: msg.total });
        return;
      }
      if ('meta' in msg && msg.meta && activeRunRef.current && msg.meta.runId !== activeRunRef.current) {
        pendingRef.current.delete(msg.id);
        return;
      }
      const pending = pendingRef.current.get(msg.id);
      if (!pending) return;
      pendingRef.current.delete(msg.id);
      if (activeRef.current === msg.id) {
        activeRef.current = null;
        setRunning(false);
        setProgress(null);
        setPhase(null);
      }
      if (msg.type === 'error') {
        setError(msg.message);
        pending.reject(new Error(msg.message));
      } else if (msg.type === 'sweep-done') {
        pending.resolve({ sweep: msg.sweep, cancelled: msg.cancelled });
      } else {
        pending.resolve({ result: msg.result, paths: msg.paths, cancelled: msg.cancelled });
      }
    };
    worker.onerror = (event) => {
      setError(event.message || 'Worker error');
      setRunning(false);
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const post = useCallback(
    (message: import('../worker/protocol').WorkerRequest): Promise<JobResult | SweepJobResult> => {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error('Worker is not ready.'));
    return new Promise<JobResult | SweepJobResult>((resolve, reject) => {
      pendingRef.current.set(message.id, { resolve, reject });
      if (message.type !== 'cancel') {
        activeRef.current = message.id;
        const meta = (message as { meta?: JobMeta }).meta;
        if (meta) activeRunRef.current = meta.runId;
        setRunning(true);
        setPhase(message.type === 'sweep' ? 'sweep' : 'trace');
        setError(null);
      }
      worker.postMessage(message);
    });
  }, []);

  const asTrace = (promise: Promise<JobResult | SweepJobResult>): Promise<JobResult> =>
    promise.then((value) => value as JobResult);

  const runDistribution = useCallback(
    (project: ProjectFile, config: DistributionRunConfig, meta?: JobMeta, importedMeshes?: ImportedMeshes) => {
      seqRef.current += 1;
      return asTrace(post({
        id: seqRef.current,
        type: 'distribution',
        project,
        rayCount: config.rayCount,
        seed: config.seed,
        meta,
        importedMeshes,
      }));
    },
    [post],
  );

  const runSingle = useCallback(
    (project: ProjectFile, config: SingleRayConfig, meta?: JobMeta, importedMeshes?: ImportedMeshes) => {
      seqRef.current += 1;
      const ray = createSingleRay(project, {
        ledIndex: config.ledIndex,
        thetaDeg: config.thetaDeg,
        phiDeg: config.phiDeg,
        power: project.lightSources[0].powerPerLed,
      });
      return asTrace(post({ id: seqRef.current, type: 'single', project, ray, meta, importedMeshes }));
    },
    [post],
  );

  const runFan = useCallback(
    (project: ProjectFile, config: FanRayConfig, meta?: JobMeta, importedMeshes?: ImportedMeshes) => {
      seqRef.current += 1;
      const rays = createFanRays(project, config);
      void rays;
      return asTrace(post({
        id: seqRef.current,
        type: 'fan',
        project,
        fan: {
          axis: config.axis,
          ledIndex: config.ledIndex,
          startDeg: config.startDeg,
          endDeg: config.endDeg,
          stepDeg: config.stepDeg,
          phiStartDeg: config.phiStartDeg,
          phiEndDeg: config.phiEndDeg,
          phiStepDeg: config.phiStepDeg,
        },
        seed: project.simulation.randomSeed,
        meta,
        importedMeshes,
      }));
    },
    [post],
  );

  const runRayDetail = useCallback(
    (project: ProjectFile, config: DistributionRunConfig, rayIndex: number, meta?: JobMeta, importedMeshes?: ImportedMeshes) => {
      seqRef.current += 1;
      return asTrace(post({
        id: seqRef.current,
        type: 'ray-detail',
        project,
        rayCount: config.rayCount,
        seed: config.seed,
        rayIndex,
        meta,
        importedMeshes,
      }));
    },
    [post],
  );

  const runSweep = useCallback(
    (project: ProjectFile, config: SweepConfig, meta?: JobMeta, importedMeshes?: ImportedMeshes): Promise<SweepJobResult> => {
      seqRef.current += 1;
      return post({ id: seqRef.current, type: 'sweep', project, config, meta, importedMeshes }).then(
        (value) => value as SweepJobResult,
      );
    },
    [post],
  );

  const cancel = useCallback(() => {
    const id = activeRef.current;
    if (!id) return;
    workerRef.current?.postMessage({ id, type: 'cancel', runId: activeRunRef.current ?? undefined });
    activeRunRef.current = null;
  }, []);

  // Actions must stay referentially stable: progress/running change on every
  // worker tick and must never re-trigger caller effects.
  const actions = useMemo(
    () => ({ runDistribution, runSingle, runFan, runRayDetail, runSweep, cancel }),
    [runDistribution, runSingle, runFan, runRayDetail, runSweep, cancel],
  );
  return { actions, progress, running, phase, error };
}
