import type { EmittedRay, FanOptions } from '../engine/emission';
import type { ProjectFile } from '../engine/project';
import type { SweepConfig, SweepResult } from '../engine/sweep';
import type { RayPath, TraceResult } from '../engine/types';

export interface DistributionJobRequest {
  id: number;
  type: 'distribution';
  project: ProjectFile;
  rayCount: number;
  seed: number;
}

export interface SingleJobRequest {
  id: number;
  type: 'single';
  project: ProjectFile;
  ray: EmittedRay;
}

export interface FanJobRequest {
  id: number;
  type: 'fan';
  project: ProjectFile;
  fan: FanOptions;
  seed: number;
}

/** Re-trace one ray of the last distribution plan (Ray Inspector). */
export interface RayDetailRequest {
  id: number;
  type: 'ray-detail';
  project: ProjectFile;
  rayCount: number;
  seed: number;
  rayIndex: number;
}

export interface SweepJobRequest {
  id: number;
  type: 'sweep';
  project: ProjectFile;
  config: SweepConfig;
}

export interface CancelRequest {
  id: number;
  type: 'cancel';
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
  done: number;
  total: number;
}

export interface WorkerDone {
  id: number;
  type: 'done';
  result: TraceResult;
  paths: RayPath[];
  cancelled: boolean;
}

export interface SweepDone {
  id: number;
  type: 'sweep-done';
  sweep: SweepResult;
  cancelled: boolean;
}

export interface WorkerError {
  id: number;
  type: 'error';
  message: string;
}

export type WorkerResponse = WorkerProgress | WorkerDone | SweepDone | WorkerError;
