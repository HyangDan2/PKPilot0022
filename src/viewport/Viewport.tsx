import { useEffect, useRef, useState } from 'react';
import type { ProjectFile } from '../engine/project';
import type { RayPath, TraceBuffer } from '../engine/types';
import type { ImportedMeshData } from '../engine/cad/imported';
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
  onPick: (pick: { rayIndex: number | null; segmentIndex: number | null; object?: string } | null) => void;
  onInstance: (instance: Workbench | null) => void;
  /** CP3 — detector drag: preview while moving, commit on release. */
  onDetectorDrag?: (detectorId: string, position: number, commit: boolean) => void;
  /** CP4/CP5 — imported CAD Body tessellation (world space). */
  importedMeshes?: Record<string, ImportedMeshData | undefined>;
  /** CP1 — native Part tessellation from the CAD Kernel (world space). */
  nativeMeshes?: Record<string, ImportedMeshData | undefined>;
  status: string;
}

const VIEW_PRESETS: Array<{ value: ViewSettings['preset']; label: string }> = [
  { value: 'iso', label: 'Iso' },
  { value: 'top', label: 'Top' },
  { value: 'side', label: 'Side' },
  { value: 'front', label: 'Front' },
];

/**
 * 3D viewport with its own toolbar (WO-R1-RC2 WP-03 §3.4). Every view control
 * lives here, never in the main toolbar: projection, presets, fit, section,
 * ray visibility, transparency and ray colouring.
 */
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
  onDetectorDrag,
  importedMeshes,
  nativeMeshes,
  status,
}: ViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const workbenchRef = useRef<Workbench | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const detectorDragRef = useRef(onDetectorDrag);
  detectorDragRef.current = onDetectorDrag;
  const [objectsOpen, setObjectsOpen] = useState(false);

  useEffect(() => {
    if (!hostRef.current) return;
    const workbench = new Workbench(hostRef.current, theme, project, view);
    workbenchRef.current = workbench;
    workbench.onPick((pick) => {
      if (!pick) pickRef.current(null);
      else pickRef.current(pick);
    });
    workbench.setDetectorDragHandler((id, position, commit) => {
      detectorDragRef.current?.(id, position, commit);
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
    if (importedMeshes) workbenchRef.current?.setImportedMeshes(importedMeshes);
  }, [importedMeshes]);

  useEffect(() => {
    if (nativeMeshes) workbenchRef.current?.setNativeMeshes(nativeMeshes);
  }, [nativeMeshes]);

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

      <div className="vp-toolbar" data-testid="viewport-toolbar">
        <div className="vp-group">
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
            {VIEW_PRESETS.map((p) => (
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
            <button
              type="button"
              className="vp-btn"
              onClick={() => setView({ fitRequest: (view.fitRequest ?? 0) + 1 })}
              title="Fit to geometry"
            >
              Fit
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
          <div className="vp-seg">
            <button
              type="button"
              className={`vp-btn ${view.showRays ? 'active' : ''}`}
              onClick={() => setView({ showRays: !view.showRays })}
              title="Ray visibility"
              data-testid="toggle-rays"
            >
              Rays
            </button>
            <button
              type="button"
              className={`vp-btn ${objectsOpen ? 'active' : ''}`}
              onClick={() => setObjectsOpen((v) => !v)}
              aria-expanded={objectsOpen}
              title="Object visibility"
            >
              Objects ▾
            </button>
          </div>
        </div>

        <div className="vp-group vp-sliders">
          <label className="vp-slider" title="Object transparency (LGP)">
            <span>Transp.</span>
            <input
              type="range"
              min={0}
              max={0.6}
              step={0.01}
              value={view.lgpOpacity}
              onChange={(e) => setView({ lgpOpacity: Number(e.target.value) })}
            />
          </label>
          <label className="vp-slider" title="Ray opacity">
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
            aria-label="Ray colouring"
            title="Ray colouring"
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

        {objectsOpen && (
          <div className="vp-pop" role="menu">
            {(
              [
                ['showLgp', 'LGP'],
                ['showReflector', 'Reflector'],
                ['showShading', 'Shading'],
                ['showDetectors', 'Detectors'],
                ['showGuards', 'Guards / Parts'],
                ['showGrid', 'Grid'],
                ['showAxes', 'Axes'],
                ['showLabels', 'Labels'],
              ] as Array<[keyof ViewSettings, string]>
            ).map(([key, label]) => (
              <button
                key={String(key)}
                type="button"
                className={`vp-pop-item ${view[key] ? 'on' : ''}`}
                onClick={() => setView({ [key]: !view[key] } as Partial<ViewSettings>)}
                data-testid={key === 'showDetectors' ? 'toggle-detectors' : undefined}
              >
                <span className="vp-check">{view[key] ? '✓' : ''}</span>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="vp-chip">{status}</div>
      <div className="vp-hint">
        드래그 회전 · 휠 줌 · 우클릭 팬 · 광선/객체 클릭 선택 · Detector 면을 드래그하면 위치가 이동합니다
      </div>
      <div className="vp-legend">
        <Legend spec={legend} />
      </div>
    </div>
  );
}
