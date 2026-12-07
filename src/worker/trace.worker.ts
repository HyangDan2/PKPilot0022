/// <reference lib="webworker" />
/**
 * GEISLI Engine v2.0 — Web Worker host.
 *
 * All large numerical work happens here; the main thread only renders. The
 * worker traces large jobs in chunks so it can report progress and honour a
 * Cancel request between chunks.
 */
import { createDetectionResult, mergeDetection } from '../engine/detector';
import { roiUniformity } from '../engine/analysis';
import type { DetectionResult } from '../engine/detector';
import { createEmissionPlan, createFanRays } from '../engine/emission';
import { SWEEP_MAX_CASES, axisValues, executeSweepCase, rankSweep } from '../engine/sweep';
import type { SweepResult } from '../engine/sweep';
import { traceRays } from '../engine/tracer';
import type { TraceOptions } from '../engine/tracer';
import { RAY_CLASSIFICATIONS } from '../engine/types';
import type {
  EnergyReport,
  MeasureSegmentCache,
  RayClassification,
  RayCountSummary,
  RayPath,
  TraceBuffer,
  TraceResult,
} from '../engine/types';
import type { JobMeta, WorkerRequest, WorkerResponse } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let cancelledJob = -1;

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type Part = TraceResult;

function concatBuffer(parts: Part[]): TraceBuffer {
  const count = parts.reduce((a, p) => a + p.buffer.count, 0);
  const out: TraceBuffer = {
    count,
    positions: new Float32Array(count * 6),
    rayIndex: new Uint32Array(count),
    surfaceId: new Uint16Array(count),
    power: new Float32Array(count),
    pathLength: new Float32Array(count),
    emissionAngleDeg: new Float32Array(count),
    sourceId: new Uint16Array(count),
    interaction: new Uint8Array(count),
    classification: new Uint8Array(count),
    medium: new Uint8Array(count),
  };
  let cursor = 0;
  for (const p of parts) {
    const b = p.buffer;
    if (!b.count) continue;
    out.positions.set(b.positions, cursor * 6);
    out.rayIndex.set(b.rayIndex, cursor);
    out.surfaceId.set(b.surfaceId, cursor);
    out.power.set(b.power, cursor);
    out.pathLength.set(b.pathLength, cursor);
    out.emissionAngleDeg.set(b.emissionAngleDeg, cursor);
    out.sourceId.set(b.sourceId, cursor);
    out.interaction.set(b.interaction, cursor);
    out.classification.set(b.classification, cursor);
    out.medium.set(b.medium, cursor);
    cursor += b.count;
  }
  return out;
}

function concatMeasurement(parts: TraceResult[]): MeasureSegmentCache {
  const count = parts.reduce((a, p) => a + p.measurement.count, 0);
  const out: MeasureSegmentCache = {
    rays: parts.reduce((a, p) => a + p.measurement.rays, 0),
    totalRays: parts.reduce((a, p) => a + p.measurement.totalRays, 0),
    count,
    positions: new Float32Array(count * 6),
    power: new Float32Array(count),
    medium: new Uint8Array(count),
    surfaceId: new Uint16Array(count),
    classification: new Uint8Array(count),
    rayIndex: new Uint32Array(count),
    sourceId: new Uint16Array(count),
  };
  let cursor = 0;
  for (const p of parts) {
    const m = p.measurement;
    if (!m.count) continue;
    out.positions.set(m.positions, cursor * 6);
    out.power.set(m.power, cursor);
    out.medium.set(m.medium, cursor);
    out.surfaceId.set(m.surfaceId, cursor);
    out.classification.set(m.classification, cursor);
    out.rayIndex.set(m.rayIndex, cursor);
    out.sourceId.set(m.sourceId, cursor);
    cursor += m.count;
  }
  return out;
}

