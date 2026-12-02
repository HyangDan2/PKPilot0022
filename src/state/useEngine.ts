import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createFanRays, createSingleRay } from '../engine/emission';
import type { ProjectFile } from '../engine/project';
import type { DistributionRunConfig, FanRayConfig, SingleRayConfig } from './types';

export interface JobResult {
  result: import('../engine/types').TraceResult;
  paths: import('../engine/types').RayPath[];
  cancelled: boolean;
}

interface Pending {
  resolve: (value: JobResult) => void;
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
  const [progress, setProgress] = useState<{ id: number; done: number; total: number } | null>(null);
  const [running, setRunning] = useState(false);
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
      const pending = pendingRef.current.get(msg.id);
      if (!pending) return;
      pendingRef.current.delete(msg.id);
      if (activeRef.current === msg.id) {
        activeRef.current = null;
        setRunning(false);
        setProgress(null);
      }
      if (msg.type === 'error') {
        setError(msg.message);
        pending.reject(new Error(msg.message));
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

  const post = useCallback((message: import('../worker/protocol').WorkerRequest): Promise<JobResult> => {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error('Worker is not ready.'));
    return new Promise<JobResult>((resolve, reject) => {
      pendingRef.current.set(message.id, { resolve, reject });
      if (message.type !== 'cancel') {
        activeRef.current = message.id;
        setRunning(true);
        setError(null);
      }
      worker.postMessage(message);
    });
  }, []);

  const runDistribution = useCallback(
    (project: ProjectFile, config: DistributionRunConfig) => {
      seqRef.current += 1;
      return post({
        id: seqRef.current,
        type: 'distribution',
        project,
        rayCount: config.rayCount,
        seed: config.seed,
      });
    },
    [post],
  );

  const runSingle = useCallback(
    (project: ProjectFile, config: SingleRayConfig) => {
      seqRef.current += 1;
      const ray = createSingleRay(project, {
        ledIndex: config.ledIndex,
        thetaDeg: config.thetaDeg,
        phiDeg: config.phiDeg,
        power: project.lightSources[0].powerPerLed,
      });
      return post({ id: seqRef.current, type: 'single', project, ray });
    },
    [post],
  );

  const runFan = useCallback(
    (project: ProjectFile, config: FanRayConfig) => {
      seqRef.current += 1;
      const rays = createFanRays(project, config);
      void rays;
      return post({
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
      });
    },
    [post],
  );

  const runRayDetail = useCallback(
    (project: ProjectFile, config: DistributionRunConfig, rayIndex: number) => {
      seqRef.current += 1;
      return post({
        id: seqRef.current,
        type: 'ray-detail',
        project,
        rayCount: config.rayCount,
        seed: config.seed,
        rayIndex,
      });
    },
    [post],
  );

  const cancel = useCallback(() => {
    const id = activeRef.current;
    if (!id) return;
    workerRef.current?.postMessage({ id, type: 'cancel' });
  }, []);

  // Actions must stay referentially stable: progress/running change on every
  // worker tick and must never re-trigger caller effects.
  const actions = useMemo(
    () => ({ runDistribution, runSingle, runFan, runRayDetail, cancel }),
    [runDistribution, runSingle, runFan, runRayDetail, cancel],
  );
  return { actions, progress, running, error };
}
