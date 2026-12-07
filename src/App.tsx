import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { Toolbar } from './components/Header';
import { ObjectTree } from './components/ObjectTree';
import { PropertyDrawer } from './components/PropertyDrawer';
import { RayInspectorPanel } from './components/RayInspectorPanel';
import { StatusBar } from './components/StatusBar';
import { TraceSetupPanel } from './components/TraceSetupPanel';
import { computeKpi } from './engine/analysis';
import { activeLed, cloneProject, createDefaultProject } from './engine/project';
import { createPart, reconcileParts, setPartFlags } from './engine/parts';
import { CadExchangeSession } from './engine/cad/cadWorkerClient';
import { tessellationQuality } from './engine/parts';
import { applyBluPreset, createDemoProject } from './engine/presets';
import type { ImportedMeshData } from './engine/cad/imported';
import { applyStepImport, summarizeApply } from './engine/cad/importFlow';
import { readProjectArchive, summarizeArchive, writeProjectArchive } from './state/projectZip';
import { remeasureDetector } from './engine/remeasure';
import type { ProjectFile } from './engine/project';
import { defaultSweepConfig } from './engine/sweep';
import type { SweepConfig, SweepResult } from './engine/sweep';
import type { RayPath, TraceResult } from './engine/types';
import { RAY_CLASSIFICATION_LABEL } from './engine/types';
import { detectorMapCsv, distributionCsv, downloadText, exportFileNames, kpiCsv } from './state/exports';
import {
  configHash,
  nextRunId,
  resultStatus,
} from './state/resultLifecycle';
import type { ResultRecord, RunIdentity } from './state/resultLifecycle';
import {
  importProjectJson,
  latestSnapshot,
  loadAutosave,
  loadSnapshot,
  saveAutosave,
  saveSnapshot,
} from './state/storage';
import { bufferStats, legendSpec } from './render/colors';
import {
  DEFAULT_FAN,
  DEFAULT_SINGLE,
  DEFAULT_VIEW,
  type FanRayConfig,
  type ObjectSelection,
  type RayMode,
  type SelectionState,
  type SingleRayConfig,
  type ThemeName,
  type ViewSettings,
  type WorkspaceId,
} from './state/types';
import { useEngineWorker } from './state/useEngine';
import { Viewport } from './viewport/Viewport';
import type { Workbench } from './viewport/Workbench';
import { AnalysisWorkspace } from './workspaces/AnalysisWorkspace';
import { SweepWorkspace } from './workspaces/SweepWorkspace';

const THEME_KEY = 'hd2-theme';
const WS_KEY = 'luminea.workspace';
const LEFT_W_KEY = 'luminea.left-width';
const DRAWER_W_KEY = 'luminea.drawer-width';


/** Triangle soup (+ flat normals) of a CAD Kernel tessellation. */
function partMeshToImportedData(
  part: { id: string; geometryRevision: number },
  mesh: { positions: number[]; indices: number[] },
): ImportedMeshData | null {
  if (!mesh.positions.length || !mesh.indices.length) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    const ax = mesh.positions[a];
    const ay = mesh.positions[a + 1];
    const az = mesh.positions[a + 2];
    const bx = mesh.positions[b];
    const by = mesh.positions[b + 1];
    const bz = mesh.positions[b + 2];
    const cx = mesh.positions[c];
    const cy = mesh.positions[c + 1];
    const cz = mesh.positions[c + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }
  return {
    partId: part.id,
    revision: part.geometryRevision,
    positions,
    normals,
    faceIds: [],
    faceInfo: [],
    sourceHash: 'native-brep',
    bodyId: `native:${part.id}`,
  };
}