function mergeEnergy(parts: Part[]): EnergyReport {
  const acc = {
    initial: 0,
    entranceIncident: 0,
    entranceReflected: 0,
    entranceTransmitted: 0,
    entranceFirstEntry: 0,
    entranceReEntry: 0,
    coupledPower: 0,
    coupledDirectPower: 0,
    coupledReflectorPower: 0,
    reflectorPower: 0,
    guardIncident: 0,
    guardAbsorbed: 0,
    guardReflected: 0,
    opticalGuided: 0,
    opticalResidual: 0,
    topLeakage: 0,
    bottomLeakage: 0,
    sideLeakage: 0,
    absorbed: 0,
    terminated: 0,
    residual: 0,
    accounted: 0,
    topIncident: 0,
    topReflected: 0,
    topTransmitted: 0,
    topReEntered: 0,
    endFaceLeakage: 0,
    patternHits: 0,
    patternInteractions: 0,
    patternScattered: 0,
    patternAbsorbed: 0,
    extractionActive: false,
    rrKilled: 0,
    rrKilledPower: 0,
    rrSurvived: 0,
    rrGainedPower: 0,
  };
  for (const p of parts) {
    acc.initial += p.energy.initial;
    acc.entranceIncident += p.energy.entrance?.incident ?? 0;
    acc.entranceReflected += p.energy.entrance?.reflected ?? 0;
    acc.entranceTransmitted += p.energy.entrance?.transmitted ?? 0;
    acc.entranceFirstEntry += p.energy.entrance?.firstEntry ?? 0;
    acc.entranceReEntry += p.energy.entrance?.reEntry ?? 0;
    acc.coupledPower += p.energy.coupledPower;
    acc.coupledDirectPower += p.energy.coupledDirectPower;
    acc.coupledReflectorPower += p.energy.coupledReflectorPower;
    acc.reflectorPower += p.energy.reflectorPower;
    acc.guardIncident += p.energy.guard?.incident ?? 0;
    acc.guardAbsorbed += p.energy.guard?.absorbed ?? 0;
    acc.guardReflected += p.energy.guard?.reflected ?? 0;
    acc.opticalGuided += p.energy.optical?.guided ?? 0;
    acc.opticalResidual += p.energy.optical?.residual ?? 0;
    acc.topLeakage += p.energy.topLeakage;
    acc.bottomLeakage += p.energy.bottomLeakage;
    acc.sideLeakage += p.energy.sideLeakage;
    acc.absorbed += p.energy.absorbed;
    acc.terminated += p.energy.terminated;
    acc.residual += p.energy.residual;
    acc.accounted += p.energy.accounted;
    acc.topIncident += p.energy.output?.incident ?? 0;
    acc.topReflected += p.energy.output?.fresnelReflected ?? 0;
    acc.topTransmitted += p.energy.output?.transmitted ?? 0;
    acc.topReEntered += p.energy.output?.reEntered ?? 0;
    acc.endFaceLeakage += p.energy.endFaceLeakage ?? 0;
    acc.patternHits += p.energy.extraction?.patternHits ?? 0;
    acc.patternInteractions += p.energy.extraction?.patternInteractions ?? 0;
    acc.patternScattered += p.energy.extraction?.scatteredPower ?? 0;
    acc.patternAbsorbed += p.energy.extraction?.absorbedPower ?? 0;
    acc.extractionActive = acc.extractionActive || (p.energy.extraction?.active ?? false);
    acc.rrKilled += p.energy.estimator?.rrKilled ?? 0;
    acc.rrKilledPower += p.energy.estimator?.killedPower ?? 0;
    acc.rrSurvived += p.energy.estimator?.rrSurvived ?? 0;
    acc.rrGainedPower += p.energy.estimator?.gainedPower ?? 0;
  }
  const balanceError = acc.initial - acc.accounted;
  // R2.1 CP5 — the Monte Carlo weight ledger has to be merged with the buckets,
  // otherwise a chunked run would report the chunk's estimator noise as a leak.
  const conservationError = acc.initial + acc.rrGainedPower - acc.rrKilledPower - acc.accounted;
  const estimator =
    acc.rrKilled > 0 || acc.rrSurvived > 0
      ? {
          rrKilled: acc.rrKilled,
          killedPower: acc.rrKilledPower,
          rrSurvived: acc.rrSurvived,
          gainedPower: acc.rrGainedPower,
          netAdjustment: acc.rrGainedPower - acc.rrKilledPower,
        }
      : undefined;
  const {
    entranceIncident,
    entranceReflected,
    entranceTransmitted,
    entranceFirstEntry,
    entranceReEntry,
    guardIncident,
    guardAbsorbed,
    guardReflected,
    opticalGuided,
    opticalResidual,
    topIncident,
    topReflected,
    topTransmitted,
    topReEntered,
    endFaceLeakage,
    patternHits,
    patternInteractions,
    patternScattered,
    patternAbsorbed,
    extractionActive,
    rrKilled,
    rrKilledPower,
    rrSurvived,
    rrGainedPower,
    ...rest
  } = acc;
  return {
    ...rest,
    optical: {
      guardIncident,
      guardReflected,
      guardAbsorbed,
      reEntry: entranceReEntry,
      guided: opticalGuided,
      finalEscape: rest.topLeakage + rest.bottomLeakage + rest.sideLeakage,
      residual: opticalResidual,
    },
    entrance: {
      incident: entranceIncident,
      reflected: entranceReflected,
      transmitted: entranceTransmitted,
      firstEntry: entranceFirstEntry,
      reEntry: entranceReEntry,
    },
    guard: { incident: guardIncident, absorbed: guardAbsorbed, reflected: guardReflected },
    output: {
      incident: topIncident,
      fresnelReflected: topReflected,
      transmitted: topTransmitted,
      reEntered: topReEntered,
      netOutput: topTransmitted - topReEntered,
      finalEscaped: rest.topLeakage,
    },
    extraction: {
      active: extractionActive,
      patternHits,
      patternInteractions,
      scatteredPower: patternScattered,
      absorbedPower: patternAbsorbed,
    },
    endFaceLeakage,
    balanceError,
    relativeError: acc.initial > 0 ? balanceError / acc.initial : 0,
    estimator,
    conservationError,
    conservationRelError: acc.initial > 0 ? conservationError / acc.initial : 0,
  };
}

