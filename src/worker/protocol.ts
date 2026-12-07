import type { EmittedRay, FanOptions } from '../engine/emission';
import type { ProjectFile } from '../engine/project';
import type { SweepConfig, SweepResult } from '../engine/sweep';
import type { RayPath, TraceResult } from '../engine/types';
import type { ImportedMeshData } from '../engine/cad/imported';

/// <reference lib="webworker" />
/**
 * ADD-03 — every job carries the result-lifecycle identity so a delayed worker
 * message can never overwrite a newer result:
 *   project revision + configuration hash + run id.
 */
export interface JobMeta {
  runId: string;
  projectRevision: number;
  configHash: string;
}

export interface DistributionJobRequest {
  id: number;
  type: 'distribution';
  meta?: JobMeta;
  project: ProjectFile;
  rayCount: number;
  seed: number;
  /** CP5 — world-space tessellation of every imported CAD Part. */
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
}

export interface SingleJobRequest {
  id: number;
  type: 'single';
  meta?: JobMeta;
  project: ProjectFile;
  ray: EmittedRay;
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
}

export interface FanJobRequest {
  id: number;
  type: 'fan';
  meta?: JobMeta;
  project: ProjectFile;
  fan: FanOptions;
  seed: number;
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
}

/** Re-trace one ray of the last distribution plan (Ray Inspector). */
export interface RayDetailRequest {
  id: number;
  type: 'ray-detail';
  meta?: JobMeta;
  project: ProjectFile;
  rayCount: number;
  seed: number;
  rayIndex: number;
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
}

export interface SweepJobRequest {
  id: number;
  type: 'sweep';
  project: ProjectFile;
  config: SweepConfig;
  meta?: JobMeta;
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
}

export interface CancelRequest {
  id: number;
  type: 'cancel';
  /** Run that should be cancelled; a stale cancel never stops a newer run. */
  runId?: string;
}

export type WorkerRequest =
  | DistributionJobRequest
  | SingleJobRequest
  | FanJobRequest
  | RayDetailRequest
  | SweepJobRequest
  | CancelRequest;

export interface WorkerProgress {
  id: number;
  type: 'progress';
  meta?: JobMeta;
  done: number;
  total: number;
}

export interface WorkerDone {
  id: number;
  type: 'done';
  meta?: JobMeta;
  result: TraceResult;
  paths: RayPath[];
  cancelled: boolean;
}

export interface SweepDone {
  id: number;
  type: 'sweep-done';
  meta?: JobMeta;
  sweep: SweepResult;
  cancelled: boolean;
}

export interface WorkerError {
  id: number;
  type: 'error';
  meta?: JobMeta;
  message: string;
}

export type WorkerResponse = WorkerProgress | WorkerDone | SweepDone | WorkerError;