const download = (filename: string, content: BlobPart, type: string): void => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function App() {
  const [project, setProject] = useState<ProjectFile>(() => {
    const initial = loadAutosave()?.project ?? createDemoProject();
    // CP1 — the Part model and the legacy sections are reconciled once on load.
    reconcileParts(initial);
    return initial;
  });
  // CP3/CP4 — Interactive Detector drag preview (cache re-measurement, no re-trace).
  const [detectorPreview, setDetectorPreview] = useState<{
    detectorId: string;
    position: number;
    /** true = every ray is in the cache (exact re-measurement), false = subsample. */
    exact: boolean;
  } | null>(null);
  // CP4 §6.2 — after a Drag the exact result refreshes without pressing Run.
  const [autoUpdate, setAutoUpdate] = useState<boolean>(() => {
    const stored = localStorage.getItem('luminea.detector-auto-update');
    return stored == null ? true : stored === '1';
  });
  const previewClock = useRef(0);
  const [revision, setRevision] = useState(0);
  const [theme, setTheme] = useState<ThemeName>(() => {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'dark' ? 'dark' : 'light';
  });
  const [workspace, setWorkspaceState] = useState<WorkspaceId>(() => {
    const stored = localStorage.getItem(WS_KEY);
    return stored === 'trace' || stored === 'analysis' || stored === 'sweep' ? stored : 'design';
  });
  const [view, setViewState] = useState<ViewSettings>(DEFAULT_VIEW);
  const [mode, setMode] = useState<RayMode>('distribution');
  const [single, setSingleState] = useState<SingleRayConfig>(DEFAULT_SINGLE);
  const [fan, setFanState] = useState<FanRayConfig>(DEFAULT_FAN);
  const [traceRecord, setTraceRecord] = useState<ResultRecord<TraceResult> | null>(null);
  const [paths, setPaths] = useState<RayPath[]>([]);
  const [objectSelection, setObjectSelection] = useState<ObjectSelection | null>(null);
  const [raySelection, setRaySelection] = useState<SelectionState | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedDetectorId, setSelectedDetectorId] = useState('det-primary');
  const [sweepConfig, setSweepConfigState] = useState<SweepConfig>(() => defaultSweepConfig(project));
  const [sweepRecord, setSweepRecord] = useState<ResultRecord<SweepResult> | null>(null);
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(LEFT_W_KEY));
    return Number.isFinite(stored) && stored >= 180 ? stored : 232;
  });
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(DRAWER_W_KEY));
    return Number.isFinite(stored) && stored >= 260 ? stored : 300;
  });
  const [mobilePanel, setMobilePanel] = useState<'none' | 'left' | 'right'>('none');
  // R2 CP4/CP5/CP6 — CAD exchange session, imported tessellation cache and the
  // last STEP report (shown in the drawer / status bar).
  const cadRef = useRef<CadExchangeSession | null>(null);
  const meshCache = useRef(new Map<string, ImportedMeshData>());
  /** CP1 §2.3 — CAD Kernel tessellation of the native Parts (render mesh). */
  const nativeMeshCache = useRef(new Map<string, ImportedMeshData>());
  const [nativeMeshTick, setNativeMeshTick] = useState(0);
  const [cadTick, setCadTick] = useState(0);
  const [cadBusy, setCadBusy] = useState(false);
  const [stepReport, setStepReport] = useState<string[]>([]);
  const workbenchRef = useRef<Workbench | null>(null);
  const activeRun = useRef<RunIdentity | null>(null);
  const worker = useEngineWorker();

  const result = traceRecord?.result ?? null;
  const sweepResult = sweepRecord?.result ?? null;
  const traceStatus = resultStatus(traceRecord, project, revision);
  const sweepStatus = resultStatus(sweepRecord, project, revision);
  const kpi = useMemo(() => (result ? computeKpi(result, project) : null), [result, project]);
  const previewGrid = useMemo(() => {
    if (!result || !detectorPreview) return null;
    return remeasureDetector(project, result.measurement, detectorPreview.detectorId, {
      position: detectorPreview.position,
    });
  }, [result, project, detectorPreview]);
  const stale = traceStatus === 'stale';

  // --- persistence ---------------------------------------------------------
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0B1020' : '#FAFAFD');
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(WS_KEY, workspace);
    setMobilePanel('none');
  }, [workspace]);

  useEffect(() => {
    localStorage.setItem(LEFT_W_KEY, String(leftWidth));
  }, [leftWidth]);

  useEffect(() => {
    localStorage.setItem(DRAWER_W_KEY, String(drawerWidth));
  }, [drawerWidth]);

  useEffect(() => {
    localStorage.setItem('luminea.detector-auto-update', autoUpdate ? '1' : '0');
  }, [autoUpdate]);

  useEffect(() => {
    const handle = window.setTimeout(() => saveAutosave(project), 700);
    return () => window.clearTimeout(handle);
  }, [project]);

  useEffect(() => {
    if (!project.detectors.some((d) => d.id === selectedDetectorId)) {
      setSelectedDetectorId(project.detectors[0]?.id ?? 'det-primary');
    }
  }, [project.detectors, selectedDetectorId]);

  // --- state helpers -------------------------------------------------------
  const update = useCallback((fn: (draft: ProjectFile) => void) => {
    setProject((prev) => {
      const draft = cloneProject(prev);
      fn(draft);
      // CP1 — single mutation boundary between the Part model and the R1
      // legacy sections (geometry.lgp / lightSources / reflectors).
      reconcileParts(draft, prev);
      draft.metadata.modifiedAt = new Date().toISOString();
      return draft;
    });
    setRevision((r) => r + 1);
  }, []);

  const setView = useCallback((patch: Partial<ViewSettings>) => {
    setViewState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setSingle = useCallback((patch: Partial<SingleRayConfig>) => {
    setSingleState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setFan = useCallback((patch: Partial<FanRayConfig>) => {
    setFanState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setSweepConfig = useCallback((patch: Partial<SweepConfig>) => {
    setSweepConfigState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setWorkspace = useCallback((id: WorkspaceId) => {
    // Switching workspaces must never reset the project or re-run the solver.
    setWorkspaceState(id);
  }, []);

  const identityFor = (runId: string): RunIdentity => ({
    runId,
    projectRevision: revision,
    configHash: configHash(project),
  });

  // --- CAD exchange / imported geometry -------------------------------------
  const cadSession = useCallback((): CadExchangeSession => {
    if (!cadRef.current) cadRef.current = new CadExchangeSession();
    return cadRef.current;
  }, []);

  useEffect(
    () => () => {
      cadRef.current?.dispose();
      cadRef.current = null;
    },
    [],
  );

  /**
   * World-space tessellation of every imported Part, fetched from the CAD
   * worker on demand and cached by (Part, Geometry Revision). A stale mesh is
   * never reused for a moved/resized Part.
   */
  const importedMeshes = useCallback(async (target: ProjectFile): Promise<Record<string, ImportedMeshData | undefined>> => {
    const importedParts = target.parts.filter(
      (part) => part.geometrySource === 'imported' && part.enabled && part.opticalRole !== 'non-optical',
    );
    if (importedParts.length === 0) return {};
    const session = cadSession();
    await session.ensureSources(target);
    const out: Record<string, ImportedMeshData | undefined> = {};
    const missing: string[] = [];
    let fetched = 0;
    for (const part of importedParts) {
      const key = `${part.id}:${part.geometryRevision}`;
      const cached = meshCache.current.get(key);
      if (cached) {
        out[part.id] = cached;
        continue;
      }
      const mesh = await session.importedMesh(target, part.id);
      out[part.id] = mesh ?? undefined;
      if (mesh) {
        meshCache.current.set(key, mesh);
        fetched += 1;
      } else {
        missing.push(part.name);
      }
    }
    if (missing.length > 0) {
      // A replaced Part without geometry must never be simulated silently: the
      // trace would run without that body.
      const note = `Imported CAD 메시 없음: ${missing.join(', ')} — CAD Worker에서 STEP 원본을 다시 불러오세요.`;
      setStepReport((prev) => [...prev.filter((line) => !line.startsWith('Imported CAD 메시 없음')), note]);
      setMessage(note);
    }
    if (fetched > 0) setCadTick((t) => t + 1);
    return out;
  }, [cadSession]);

  /**
   * CP1 §2.3 — every physical Part is rendered from its CAD Kernel tessellation.
   * The B-Rep is built (or reused) per Part Revision and tessellated with the
   * project's Tessellation Quality; a material-only change never re-tessellates.
   */
  const fetchNativeMeshes = useCallback(async (target: ProjectFile): Promise<number> => {
    const quality = tessellationQuality(target);
    const parts = target.parts.filter(
      (part) =>
        part.geometrySource === 'native' &&
        part.native &&
        part.visible &&
        part.kind !== 'led-array' &&
        part.kind !== 'imported',
    );
    if (parts.length === 0) return 0;
    const session = cadSession();
    try {
      await session.sync(target);
      let added = 0;
      for (const part of parts) {
        const key = `${part.id}:${part.geometryRevision}:${quality.preset}:${quality.linearDeflectionMm}`;
        if (nativeMeshCache.current.has(key)) continue;
        const mesh = await session.mesh(part.id, quality);
        const data = partMeshToImportedData(part, mesh);
        if (data) {
          nativeMeshCache.current.set(key, data);
          added += 1;
        }
      }
      if (added > 0) setNativeMeshTick((t) => t + 1);
      return added;
    } catch (err) {
      setStepReport((prev) => [
        ...prev.filter((line) => !line.startsWith('CAD Kernel 메시')),
        `CAD Kernel 메시 생성 실패: ${(err as Error).message} — Viewport는 B-Rep 해석적 대체 형상으로 표시됩니다.`,
      ]);
      return 0;
    }
  }, [cadSession]);

  // Tessellate the native assembly shortly after load / a geometry change.
  useEffect(() => {
    if (workspace !== 'design' && workspace !== 'trace') return;
    const handle = window.setTimeout(() => {
      void fetchNativeMeshes(project);
    }, 900);
    return () => window.clearTimeout(handle);
  }, [project, revision, workspace, fetchNativeMeshes]);

  const nativeMeshSnapshot = useMemo(() => {
    const quality = tessellationQuality(project);
    const out: Record<string, ImportedMeshData | undefined> = {};
    for (const part of project.parts) {
      out[part.id] = nativeMeshCache.current.get(
        `${part.id}:${part.geometryRevision}:${quality.preset}:${quality.linearDeflectionMm}`,
      );
    }
    return out;
    // nativeMeshTick refreshes the snapshot when a new tessellation arrives.
  }, [project.parts, project.tessellation, nativeMeshTick]);

  const applyNextProject = useCallback((next: ProjectFile, before: ProjectFile) => {
    reconcileParts(next, before);
    setProject(next);
    setRevision((r) => r + 1);
    setSweepConfigState(defaultSweepConfig(next));
  }, []);

  const importStepFile = useCallback(
    async (file: File, mode: 'new-part' | 'replace', partId?: string) => {
      setCadBusy(true);
      setStepReport([`${file.name} 처리 중… (CAD Worker)`]);
      try {
        const text = await file.text();
        const session = cadSession();
        const result = await session.importStep(text, file.name);
        const next = cloneProject(project);
        const report = applyStepImport(next, result, text, {
          mode,
          targetPartId: partId,
          fileName: file.name,
          allBodies: true,
        } as never);
        if (!report.ok) {
          setStepReport(report.warnings);
          setMessage(report.warnings[report.warnings.length - 1] ?? 'STEP Import 실패');
          return;
        }
        applyNextProject(next, project);
        meshCache.current.clear();
        setStepReport([...report.changes, ...report.warnings]);
        setMessage(`${file.name} · ${summarizeApply(report)}${report.warnings.length ? ` · 경고 ${report.warnings.length}` : ''}`);
      } catch (err) {
        setStepReport([`STEP Import 오류: ${(err as Error).message}`]);
        setMessage(`STEP Import 오류: ${(err as Error).message}`);
      } finally {
        setCadBusy(false);
      }
    },
    [applyNextProject, cadSession, project],
  );

  const exportStep = useCallback(
    async (partIds: string[] | null, mode: 'selected' | 'assembly') => {
      setCadBusy(true);
      try {
        const result = await cadSession().exportStep(project, partIds, mode);
        if (!result.ok) {
          setMessage(result.warnings[result.warnings.length - 1] ?? 'STEP Export 실패');
          return;
        }
        download(
          `${project.metadata.name.replace(/[^A-Za-z0-9._-]+/g, '_')}-${mode === 'assembly' ? 'assembly' : 'part'}.step`,
          result.text,
          'application/step',
        );
        setMessage(
          `STEP ${mode === 'assembly' ? 'Assembly' : 'Part'} Export · ${result.schema} · ${(
            result.bytes / 1024
          ).toFixed(0)} kB · Part ${result.parts.length}${
            result.excluded.length ? ` · 제외 ${result.excluded.length}` : ''
          }`,
        );
        if (result.warnings.length) setStepReport(result.warnings);
      } catch (err) {
        setMessage(`STEP Export 오류: ${(err as Error).message}`);
      } finally {
        setCadBusy(false);
      }
    },
    [cadSession, project],
  );

  const exportArchive = useCallback(async () => {
    setCadBusy(true);
    try {
      let assemblyStep: string | null = null;
      try {
        const exported = await cadSession().exportStep(project, null, 'assembly');
        assemblyStep = exported.ok ? exported.text : null;
        if (!exported.ok) setStepReport(exported.warnings);
      } catch (err) {
        setStepReport([`Assembly STEP을 만들지 못했습니다: ${(err as Error).message}`]);
      }
      const archive = writeProjectArchive({
        project,
        assemblyStep,
        customDistributions:
          project.lightSources[0]?.distribution.kind === 'custom'
            ? [{ name: 'led-distribution.csv', csv: distributionCsv(project) }]
            : [],
      });
      download(
        `${project.metadata.name.replace(/[^A-Za-z0-9._-]+/g, '_')}.luminea.zip`,
        archive.bytes,
        'application/zip',
      );
      setMessage(summarizeArchive(archive.manifest, archive.bytes.length));
    } finally {
      setCadBusy(false);
    }
  }, [cadSession, project]);

  const importArchive = useCallback(
    async (file: File) => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const result = await readProjectArchive(bytes);
        if (!result.valid) {
          setMessage(`프로젝트 아카이브 검증 실패: ${result.errors[0]}`);
          setStepReport(result.errors);
          return;
        }
        applyNextProject(result.project, project);
        meshCache.current.clear();
        setTraceRecord(null);
        setSweepRecord(null);
        setRaySelection(null);
        setObjectSelection(null);
        setStepReport(result.warnings);
        setMessage(`${file.name} · ${summarizeArchive(result.manifest, bytes.length)}`);
      } catch (err) {
        setMessage(`아카이브 불러오기 실패: ${(err as Error).message}`);
      }
    },
    [applyNextProject, project],
  );

  // --- run orchestration ---------------------------------------------------
  const runTrace = useCallback(
    async (target: RayMode, projectOverride?: ProjectFile) => {
      const activeProject = projectOverride ?? project;
      const identity = identityFor(nextRunId());
      activeRun.current = identity;
      try {
        const meshes = await importedMeshes(activeProject);
        if (target === 'distribution') {
          const job = await worker.actions.runDistribution(
            activeProject,
            { rayCount: activeProject.simulation.rayCount, seed: activeProject.simulation.randomSeed },
            identity,
            meshes,
          );
          if (activeRun.current?.runId !== identity.runId) return;
          setTraceRecord({
            identity,
            status: job.cancelled ? 'cancelled' : 'current',
            completedAt: new Date().toISOString(),
            result: job.result,
          });
          setPaths([]);
          setRaySelection(null);
          setDetectorPreview(null);
          setMessage(
            job.cancelled
              ? `취소됨 · ${job.result.summary.rays.toLocaleString()} rays 완료`
              : `${job.result.summary.rays.toLocaleString()} rays · ${job.result.summary.segments.toLocaleString()} segments · ${Math.round(
                  job.result.stats.elapsedMs,
                )} ms`,
          );
        } else if (target === 'single') {
          const job = await worker.actions.runSingle(activeProject, single, identity, meshes);
          if (activeRun.current?.runId !== identity.runId) return;
          setTraceRecord({
            identity,
            status: 'current',
            completedAt: new Date().toISOString(),
            result: job.result,
          });
          setPaths(job.paths);
          const path = job.paths[0];
          setRaySelection(path ? { rayIndex: 0, segmentIndex: 0, path, origin: 'single' } : null);
          setMessage(
            path ? `Ray #${path.id} · ${RAY_CLASSIFICATION_LABEL[path.classification]}` : '광선 없음',
          );
        } else {
          const job = await worker.actions.runFan(activeProject, fan, identity, meshes);
          if (activeRun.current?.runId !== identity.runId) return;
          setTraceRecord({
            identity,
            status: 'current',
            completedAt: new Date().toISOString(),
            result: job.result,
          });
          setPaths(job.paths);
          setRaySelection(null);
          setMessage(`${job.paths.length} fan rays · ${job.result.summary.segments.toLocaleString()} segments`);
        }
      } catch (err) {
        if (activeRun.current?.runId === identity.runId) {
          setTraceRecord({
            identity,
            status: 'failed',
            completedAt: new Date().toISOString(),
            result: traceRecord?.result as TraceResult,
          });
          setMessage((err as Error).message);
        }
      }
    },
    [project, single, fan, revision, worker.actions, traceRecord, importedMeshes],
  );

  const runSweepNow = useCallback(async () => {
    const identity = identityFor(nextRunId());
    activeRun.current = identity;
    try {
      const meshes = await importedMeshes(project);
      const job = await worker.actions.runSweep(project, sweepConfig, identity, meshes);
      if (activeRun.current?.runId !== identity.runId) return;
      setSweepRecord({
        identity,
        status: job.cancelled ? 'cancelled' : 'current',
        completedAt: new Date().toISOString(),
        result: job.sweep,
      });
      setMessage(
        job.cancelled
          ? `Sweep 취소됨 · ${job.sweep.cases.length} cases 완료`
          : `Sweep ${job.sweep.cases.length} cases · ${Math.round(job.sweep.elapsedMs)} ms${
              job.sweep.excluded.length ? ` · 유효성 미확보 ${job.sweep.excluded.length}건` : ''
            }`,
      );
    } catch (err) {
      setMessage((err as Error).message);
    }
  }, [project, sweepConfig, revision, worker.actions, importedMeshes]);

  // Fit the camera once on first paint so the model fills the viewport.
  useEffect(() => {
    const handle = window.setTimeout(() => setViewState((v) => ({ ...v, fitRequest: (v.fitRequest ?? 0) + 1 })), 350);
    return () => window.clearTimeout(handle);
  }, []);

  const runCurrent = useCallback(() => {
    if (workspace === 'sweep') void runSweepNow();
    else if (workspace === 'trace') void runTrace(mode);
    else void runTrace('distribution');
  }, [workspace, mode, runTrace, runSweepNow]);

  // --- picking -------------------------------------------------------------
  const findSegmentIndex = useCallback(
    (path: RayPath, end: { x: number; y: number; z: number } | null): number | null => {
      if (!end) return null;
      let best = -1;
      let bestD = Infinity;
      path.segments.forEach((seg, i) => {
        const d = Math.hypot(seg.end.x - end.x, seg.end.y - end.y, seg.end.z - end.z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      return bestD < 1e-3 ? best : null;
    },
    [],
  );

  const handlePick = useCallback(
    async (pick: { rayIndex: number | null; segmentIndex: number | null; object?: string } | null) => {
      if (!pick) {
        if (workspace === 'trace') setRaySelection(null);
        return;
      }
      if (pick.object && workspace === 'design') {
        if (pick.object.startsWith('detector:')) {
          setObjectSelection({ kind: 'detector', detectorId: pick.object.split(':')[1] });
        } else if (pick.object.startsWith('part:')) {
          setObjectSelection({ kind: 'part', partId: pick.object.slice('part:'.length) });
        } else {
          const kind =
            pick.object === 'lgp'
              ? 'lgp'
              : pick.object === 'led'
                ? 'led-geometry'
                : pick.object === 'reflector'
                  ? 'reflector'
                  : pick.object === 'shading'
                    ? 'shading'
                    : null;
          if (kind) setObjectSelection({ kind });
        }
        return;
      }
      if (pick.rayIndex == null) {
        setRaySelection(null);
        return;
      }
      const end =
        pick.segmentIndex != null && result?.buffer
          ? {
              x: result.buffer.positions[pick.segmentIndex * 6 + 3],
              y: result.buffer.positions[pick.segmentIndex * 6 + 4],
              z: result.buffer.positions[pick.segmentIndex * 6 + 5],
            }
          : null;
      if (mode === 'distribution' && workspace === 'trace') {
        try {
          const job = await worker.actions.runRayDetail(
            project,
            { rayCount: project.simulation.rayCount, seed: project.simulation.randomSeed },
            pick.rayIndex,
            undefined,
            await importedMeshes(project),
          );
          const path = job.paths[0];
          if (!path) return;
          setRaySelection({
            rayIndex: pick.rayIndex,
            segmentIndex: findSegmentIndex(path, end),
            path,
            origin: 'distribution',
          });
        } catch (err) {
          setMessage((err as Error).message);
        }
        return;
      }
      const path = paths.find((p) => p.id === pick.rayIndex) ?? paths[0];
      if (!path) return;
      setRaySelection({
        rayIndex: pick.rayIndex,
        segmentIndex: findSegmentIndex(path, end),
        path,
        origin: mode,
      });
    },
    [workspace, mode, project, paths, result, worker.actions, findSegmentIndex, importedMeshes],
  );

  // --- CP3/CP4 interactive detector -----------------------------------------
  /**
   * Drag lifecycle (§6.2):
   *   move   → cached heatmap/profile preview, throttled to ~60 ms
   *   commit → detector position committed; the exact cache measurement replaces
   *            the preview when the cache covers every ray, otherwise a
   *            full-resolution Worker run starts automatically when Auto Update
   *            is ON (latest request wins, the previous run is cancelled).
   */
  const cacheCoverage = (): { rays: number; total: number; ratio: number } => {
    const m = result?.measurement;
    if (!m || m.totalRays === 0) return { rays: 0, total: 0, ratio: 0 };
    return { rays: m.rays, total: m.totalRays, ratio: m.rays / m.totalRays };
  };

  const handleDetectorDrag = useCallback(
    (detectorId: string, position: number, commit: boolean) => {
      const coverage = cacheCoverage();
      if (!commit) {
        const now = performance.now();
        if (now - previewClock.current < 60) return;
        previewClock.current = now;
        setDetectorPreview({ detectorId, position, exact: coverage.ratio >= 0.999 });
        return;
      }
      previewClock.current = performance.now();
      const committed = cloneProject(project);
      const committedDetector = committed.detectors.find((d) => d.id === detectorId);
      if (committedDetector) {
        committedDetector.position = Math.round(position * 1000) / 1000;
        committedDetector.autoPosition = false;
      }
      reconcileParts(committed, project);
      setProject(committed);
      setRevision((r) => r + 1);
      if (coverage.ratio >= 0.999 && coverage.total > 0) {
        // Every traced ray is in the cache → the re-measurement IS exact.
        setDetectorPreview({ detectorId, position, exact: true });
        setMessage(
          `Detector → ${position.toFixed(2)} mm · Exact cache 재계측 (${coverage.rays.toLocaleString()}/${coverage.total.toLocaleString()} rays)`,
        );
        return;
      }
      setDetectorPreview({ detectorId, position, exact: false });
      if (autoUpdate) {
        setMessage(
          `Detector → ${position.toFixed(2)} mm · Cache ${Math.round(coverage.ratio * 100)}% (Preview) — Full-resolution 자동 재해석 시작`,
        );
        // Latest Request Wins: the worker cancels the superseded job.
        void runTrace('distribution', committed);
      } else {
        setMessage(
          `Detector → ${position.toFixed(2)} mm · Preview (cache ${Math.round(coverage.ratio * 100)}%) — Auto Update OFF, Run으로 전체 해석`,
        );
      }
    },
    [project, autoUpdate, result, runTrace],
  );

  // --- exports -------------------------------------------------------------
  const exportProject = useCallback(() => {
    download(
      `luminea-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(project, null, 2),
      'application/json',
    );
    setMessage('프로젝트 JSON을 저장했습니다.');
  }, [project]);

  const importProject = useCallback((text: string, fileName: string) => {
    const parsed = importProjectJson(text);
    if (!parsed.valid) {
      setMessage(`프로젝트 검증 실패: ${parsed.errors[0]}`);
      window.alert(`프로젝트 JSON 검증에 실패했습니다.\n\n${parsed.errors.join('\n')}`);
      return;
    }
    setProject(parsed.project);
    setRevision((r) => r + 1);
    setSweepConfigState(defaultSweepConfig(parsed.project));
    setSweepRecord(null);
    setTraceRecord(null);
    setRaySelection(null);
    setObjectSelection(null);
    setMessage(
      `${fileName} 불러오기 완료${parsed.migration.length ? ` · 마이그레이션 ${parsed.migration.length}건` : ''}${
        parsed.warnings.length ? ` · 경고 ${parsed.warnings.length}건` : ''
      }`,
    );
  }, []);

  const saveLocal = useCallback(() => {
    const res = saveSnapshot(project);
    setMessage(res.message);
  }, [project]);

  const restoreLatestLocal = useCallback(() => {
    const latest = latestSnapshot();
    if (!latest) {
      setMessage('복원할 로컬 저장본이 없습니다.');
      return;
    }
    const restored = loadSnapshot(latest.id);
    if (!restored) return;
    setProject(restored);
    setRevision((r) => r + 1);
    setSweepConfigState(defaultSweepConfig(restored));
    setRaySelection(null);
    setMessage(`로컬 저장본 복원 · ${latest.name}`);
  }, []);

  const restoreAutosave = useCallback(() => {
    const auto = loadAutosave();
    if (!auto) {
      setMessage('자동 저장본이 없습니다.');
      return;
    }
    setProject(auto.project);
    setRevision((r) => r + 1);
    setSweepConfigState(defaultSweepConfig(auto.project));
    setRaySelection(null);
    setMessage('자동 저장본을 복원했습니다.');
  }, []);

  const exportDistribution = useCallback(() => {
    downloadText(exportFileNames.distribution(), distributionCsv(project));
    setMessage('LED Distribution CSV를 저장했습니다.');
  }, [project]);

  const exportDetectorMap = useCallback(() => {
    const grid =
      result?.detection.detectors.find((g) => g.id === selectedDetectorId) ??
      result?.detection.detectors[0];
    if (!grid) {
      setMessage('Detector 데이터가 없습니다. 먼저 시뮬레이션을 실행하세요.');
      return;
    }
    downloadText(exportFileNames.detectorMap(grid.id), detectorMapCsv(grid));
    setMessage('Detector Map CSV를 저장했습니다.');
  }, [result, selectedDetectorId]);

  const exportKpi = useCallback(() => {
    if (!kpi) {
      setMessage('KPI 데이터가 없습니다.');
      return;
    }
    downloadText(exportFileNames.kpi(), kpiCsv(kpi));
    setMessage('KPI CSV를 저장했습니다.');
  }, [kpi]);

  const exportPng = useCallback(() => {
    const instance = workbenchRef.current;
    if (!instance) return;
    const dataUrl = instance.screenshot();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `luminea-viewport-${Date.now()}.png`;
    a.click();
    setMessage('3D Viewport PNG를 저장했습니다.');
  }, []);

  // --- keyboard ------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'r' || e.key === 'R') runCurrent();
      if (e.key === 'Escape') {
        setRaySelection(null);
        setObjectSelection(null);
      }
      if (e.key === '0') setView({ preset: 'iso' });
      if (e.key === '1') setView({ preset: 'top' });
      if (e.key === '2') setView({ preset: 'side' });
      if (e.key === '3') setView({ preset: 'front' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runCurrent, setView]);

  // --- derived -------------------------------------------------------------
  const legend = useMemo(() => {
    const buffer = result?.buffer ?? null;
    const stats = buffer
      ? bufferStats(buffer)
      : { maxEmission: 90, minPower: 1e-6, maxPower: 1, maxDistance: 1, sources: activeLed(project).count };
    return legendSpec(view.colorMode, stats, stats.sources);
  }, [result, view.colorMode, project]);

  const status = useMemo(() => {
    const lgp = project.geometry.lgp;
    const led = activeLed(project);
    const rays = result?.summary.rays ?? project.simulation.rayCount;
    return `LGP ${lgp.length}×${lgp.width}×${lgp.thickness} mm · n ${project.materials.lgp.refractiveIndex} · LED ×${led.count} @ ${led.pitch} mm · ${rays.toLocaleString()} rays`;
  }, [project, result]);

  const resetProject = useCallback(() => {
    const fresh = createDefaultProject();
    setProject(fresh);
    setRevision((r) => r + 1);
    setSweepConfigState(defaultSweepConfig(fresh));
    setSweepRecord(null);
    setTraceRecord(null);
    setRaySelection(null);
    setObjectSelection(null);
    setMessage('기본 데모 프로젝트로 초기화했습니다.');
  }, []);

  const importedMeshSnapshot = useMemo(
    () => Object.fromEntries(meshCache.current.entries()),
    // Rebuilt when a new tessellation is cached (cadTick).
    [cadTick],
  );

  const selectedCadFaces = useMemo(
    () =>
      objectSelection?.kind === 'part' && objectSelection.partId
        ? meshCache.current.get(
            `${objectSelection.partId}:${
              project.parts.find((p) => p.id === objectSelection.partId)?.geometryRevision ?? 0
            }`,
          )?.faceInfo ?? []
        : [],
    // cadTick refreshes the face list when the worker returns a new tessellation.
    [cadTick, objectSelection, project.parts],
  );

  const showDrawer = workspace === 'design' && objectSelection != null;
  const showInspector = workspace === 'trace' && raySelection != null;
  const hasRight = showDrawer || showInspector;

  const runLabel =
    workspace === 'sweep'
      ? 'Sweep'
      : workspace === 'trace'
        ? mode === 'single'
          ? 'Single'
          : mode === 'fan'
            ? 'Fan'
            : 'Distribution'
        : 'Distribution';

  return (
    <div className="app" data-workspace={workspace}>
      <Toolbar
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        onAbout={() => setAboutOpen(true)}
        workspace={workspace}
        setWorkspace={(id) => setWorkspace(id)}
        running={worker.running}
        progress={worker.progress ? { done: worker.progress.done, total: worker.progress.total } : null}
        runLabel={runLabel}
        onRun={runCurrent}
        onCancel={worker.actions.cancel}
        onResetProject={resetProject}
        onImportProject={importProject}
        onExportProject={exportProject}
        onExportArchive={exportArchive}
        onImportArchive={(file) => void importArchive(file)}
        onExportAssemblyStep={() => void exportStep(null, 'assembly')}
        onExportPng={exportPng}
        onExportCsv={exportKpi}
        onExportDistribution={exportDistribution}
        onExportDetector={exportDetectorMap}
        onSaveLocal={saveLocal}
        onRestoreLocal={restoreLatestLocal}
        onRestoreAutosave={restoreAutosave}
        projectName={project.metadata.name}
        stale={stale}
      />

      <main
        className={`main ws-${workspace} ${hasRight ? 'has-right' : ''} mobile-${mobilePanel}`}
        style={
          {
            '--left-w': `${leftWidth}px`,
            '--right-w': `${drawerWidth}px`,
          } as React.CSSProperties
        }
      >
        {(workspace === 'design' || workspace === 'trace') && (
          <div className="slot-left">
            {workspace === 'design' ? (
              <ObjectTree
                project={project}
                selection={objectSelection}
                onSelect={(next) => {
                  setObjectSelection(next);
                  // Mobile: after picking an object, show its property sheet.
                  if (next && window.matchMedia('(max-width: 900px)').matches) {
                    setMobilePanel('right');
                  }
                }}
                onNavigate={() => setMobilePanel('none')}
                onCreatePart={() => {
                  update((p) => void createPart(p));
                  setMessage('새 CAD Part를 추가했습니다 — Property Drawer에서 치수와 광학 속성을 지정하세요.');
                }}
                onTogglePart={(partId, enabled) => {
                  update((p) => setPartFlags(p, partId, { enabled }));
                  setMessage(`Part ${partId} Optical ${enabled ? 'ON' : 'OFF'} — 재해석이 필요합니다.`);
                }}
                onToggleVisibility={(partId, visible) => {
                  update((p) => setPartFlags(p, partId, { visible }));
                  setMessage(`Part ${partId} Viewport ${visible ? '표시' : '숨김'} (광학 계산과 독립)`);
                }}
                onApplyPreset={(id) => {
                  const before = project;
                  const next = cloneProject(project);
                  const report = applyBluPreset(next, id);
                  reconcileParts(next, before);
                  setProject(next);
                  setRevision((r) => r + 1);
                  setSweepConfigState(defaultSweepConfig(next));
                  setTraceRecord(null);
                  setDetectorPreview(null);
                  setMessage(
                    `BLU 구조 프리셋: ${report.preset.name}${report.warnings.length ? ` · 경고 ${report.warnings.length}` : ''}`,
                  );
                }}
              />
            ) : (
              <TraceSetupPanel
                project={project}
                mode={mode}
                setMode={setMode}
                single={single}
                setSingle={setSingle}
                fan={fan}
                setFan={setFan}
                update={update}
              />
            )}
          </div>
        )}

        {(workspace === 'design' || workspace === 'trace') && (
          <div
            className="panel-resizer left"
            title="패널 폭 조절"
            onPointerDown={(e) => {
              const startX = e.clientX;
              const start = leftWidth;
              const move = (ev: PointerEvent): void => {
                setLeftWidth(Math.min(420, Math.max(180, start + (ev.clientX - startX))));
              };
              const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
        )}

        <div className="slot-center">
          <div className="view-wrap" hidden={workspace === 'analysis' || workspace === 'sweep'}>
            <Viewport
              project={project}
              theme={theme}
              view={view}
              setView={setView}
              buffer={result?.buffer ?? null}
              selection={raySelection}
              legend={legend}
              onPick={(pick) => void handlePick(pick)}
              onInstance={(instance) => {
                workbenchRef.current = instance;
                // UAT harness hook (real mouse Drag on a detector plane, UAT-05).
                (window as unknown as { __lumineaWorkbench?: Workbench | null }).__lumineaWorkbench = instance;
              }}
              onDetectorDrag={handleDetectorDrag}
              importedMeshes={importedMeshSnapshot}
              nativeMeshes={nativeMeshSnapshot}
              status={status}
            />
            {workspace === 'trace' && (
              <div className="trace-summary" data-testid="trace-summary">
                {raySelection ? (
                  <>
                    <span className="ts-ray">Ray #{raySelection.rayIndex}</span>
                    <span>{RAY_CLASSIFICATION_LABEL[raySelection.path.classification]}</span>
                    <span>
                      Segment {raySelection.segmentIndex != null ? raySelection.segmentIndex : '—'} ·{' '}
                      {raySelection.path.segments.length} segments
                    </span>
                    <span>{raySelection.path.pathLength.toFixed(2)} mm</span>
                  </>
                ) : (
                  <span className="ts-empty">
                    Selected Ray / Interaction Summary — 광선을 클릭하면 Segment 단위 상세가 열립니다.
                  </span>
                )}
              </div>
            )}
          </div>

          {workspace === 'analysis' && (
            <AnalysisWorkspace
              project={project}
              result={result}
              kpi={kpi}
              resultStatus={traceStatus}
              theme={theme}
              selectedDetectorId={selectedDetectorId}
              onSelectDetector={setSelectedDetectorId}
              update={update}
              onMessage={setMessage}
              onExportDetector={exportDetectorMap}
              onExportKpi={exportKpi}
              previewGrid={previewGrid}
              previewPosition={detectorPreview?.position ?? null}
              onClearPreview={() => setDetectorPreview(null)}
              autoUpdate={autoUpdate}
              onAutoUpdate={setAutoUpdate}
              cacheRays={result?.measurement.rays ?? 0}
              cacheTotalRays={result?.measurement.totalRays ?? 0}
              previewExact={detectorPreview?.exact ?? null}
              resultRevision={traceRecord?.identity.projectRevision ?? null}
            />
          )}

          {workspace === 'sweep' && (
            <SweepWorkspace
              project={project}
              config={sweepConfig}
              setConfig={setSweepConfig}
              result={sweepResult}
              running={worker.running && worker.phase === 'sweep'}
              progress={worker.progress ? { done: worker.progress.done, total: worker.progress.total } : null}
              onRun={() => void runSweepNow()}
              onCancel={worker.actions.cancel}
              onApplyProject={(next) => {
                setProject(next);
                setRevision((r) => r + 1);
                setMessage('Sweep Case를 프로젝트에 적용했습니다 — 재해석이 필요합니다.');
              }}
              update={update}
              onMessage={setMessage}
              theme={theme}
              stale={sweepStatus === 'stale'}
            />
          )}
        </div>

        {hasRight && (
          <div
            className="panel-resizer right"
            title="패널 폭 조절"
            onPointerDown={(e) => {
              const startX = e.clientX;
              const start = drawerWidth;
              const move = (ev: PointerEvent): void => {
                setDrawerWidth(Math.min(460, Math.max(260, start - (ev.clientX - startX))));
              };
              const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
        )}

        {hasRight && (
          <div className="slot-right">
            {showDrawer && objectSelection && (
              <PropertyDrawer
                project={project}
                selection={objectSelection}
                update={update}
                onClose={() => setObjectSelection(null)}
                onSelect={setObjectSelection}
                onMessage={setMessage}
                view={view}
                setView={setView}
                cadFaces={selectedCadFaces}
                exchangeNotes={stepReport}
                stepBusy={cadBusy}
                onStepImport={(file: File, mode: 'new-part' | 'replace', partId?: string) =>
                  void importStepFile(file, mode, partId)
                }
                onStepExport={(partIds: string[] | null, mode: 'selected' | 'assembly') =>
                  void exportStep(partIds, mode)
                }
              />
            )}
            {showInspector && raySelection && (
              <RayInspectorPanel
                selection={raySelection}
                onSelectSegment={(index) =>
                  setRaySelection((prev) => (prev ? { ...prev, segmentIndex: index } : prev))
                }
                onClearSelection={() => setRaySelection(null)}
              />
            )}
          </div>
        )}

        {workspace === 'design' && !showDrawer && (
          <div className="slot-right collapsed" aria-hidden />
        )}
      </main>

      <StatusBar
        status={status}
        kpi={kpi}
        resultStatus={traceStatus}
        running={worker.running}
        message={message}
        sweep={
          workspace === 'sweep'
            ? sweepResult
              ? {
                  cases: sweepResult.cases.length,
                  excluded: sweepResult.excluded.length,
                  elapsedMs: sweepResult.elapsedMs,
                  status: sweepStatus,
                }
              : null
            : null
        }
      />

      <div className="mobile-bar" role="toolbar" aria-label="Workspace panels">
        <button
          type="button"
          className={mobilePanel === 'left' ? 'active' : ''}
          onClick={() => setMobilePanel((p) => (p === 'left' ? 'none' : 'left'))}
          data-testid="mobile-tree"
        >
          {workspace === 'trace' ? 'Ray Setup' : 'Model Tree'}
        </button>
        {hasRight && (
          <button
            type="button"
            className={mobilePanel === 'right' ? 'active' : ''}
            onClick={() => setMobilePanel((p) => (p === 'right' ? 'none' : 'right'))}
            data-testid="mobile-drawer"
          >
            {showDrawer ? 'Properties' : 'Ray Inspector'}
          </button>
        )}
      </div>

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}