function mergeSummary(parts: Part[]): RayCountSummary {
  const byClassification = Object.fromEntries(
    RAY_CLASSIFICATIONS.map((c) => [c, 0]),
  ) as Record<RayClassification, number>;
  const byClassificationPower = Object.fromEntries(
    RAY_CLASSIFICATIONS.map((c) => [c, 0]),
  ) as Record<RayClassification, number>;
  let rays = 0;
  let segments = 0;
  for (const p of parts) {
    rays += p.summary.rays;
    segments += p.summary.segments;
    for (const key of RAY_CLASSIFICATIONS) {
      byClassification[key] += p.summary.byClassification[key];
      byClassificationPower[key] += p.summary.byClassificationPower[key];
    }
  }
  return { rays, segments, byClassification, byClassificationPower };
}

async function runDistribution(job: Extract<WorkerRequest, { type: 'distribution' }>): Promise<{
  result: TraceResult;
  paths: RayPath[];
  cancelled: boolean;
}> {
  const t0 = performance.now();
  const rays = createEmissionPlan(job.project, { rayCount: job.rayCount, seed: job.seed });
  const chunk = Math.max(200, Math.min(1500, Math.ceil(rays.length / 20)));
  // Rendered rays are capped independently of the computed rays (WO-08).
  const bufferStride = Math.max(1, Math.ceil(rays.length / 10000));
  const parts: TraceResult[] = [];
  for (let start = 0; start < rays.length; start += chunk) {
    if (cancelledJob === job.id) {
      cancelledJob = -1;
      return {
        result: emptyResult(parts, t0, job.project),
        paths: [],
        cancelled: true,
      };
    }
    await tick();
    const options: TraceOptions = { seed: job.seed, rayIndexOffset: start, bufferStride };
    const { result } = traceRays(job.project, rays.slice(start, start + chunk), options, job.importedMeshes);
    parts.push(result);
    post({
      id: job.id,
      type: 'progress',
      meta: job.meta,
      done: Math.min(rays.length, start + chunk),
      total: rays.length,
    });
  }
  const elapsed = performance.now() - t0;
  return {
    result: {
      energy: mergeEnergy(parts),
      summary: mergeSummary(parts),
      stats: {
        elapsedMs: elapsed,
        raysPerSecond: elapsed > 0 ? (rays.length * 1000) / elapsed : 0,
        segments: parts.reduce((a, p) => a + p.summary.segments, 0),
      },
      buffer: concatBuffer(parts),
      detection: withConvergence(parts, job.project),
      measurement: concatMeasurement(parts),
    },
    paths: [],
    cancelled: false,
  };
}

