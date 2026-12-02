import { useEffect, useRef } from 'react';
import type { ProjectFile } from '../engine/project';
import type { RayPath, TraceBuffer } from '../engine/types';
import { RAY_COLOR_MODES, RAY_COLOR_MODE_LABEL, type LegendSpec } from '../render/colors';
import { Legend } from '../components/Legend';
import type { ThemeName, ViewSettings } from '../state/types';
import { Workbench } from './Workbench';

interface ViewportProps {
  project: ProjectFile;
  theme: ThemeName;
  view: ViewSettings;
  setView: (patch: Partial<ViewSettings>) => void;
  buffer: TraceBuffer | null;
  selection: { path: RayPath; segmentIndex: number | null } | null;
  legend: LegendSpec;
  onPick: (rayIndex: number | null, segmentIndex: number | null) => void;
  onInstance: (instance: Workbench | null) => void;
  status: string;
}

const PRESETS: Array<{ value: ViewSettings['preset']; label: string }> = [
  { value: 'iso', label: 'Iso' },
  { value: 'top', label: 'Top' },
  { value: 'side', label: 'Side' },
  { value: 'front', label: 'Front' },
];

export function Viewport({
  project,
  theme,
  view,
  setView,
  buffer,
  selection,
  legend,
  onPick,
  onInstance,
  status,
}: ViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const workbenchRef = useRef<Workbench | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    if (!hostRef.current) return;
    const workbench = new Workbench(hostRef.current, theme, project, view);
    workbenchRef.current = workbench;
    workbench.onPick((pick) => {
      if (!pick) pickRef.current(null, null);
      else pickRef.current(pick.rayIndex, pick.segmentIndex);
    });
    onInstance(workbench);
    return () => {
      onInstance(null);
      workbench.dispose();
      workbenchRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    workbenchRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    workbenchRef.current?.setProject(project);
  }, [project]);

  useEffect(() => {
    workbenchRef.current?.setView(view);
  }, [view]);

  useEffect(() => {
    workbenchRef.current?.setRays(buffer);
  }, [buffer]);

  useEffect(() => {
    workbenchRef.current?.setSelection(selection?.path ?? null, selection?.segmentIndex ?? null);
  }, [selection]);

  return (
    <div className="viewport-wrap">
      <div className="viewport-host" ref={hostRef} />

      <div className="vp-toolbar">
        <div className="vp-group">
          <div className="vp-seg">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                className={`vp-btn ${view.preset === p.value ? 'active' : ''}`}
                onClick={() => setView({ preset: p.value })}
                title={`${p.label} view`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="vp-seg">
            <button
              type="button"
              className={`vp-btn ${view.projection === 'perspective' ? 'active' : ''}`}
              onClick={() => setView({ projection: 'perspective' })}
              title="Perspective projection"
            >
              Persp
            </button>
            <button
              type="button"
              className={`vp-btn ${view.projection === 'orthographic' ? 'active' : ''}`}
              onClick={() => setView({ projection: 'orthographic' })}
              title="Orthographic projection"
            >
              Ortho
            </button>
          </div>
          <div className="vp-seg">
            <button
              type="button"
              className={`vp-btn ${view.showGrid ? 'active' : ''}`}
              onClick={() => setView({ showGrid: !view.showGrid })}
              title="Grid"
            >
              Grid
            </button>
            <button
              type="button"
              className={`vp-btn ${view.showAxes ? 'active' : ''}`}
              onClick={() => setView({ showAxes: !view.showAxes })}
              title="Axes"
            >
              Axes
            </button>
            <button
              type="button"
              className={`vp-btn ${view.showRays ? 'active' : ''}`}
              onClick={() => setView({ showRays: !view.showRays })}
              title="Ray visibility"
            >
              Rays
            </button>
            <button
              type="button"
              className={`vp-btn ${view.showReflector ? 'active' : ''}`}
              onClick={() => setView({ showReflector: !view.showReflector })}
              title="Reflector visibility"
            >
              Refl
            </button>
            <button
              type="button"
              className={`vp-btn ${view.showLgp ? 'active' : ''}`}
              onClick={() => setView({ showLgp: !view.showLgp })}
              title="LGP transparency / visibility"
            >
              LGP
            </button>
            <button
              type="button"
              className={`vp-btn ${view.showDetectors ? 'active' : ''}`}
              onClick={() => setView({ showDetectors: !view.showDetectors })}
              title="Detector visibility"
              data-testid="toggle-detectors"
            >
              Det
            </button>
          </div>
          <div className="vp-seg">
            <button
              type="button"
              className={`vp-btn ${view.sectionEnabled ? 'active' : ''}`}
              onClick={() => setView({ sectionEnabled: !view.sectionEnabled })}
              title="Section / clipping view (X plane)"
              data-testid="section-toggle"
            >
              Section
            </button>
            {view.sectionEnabled && (
              <label className="vp-section" title="Clipping plane X">
                <input
                  type="range"
                  min={0}
                  max={project.geometry.lgp.length}
                  step={0.25}
                  value={Math.min(project.geometry.lgp.length, view.sectionX)}
                  onChange={(e) => setView({ sectionX: Number(e.target.value) })}
                  data-testid="section-slider"
                />
                <em>{view.sectionX.toFixed(1)}</em>
              </label>
            )}
          </div>
          <button
            type="button"
            className="vp-btn"
            onClick={() => setView({ fitRequest: (view.fitRequest ?? 0) + 1 })}
            title="Fit to geometry"
          >
            Fit
          </button>
        </div>

        <div className="vp-group vp-sliders">
          <label className="vp-slider" title="LGP 투명도">
            <span>LGP</span>
            <input
              type="range"
              min={0}
              max={0.6}
              step={0.01}
              value={view.lgpOpacity}
              onChange={(e) => setView({ lgpOpacity: Number(e.target.value) })}
            />
          </label>
          <label className="vp-slider" title="광선 투명도">
            <span>Ray</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={view.rayOpacity}
              onChange={(e) => setView({ rayOpacity: Number(e.target.value) })}
            />
          </label>
          <label className="vp-slider wide" title="렌더링할 광선 수 (연산 광선과 분리)">
            <span>표시</span>
            <input
              type="range"
              min={20}
              max={10000}
              step={10}
              value={Math.min(10000, view.displayRays)}
              onChange={(e) => setView({ displayRays: Number(e.target.value) })}
            />
            <em>{view.displayRays.toLocaleString()}</em>
          </label>
          <select
            className="vp-select"
            value={view.colorMode}
            aria-label="광선 색상 모드"
            onChange={(e) => setView({ colorMode: e.target.value as ViewSettings['colorMode'] })}
            data-testid="color-mode"
          >
            {RAY_COLOR_MODES.map((m) => (
              <option key={m} value={m}>
                {RAY_COLOR_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="vp-chip">{status}</div>
      <div className="vp-hint">드래그 회전 · 휠 줌 · 우클릭 팬 · 광선 클릭 선택</div>
      <div className="vp-legend">
        <Legend spec={legend} />
      </div>
    </div>
  );
}
