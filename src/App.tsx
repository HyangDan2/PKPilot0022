import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { AnalysisPanel } from './components/AnalysisPanel';
import { BottomPanel, type BottomTab } from './components/BottomPanel';
import { Header } from './components/Header';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { SweepPanel } from './components/SweepPanel';
import { computeKpi } from './engine/analysis';
import { activeLed, cloneProject, createDefaultProject } from './engine/project';
import type { ProjectFile } from './engine/project';
import { defaultSweepConfig } from './engine/sweep';
import type { SweepConfig, SweepResult } from './engine/sweep';
import type { RayPath, TraceBuffer, TraceResult } from './engine/types';
import { RAY_CLASSIFICATION_LABEL } from './engine/types';
import { detectorMapCsv, distributionCsv, downloadText, exportFileNames, kpiCsv } from './state/exports';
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
const LEFT_W_KEY = 'luminea.left-width';
const TAB_KEY = 'luminea.bottom-tab';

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
  const [project, setProject] = useState<ProjectFile>(() => loadAutosave()?.project ?? createDefaultProject());
  const [theme, setTheme] = useState<ThemeName>(() => {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'dark' ? 'dark' : 'light';
  });
  const [view, setViewState] = useState<ViewSettings>(DEFAULT_VIEW);
  const [mode, setMode] = useState<RayMode>('distribution');
  const [single, setSingleState] = useState<SingleRayConfig>(DEFAULT_SINGLE);
  const [fan, setFanState] = useState<FanRayConfig>(DEFAULT_FAN);
  const [result, setResult] = useState<TraceResult | null>(null);
  const [paths, setPaths] = useState<RayPath[]>([]);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [leftOpen, setLeftOpen] = useState<boolean>(() => localStorage.getItem(SIDE_KEY) !== 'closed');
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(LEFT_W_KEY));
    return Number.isFinite(stored) && stored >= 220 ? stored : 296;
  });
  const [bottomHeight, setBottomHeight] = useState<number>(() => {
    const stored = Number(localStorage.getItem(BOTTOM_KEY));
    return Number.isFinite(stored) && stored >= 120 ? stored : 300;
  });
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomTab, setBottomTabState] = useState<BottomTab>(() => {
    const stored = localStorage.getItem(TAB_KEY);
    return stored === 'analysis' || stored === 'sweep' ? stored : 'rays';
  });
  const [selectedDetectorId, setSelectedDetectorId] = useState('det-primary');
  const [sweepConfig, setSweepConfigState] = useState<SweepConfig>(() => defaultSweepConfig(project));
  const [sweepResult, setSweepResult] = useState<SweepResult | null>(null);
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

  useEffect(() => {
    localStorage.setItem(LEFT_W_KEY, String(leftWidth));
  }, [leftWidth]);

  useEffect(() => {
    localStorage.setItem(TAB_KEY, bottomTab);
  }, [bottomTab]);

  // Local autosave (WO-09): debounced, validated on restore.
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

  const setBottomTab = useCallback((tab: BottomTab) => {
    setBottomTabState(tab);
    setBottomOpen(true);
    if (tab !== 'rays') setBottomHeight((h) => Math.max(h, 380));
  }, []);

  const setSweepConfig = useCallback((patch: Partial<SweepConfig>) => {
    setSweepConfigState((prev) => ({ ...prev, ...patch }));
  }, []);

  const kpi = useMemo(() => (result ? computeKpi(result, project) : null), [result, project]);

  // --- simulation orchestration -------------------------------------------
  const execute = useCallback(
    async (target: RayMode) => {
      const token = ++runToken.current;
      try {
        if (target === 'distribution') {
          const job = await worker.actions.runDistribution(project, {
            rayCount: project.simulation.rayCount,
            seed: project.simulation.randomSeed,
          });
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
    [project, single, fan, worker.actions],
  );

  const autoRunRef = useRef(true);
  useEffect(() => {
    if (!autoRunRef.current) return;
    const handle = window.setTimeout(() => {
      void execute(mode);
    }, mode === 'distribution' ? 420 : 160);
    return () => window.clearTimeout(handle);
  }, [project, single, fan, mode, execute]);

  const runSweepNow = useCallback(async () => {
    setBottomTab('sweep');
    try {
      const job = await worker.actions.runSweep(project, sweepConfig);
      setSweepResult(job.sweep);
      setMessage(
        job.cancelled
          ? `Sweep 취소됨 · ${job.sweep.cases.length} cases 완료`
          : `Sweep ${job.sweep.cases.length} cases · ${Math.round(job.sweep.elapsedMs)} ms`,
      );
    } catch (err) {
      setMessage((err as Error).message);
    }
  }, [project, sweepConfig, worker.actions, setBottomTab]);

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
          const job = await worker.actions.runRayDetail(
            project,
            { rayCount: project.simulation.rayCount, seed: project.simulation.randomSeed },
            rayIndex,
          );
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
    [mode, project, paths, result, worker.actions, findSegmentIndex],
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
    setSweepConfigState(defaultSweepConfig(parsed.project));
    setSweepResult(null);
    setSelection(null);
    setMessage(`${fileName} 불러오기 완료${parsed.warnings.length ? ` · 경고 ${parsed.warnings.length}건` : ''}`);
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
    setSweepConfigState(defaultSweepConfig(restored));
    setSelection(null);
    setMessage(`로컬 저장본 복원 · ${latest.name}`);
  }, []);

  const restoreAutosave = useCallback(() => {
    const auto = loadAutosave();
    if (!auto) {
      setMessage('자동 저장본이 없습니다.');
      return;
    }
    setProject(auto.project);
    setSweepConfigState(defaultSweepConfig(auto.project));
    setSelection(null);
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
    const fresh = createDefaultProject();
    setProject(fresh);
    setSweepConfigState(defaultSweepConfig(fresh));
    setSweepResult(null);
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
        onExportCsv={exportKpi}
        onExportDistribution={exportDistribution}
        onExportDetector={exportDetectorMap}
        onSaveLocal={saveLocal}
        onRestoreLocal={restoreLatestLocal}
        onRestoreAutosave={restoreAutosave}
        projectName={project.metadata.name}
      />

      <div
        className={`workspace ${leftOpen ? '' : 'left-closed'}`}
        style={{ '--bottom-h': `${bottomOpen ? bottomHeight : 38}px`, '--left-w': `${leftWidth}px` } as React.CSSProperties}
      >
        {leftOpen ? (
          <LeftPanel
            project={project}
            update={update}
            disabled={false}
            onCollapse={() => setLeftOpen(false)}
            selectedDetectorId={selectedDetectorId}
            onSelectDetector={setSelectedDetectorId}
          />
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
          kpi={kpi}
          selection={selection}
          onSelectSegment={(index) =>
            setSelection((prev) => (prev ? { ...prev, segmentIndex: index } : prev))
          }
          onClearSelection={() => setSelection(null)}
          running={worker.running}
        />

        {leftOpen && (
          <div
            className="left-resizer"
            title="좌측 패널 폭 조절"
            onPointerDown={(e) => {
              const startX = e.clientX;
              const start = leftWidth;
              const move = (ev: PointerEvent): void => {
                setLeftWidth(Math.min(560, Math.max(220, start + (ev.clientX - startX))));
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

        <div className="bottom-resizer" style={bottomOpen ? undefined : { opacity: 0.45 }}>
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
          tab={bottomTab}
          setTab={setBottomTab}
          analysisNode={
            <AnalysisPanel
              project={project}
              result={result}
              kpi={kpi}
              selectedDetectorId={selectedDetectorId}
              onSelectDetector={setSelectedDetectorId}
              update={update}
              theme={theme}
              onMessage={setMessage}
            />
          }
          sweepNode={
            <SweepPanel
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
                setBottomTab('rays');
              }}
              update={update}
              onMessage={setMessage}
              theme={theme}
            />
          }
          collapsed={!bottomOpen}
          onCollapse={() => setBottomOpen((v) => !v)}
          mode={mode}
          setMode={setMode}
          project={project}
          update={update}
          single={single}
          setSingle={setSingle}
          fan={fan}
          setFan={setFan}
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