/**
 * ADD-02 — ray-count convergence: the ROI-end uniformity of an interleaved
 * half-sample vs the full run. A large difference means the KPI is still moving
 * with the sample count and must not confirm a PASS.
 */
function withConvergence(
  parts: TraceResult[],
  project: import('../engine/project').ProjectFile,
): DetectionResult {
  const full = mergeDetectionResult(parts, project);
  // Compare the full run with every other chunk. A contiguous first-half split
  // would compare different LEDs (the emission plan groups rays per LED), not a
  // smaller sample of the same design.
  const half = mergeDetectionResult(
    parts.filter((_, i) => i % 2 === 0),
    project,
  );
  const halfUniformity = roiUniformity(half, project)?.stats.uniformity ?? null;
  const fullUniformity = roiUniformity(full, project)?.stats.uniformity ?? null;
  full.convergence = {
    halfUniformity,
    fullUniformity,
    delta:
      halfUniformity != null && fullUniformity != null ? halfUniformity - fullUniformity : null,
  };
  return full;
}

function mergeDetectionResult(
  parts: TraceResult[],
  project: import('../engine/project').ProjectFile,
): DetectionResult {
  const detection = createDetectionResult(project);
  for (const p of parts) mergeDetection(detection, p.detection);
  return detection;
}

function emptyResult(
  parts: TraceResult[],
  t0: number,
  project: import('../engine/project').ProjectFile,
): TraceResult {
  return {
    energy: mergeEnergy(parts),
    summary: mergeSummary(parts),
    stats: {
      elapsedMs: performance.now() - t0,
      raysPerSecond: 0,
      segments: 0,
    },
    buffer: concatBuffer(parts),
    detection: mergeDetectionResult(parts, project),
    measurement: concatMeasurement(parts),
  };
}

function transferList(result: TraceResult): Transferable[] {
  const b = result.buffer;
  return [
    b.positions.buffer,
    b.rayIndex.buffer,
    b.surfaceId.buffer,
    b.power.buffer,
    b.pathLength.buffer,
    b.emissionAngleDeg.buffer,
    b.sourceId.buffer,
    b.interaction.buffer,
    b.classification.buffer,
  ];
}

function post(message: WorkerResponse, transfer?: Transferable[]): void {
  ctx.postMessage(message, transfer ?? []);
}

