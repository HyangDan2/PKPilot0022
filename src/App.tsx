import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { BottomPanel } from './components/BottomPanel';
import { Header } from './components/Header';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { activeLed, cloneProject, createDefaultProject, parseProject } from './engine/project';
import type { ProjectFile } from './engine/project';
import type { RayPath, TraceBuffer, TraceResult } from './engine/types';
import { RAY_CLASSIFICATION_LABEL } from './engine/types';
import { bufferStats, legendSpec } from './render/colors';
import {
  DEFAULT_DISTRIBUTION,
  DEFAULT_FAN,
  DEFAULT_SINGLE,
  DEFAULT_VIEW,
  type DistributionRunConfig,
  type FanRayConfig,
  type RayMode,
  type SelectionState,
  type SingleRayConfig,
  type ThemeName,
  type ViewSettings,
} from './state/types';
import { useEngineWorker } from './state/useEngine';
import { Viewport } from './viewport/Viewport';
import type { Workbench } from './viewport/Workbench';

const THEME_KEY = 'hd2-theme';
const SIDE_KEY = 'luminea.left-panel';
const BOTTOM_KEY = 'luminea.bottom-height';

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
  const [project, setProject] = useState<ProjectFile>(() => createDefaultProject());
  const [theme, setTheme] = useState<ThemeName>(() => {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'dark' ? 'dark' : 'light';
  });
  const [view, setViewState] = useState<ViewSettings>(DEFAULT_VIEW);
  const [mode, setMode] = useState<RayMode>('distribution');
  const [single, setSingleState] = useState<SingleRayConfig>(DEFAULT_SINGLE);
  const [fan, setFanState] = useState<FanRayConfig>(DEFAULT_FAN);
  const [dist, setDistState] = useState<DistributionRunConfig>(DEFAULT_DISTRIBUTION);
  const [result, setResult] = useState<TraceResult | null>(null);
  const [paths, setPaths] = useState<RayPath[]>([]);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [leftOpen, setLeftOpen] = useState<boolean>(() => localStorage.getItem(SIDE_KEY) !== 'closed');
  const [bottomHeight, setBottomHeight] = useState<number>(() => {
    const stored = Number(localStorage.getItem(BOTTOM_KEY));
    return Number.isFinite(stored) && stored >= 120 ? stored : 208;
  });
  const workbenchRef = useRef<Workbench | null>(null);
  const runToken = useRef(0);
  const worker = useEngineWorker();

  // --- theme ---------------------------------------------------------------
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0B1020' : '#FAFAFD');
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(SIDE_KEY, leftOpen ? 'open' : 'closed');
  }, [leftOpen]);

  useEffect(() => {
    localStorage.setItem(BOTTOM_KEY, String(bottomHeight));
  }, [bottomHeight]);

  // --- state helpers -------------------------------------------------------
  const update = useCallback((fn: (draft: ProjectFile) => void) => {
    setProject((prev) => {
      const draft = cloneProject(prev);
      fn(draft);
      draft.metadata.modifiedAt = new Date().toISOString();
      return draft;
    });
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

  const setDist = useCallback((patch: Partial<DistributionRunConfig>) => {
    setDistState((prev) => ({ ...prev, ...patch }));
  }, []);

  // --- simulation orchestration -------------------------------------------
  const execute = useCallback(
    async (target: RayMode) => {
      const token = ++runToken.current;
      try {
        if (target === 'distribution') {
          const job = await worker.actions.runDistribution(project, dist);
          if (token !== runToken.current) return;
          setResult(job.result);
          setPaths([]);
          setSelection(null);
          setMessage(
            `${job.result.summary.rays.toLocaleString()} rays · ${job.result.summary.segments.toLocaleString()} segments · ${Math.round(
              job.result.stats.elapsedMs,
            )} ms`,
          );
        } else if (target === 'single') {
          const job = await worker.actions.runSingle(project, single);
          if (token !== runToken.current) return;
          setResult(job.result);
          setPaths(job.paths);
          const path = job.paths[0];
          setSelection(path ? { rayIndex: 0, segmentIndex: 0, path, origin: 'single' } : null);
          setMessage(path ? `Ray #${path.id} · ${RAY_CLASSIFICATION_LABEL[path.classification]}` : '광선 없음');
        } else {
          const job = await worker.actions.runFan(project, fan);
          if (token !== runToken.current) return;
          setResult(job.result);
          setPaths(job.paths);
          setSelection(null);
          setMessage(`${job.paths.length} fan rays · ${job.result.summary.segments.toLocaleString()} segments`);
        }
      } catch (err) {
        if (token === runToken.current) setMessage((err as Error).message);
      }
    },
    [project, dist, single, fan, worker.actions],
  );

  const autoRunRef = useRef(true);
  useEffect(() => {
    if (!autoRunRef.current) return;
    const handle = window.setTimeout(() => {
      void execute(mode);
    }, mode === 'distribution' ? 420 : 160);
    return () => window.clearTimeout(handle);
  }, [project, dist, single, fan, mode, execute]);

  // --- picking -------------------------------------------------------------
  const findSegmentIndex = useCallback(
    (path: RayPath, buffer: TraceBuffer | null, bufferIndex: number | null): number | null => {
      if (bufferIndex == null || !buffer) return null;
      const ex = buffer.positions[bufferIndex * 6 + 3];
      const ey = buffer.positions[bufferIndex * 6 + 4];
      const ez = buffer.positions[bufferIndex * 6 + 5];
      let best = -1;
      let bestD = Infinity;
      path.segments.forEach((seg, i) => {
        const d = Math.hypot(seg.end.x - ex, seg.end.y - ey, seg.end.z - ez);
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
    async (rayIndex: number | null, segmentIndex: number | null) => {
      if (rayIndex == null) {
        setSelection(null);
        return;
      }
      if (mode === 'distribution') {
        try {
          const job = await worker.actions.runRayDetail(project, dist, rayIndex);
          const path = job.paths[0];
          if (!path) return;
          setSelection({
            rayIndex,
            segmentIndex: findSegmentIndex(path, result?.buffer ?? null, segmentIndex),
            path,
            origin: 'distribution',
          });
        } catch (err) {
          setMessage((err as Error).message);
        }
        return;
      }
      const path = paths.find((p) => p.id === rayIndex) ?? paths[0];
      if (!path) return;
      setSelection({
        rayIndex,
        segmentIndex: findSegmentIndex(path, result?.buffer ?? null, segmentIndex),
        path,
        origin: mode,
      });
    },
    [mode, dist, project, paths, result, worker.actions, findSegmentIndex],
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
    const { project: parsed, validation } = parseProject(text);
    if (!validation.valid) {
      setMessage(`프로젝트 검증 실패: ${validation.errors[0]}`);
      window.alert(`프로젝트 JSON 검증에 실패했습니다.\n\n${validation.errors.join('\n')}`);
      return;
    }
    setProject(parsed);
    setSelection(null);
    setMessage(`${fileName} 불러오기 완료`);
  }, []);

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

  const exportCsv = useCallback(() => {
    if (!result) return;
    const rows: Array<[string, string]> = [
      ['initial_power_W', result.energy.initial.toFixed(6)],
      ['coupled_power_W', result.energy.coupledPower.toFixed(6)],
      ['coupling_efficiency', (result.energy.coupledPower / Math.max(1e-12, result.energy.initial)).toFixed(6)],
      ['top_leakage_W', result.energy.topLeakage.toFixed(6)],
      ['bottom_leakage_W', result.energy.bottomLeakage.toFixed(6)],
      ['side_leakage_W', result.energy.sideLeakage.toFixed(6)],
      ['absorbed_W', result.energy.absorbed.toFixed(6)],
      ['terminated_W', result.energy.terminated.toFixed(6)],
      ['residual_W', result.energy.residual.toFixed(9)],
      ['balance_error', result.energy.relativeError.toExponential(6)],
      ['rays', String(result.summary.rays)],
      ['segments', String(result.summary.segments)],
      ['elapsed_ms', result.stats.elapsedMs.toFixed(1)],
      ...Object.entries(result.summary.byClassification).map(
        ([k, v]) => [`rays_${k}`, String(v)] as [string, string],
      ),
    ];
    download(
      `luminea-energy-${Date.now()}.csv`,
      `metric,value\n${rows.map(([k, v]) => `${k},${v}`).join('\n')}\n`,
      'text/csv',
    );
    setMessage('KPI·에너지 CSV를 저장했습니다.');
  }, [result]);

  // --- keyboard ------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'r' || e.key === 'R') void execute(mode);
      if (e.key === 'Escape') setSelection(null);
      if (e.key === '0') setView({ preset: 'iso' });
      if (e.key === '1') setView({ preset: 'top' });
      if (e.key === '2') setView({ preset: 'side' });
      if (e.key === '3') setView({ preset: 'front' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [execute, mode, setView]);

  // --- derived -------------------------------------------------------------
  const legend = useMemo(() => {
    const buffer = result?.buffer ?? null;
    const stats = buffer ? bufferStats(buffer) : { maxEmission: 90, minPower: 1e-6, maxPower: 1, maxDistance: 1, sources: activeLed(project).count };
    return legendSpec(view.colorMode, stats, stats.sources);
  }, [result, view.colorMode, project]);

  const status = useMemo(() => {
    const lgp = project.geometry.lgp;
    const led = activeLed(project);
    const rays = result?.summary.rays ?? project.simulation.rayCount;
    return `LGP ${lgp.length}×${lgp.width}×${lgp.thickness} mm · n ${project.materials.lgp.refractiveIndex} · LED ×${led.count} @ ${led.pitch} mm · ${rays.toLocaleString()} rays`;
  }, [project, result]);

  const selectionSummary = selection
    ? `Ray #${selection.rayIndex} · ${RAY_CLASSIFICATION_LABEL[selection.path.classification]} · ${
        selection.segmentIndex != null ? `segment ${selection.segmentIndex}` : 'segment —'
      }`
    : null;

  const resetProject = useCallback(() => {
    setProject(createDefaultProject());
    setSelection(null);
    setMessage('기본 데모 프로젝트로 초기화했습니다.');
  }, []);

  return (
    <div className="app">
      <Header
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        onAbout={() => setAboutOpen(true)}
        view={view}
        setView={setView}
        running={worker.running}
        onRun={() => void execute(mode)}
        onCancel={worker.actions.cancel}
        onResetProject={resetProject}
        onImportProject={importProject}
        onExportProject={exportProject}
        onExportPng={exportPng}
        onExportCsv={exportCsv}
        projectName={project.metadata.name}
      />

      <div
        className={`workspace ${leftOpen ? '' : 'left-closed'}`}
        style={{ '--bottom-h': `${bottomHeight}px` } as React.CSSProperties}
      >
        {leftOpen ? (
          <LeftPanel project={project} update={update} disabled={false} onCollapse={() => setLeftOpen(false)} />
        ) : (
          <div className="panel panel-left collapsed">
            <button type="button" className="expand-btn" onClick={() => setLeftOpen(true)} title="패널 열기">
              ⟩
            </button>
          </div>
        )}

        <main className="center">
          <Viewport
            project={project}
            theme={theme}
            view={view}
            setView={setView}
            buffer={result?.buffer ?? null}
            selection={selection}
            legend={legend}
            onPick={(r, s) => void handlePick(r, s)}
            onInstance={(instance) => {
              workbenchRef.current = instance;
            }}
            status={status}
          />
        </main>

        <RightPanel
          result={result}
          selection={selection}
          onSelectSegment={(index) =>
            setSelection((prev) => (prev ? { ...prev, segmentIndex: index } : prev))
          }
          onClearSelection={() => setSelection(null)}
          running={worker.running}
        />

        <div className="bottom-resizer">
          <span
            onPointerDown={(e) => {
              const startY = e.clientY;
              const start = bottomHeight;
              const move = (ev: PointerEvent): void => {
                const next = Math.min(520, Math.max(140, start - (ev.clientY - startY)));
                setBottomHeight(next);
              };
              const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
            title="하단 패널 높이 조절"
          />
        </div>

        <BottomPanel
          mode={mode}
          setMode={setMode}
          project={project}
          update={update}
          single={single}
          setSingle={setSingle}
          fan={fan}
          setFan={setFan}
          dist={dist}
          setDist={setDist}
          running={worker.running}
          progress={worker.progress ? { done: worker.progress.done, total: worker.progress.total } : null}
          onRun={() => void execute(mode)}
          onCancel={worker.actions.cancel}
          lastMessage={message}
          selectionSummary={selectionSummary}
        />
      </div>

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}