async function runSweepJob(
  job: Extract<WorkerRequest, { type: 'sweep' }>,
): Promise<{ sweep: SweepResult; cancelled: boolean }> {
  const t0 = performance.now();
  const valuesA = axisValues(job.config.axes[0]);
  const valuesB = job.config.axes[1] ? axisValues(job.config.axes[1]) : [null];
  const total = Math.min(SWEEP_MAX_CASES, valuesA.length * valuesB.length);
  const cases: SweepResult['cases'] = [];
  let cancelled = false;
  outer: for (let bi = 0; bi < valuesB.length; bi++) {
    for (let ai = 0; ai < valuesA.length; ai++) {
      if (cases.length >= total) break outer;
      if (cancelledJob === job.id) {
        cancelledJob = -1;
        cancelled = true;
        break outer;
      }
      await tick();
      const c = executeSweepCase(job.project, job.config, cases.length, valuesA[ai], valuesB[bi], job.importedMeshes);
      cases.push(c);
      post({ id: job.id, type: 'progress', meta: job.meta, done: cases.length, total });
    }
  }
  const elapsed = performance.now() - t0;
  const sweep: SweepResult = {
    config: job.config,
    cases,
    objective: job.config.objective,
    bestIndex: null,
    excluded: [],
    projectRevision: job.meta?.projectRevision ?? 0,
    configHash: job.meta?.configHash ?? '',
    runId: job.meta?.runId ?? '',
    totalRays: cases.length * job.config.rayCount,
    elapsedMs: elapsed,
    throughput: elapsed > 0 ? (cases.length * job.config.rayCount * 1000) / elapsed : 0,
    cancelled,
    caseLimitReached: valuesA.length * valuesB.length > SWEEP_MAX_CASES,
  };
  rankSweep(sweep);
  return { sweep, cancelled };
}

async function handle(request: WorkerRequest): Promise<void> {
  try {
    if (request.type === 'cancel') {
      cancelledJob = request.id;
      return;
    }
    if (request.type === 'distribution') {
      const { result, paths, cancelled } = await runDistribution(request);
      post({ id: request.id, type: 'done', meta: request.meta, result, paths, cancelled }, transferList(result));
      return;
    }
    if (request.type === 'single') {
      const { result, detailRays } = traceRays(request.project, [request.ray], {
        collectPaths: true,
        seed: request.project.simulation.randomSeed,
      }, request.importedMeshes);
      const paths = Array.from(detailRays.values());
      post({ id: request.id, type: 'done', meta: (request as { meta?: JobMeta }).meta, result, paths, cancelled: false }, transferList(result));
      return;
    }
    if (request.type === 'fan') {
      const rays = createFanRays(request.project, request.fan);
      const { result, detailRays } = traceRays(request.project, rays, {
        collectPaths: true,
        seed: request.seed,
      }, request.importedMeshes);
      const paths = Array.from(detailRays.values());
      post({ id: request.id, type: 'done', meta: (request as { meta?: JobMeta }).meta, result, paths, cancelled: false }, transferList(result));
      return;
    }
    if (request.type === 'sweep') {
      const { sweep, cancelled } = await runSweepJob(request);
      post({ id: request.id, type: 'sweep-done', meta: request.meta, sweep, cancelled });
      return;
    }
    if (request.type === 'ray-detail') {
      const rays = createEmissionPlan(request.project, {
        rayCount: request.rayCount,
        seed: request.seed,
      });
      const ray = rays[request.rayIndex];
      if (!ray) throw new Error(`Ray ${request.rayIndex} is outside the 0..${rays.length - 1} range.`);
      const { result, detailRays } = traceRays(request.project, [ray], {
        collectPaths: true,
        seed: request.seed,
        // The ray belongs to the strided buffer, so it is always rendered.
        rayIndexOffset: request.rayIndex,
      }, request.importedMeshes);
      const paths = Array.from(detailRays.values());
      post({ id: request.id, type: 'done', meta: (request as { meta?: JobMeta }).meta, result, paths, cancelled: false }, transferList(result));
      return;
    }
    throw new Error(`Unknown worker request: ${(request as { type: string }).type}`);
  } catch (err) {
    post({ id: request.id, type: 'error', meta: (request as { meta?: JobMeta }).meta, message: (err as Error).message });
  }
}

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data);
};

export {};
