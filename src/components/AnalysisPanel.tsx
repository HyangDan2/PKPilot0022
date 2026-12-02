import { useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import {
  angularHistogram,
  cellDensities,
  profileAlongU,
  profileAlongV,
  xScanSeries,
} from '../engine/analysis';
import type { KpiReport } from '../engine/analysis';
import type { DetectorGrid } from '../engine/detector';
import { RAY_CLASSIFICATION_LABEL, RAY_CLASSIFICATIONS } from '../engine/types';
import type { ProjectFile } from '../engine/project';
import type { TraceResult } from '../engine/types';
import {
  canvasToPng,
  detectorMapCsv,
  downloadText,
  exportFileNames,
  kpiCsv,
  lineProfileCsv,
  svgToPng,
} from '../state/exports';
import { BarChart, DetectorHeatmap, LineChart } from './charts';
import type { BarItem } from './charts';
import { Field, NumberInput, Toggle } from './controls';

interface AnalysisPanelProps {
  project: ProjectFile;
  result: TraceResult | null;
  kpi: KpiReport | null;
  selectedDetectorId: string;
  onSelectDetector: (id: string) => void;
  update: (fn: (draft: ProjectFile) => void) => void;
  theme: 'light' | 'dark';
  onMessage: (text: string) => void;
}

const power = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0 W';
  if (Math.abs(v) < 0.001) return `${v.toExponential(2)} W`;
  return `${v.toFixed(4)} W`;
};

const density = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  return v.toExponential(3);
};

function ExportSvgButton({
  container,
  name,
  onMessage,
}: {
  container: RefObject<HTMLDivElement>;
  name: string;
  onMessage: (text: string) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="ghost-btn tiny"
      title="PNG로 내보내기"
      onClick={async () => {
        const svg = container.current?.querySelector('svg');
        if (!svg) return;
        await svgToPng(svg, `${name}-${Date.now()}.png`);
        onMessage(`${name} PNG를 저장했습니다.`);
      }}
    >
      PNG
    </button>
  );
}

export function AnalysisPanel({
  project,
  result,
  kpi,
  selectedDetectorId,
  onSelectDetector,
  update,
  theme,
  onMessage,
}: AnalysisPanelProps) {
  const heatmapBox = useRef<HTMLDivElement>(null);
  const pitchBox = useRef<HTMLDivElement>(null);
  const thicknessBox = useRef<HTMLDivElement>(null);
  const angularBox = useRef<HTMLDivElement>(null);
  const xUniformBox = useRef<HTMLDivElement>(null);
  const xPowerBox = useRef<HTMLDivElement>(null);
  const energyBox = useRef<HTMLDivElement>(null);
  const classBox = useRef<HTMLDivElement>(null);

  const detection = result?.detection ?? null;
  const grids = detection?.detectors ?? [];
  const grid: DetectorGrid | null =
    grids.find((g) => g.id === selectedDetectorId) ?? grids.find((g) => g.id === 'det-primary') ?? grids[0] ?? null;

  const series = useMemo(() => (detection ? xScanSeries(detection, project) : []), [detection, project]);
  const pitch = useMemo(() => (grid ? profileAlongU(grid) : null), [grid]);
  const thickness = useMemo(() => (grid ? profileAlongV(grid) : null), [grid]);
  const angular = useMemo(() => (result ? angularHistogram(result) : null), [result]);

  const colors = useMemo(
    () => ({
      accent: theme === 'dark' ? '#a78bfa' : '#7c4dff',
      accent2: theme === 'dark' ? '#38bdf8' : '#0284c7',
      accent3: theme === 'dark' ? '#4ade80' : '#15803d',
      warn: theme === 'dark' ? '#fbbf24' : '#b45309',
      dim: theme === 'dark' ? '#6b7280' : '#9ca3af',
    }),
    [theme],
  );

  const range = grid?.colorRange ?? null;

  const setRange = (patch: { min?: number; max?: number } | null) => {
    if (!grid) return;
    update((draft) => {
      const target = draft.detectors.find((d) => d.id === grid.id);
      if (!target) return;
      if (patch === null) {
        target.colorRange = null;
        return;
      }
      const base = target.colorRange ?? { min: 0, max: Math.max(densityMax(grid), 1e-6) };
      target.colorRange = { ...base, ...patch };
    });
  };

  const threshold = project.analysis.uniformityThreshold;

  return (
    <div className="analysis-panel" data-testid="analysis-panel">
      <div className="analysis-side">
        <div className="analysis-head">
          <span className="subhead">Optical Analysis</span>
          <span className="mini-note">W · W/mm² · 비휘도</span>
        </div>

        {detection && grids.length > 0 ? (
          <div className="detector-tabs" role="tablist" aria-label="Detector 선택">
            {grids.map((g) => (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={g.id === grid?.id}
                className={`detector-tab ${g.id === grid?.id ? 'active' : ''}`}
                onClick={() => onSelectDetector(g.id)}
                data-testid={`detector-tab-${g.id}`}
              >
                {g.type}
                <em>{g.id === 'det-primary' ? 'PRIMARY' : g.name}</em>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-note">시뮬레이션을 실행하면 Detector 데이터가 생성됩니다.</div>
        )}

        {kpi && (
          <div className="analysis-kpi" data-testid="analysis-kpi">
            <div className="akpi-row">
              <span>Coupling efficiency</span>
              <strong>{(kpi.couplingEfficiency * 100).toFixed(2)} %</strong>
            </div>
            <div className="akpi-row">
              <span>· Direct / Reflector</span>
              <strong>
                {(kpi.directCoupledPower).toFixed(3)} / {(kpi.reflectorCoupledPower).toFixed(3)} W
              </strong>
            </div>
            <div className="akpi-row">
              <span>Guided power @ detector</span>
              <strong>{power(kpi.guidedPower)}</strong>
            </div>
            <div className="akpi-row">
              <span>Detector power density</span>
              <strong>{density(kpi.guidedPowerDensity)} W/mm²</strong>
            </div>
            <div className="akpi-row">
              <span>Uniformity (min/max) @ ROI end</span>
              <strong>{kpi.uniformity ? kpi.uniformity.uniformity.toFixed(4) : '—'}</strong>
            </div>
            <div className="akpi-row sub">
              <span>CV · Hot spot</span>
              <strong>
                {kpi.uniformity ? `${kpi.uniformity.cv.toFixed(3)} · ${kpi.uniformity.hotSpot.toFixed(2)}` : '—'}
              </strong>
            </div>
            <div className="akpi-row">
              <span>Optical mixing distance</span>
              <strong data-testid="mixing-distance">
                {kpi.mixing.distanceMm == null
                  ? `미달 (${kpi.mixing.threshold.toFixed(2)} @ ${kpi.mixing.stations} stations)`
                  : `${kpi.mixing.distanceMm.toFixed(2)} mm`}
              </strong>
            </div>
            <div className="akpi-row sub">
              <span>Threshold · noise</span>
              <strong>
                U ≥ {kpi.mixing.threshold.toFixed(2)} · ±{(kpi.mixing.noiseRel * 100).toFixed(1)} %
              </strong>
            </div>
            <div className="akpi-row">
              <span>Top / Bottom / Side leakage</span>
              <strong>
                {((kpi.leakage.top / Math.max(1e-12, kpi.initialPower)) * 100).toFixed(2)} /{' '}
                {((kpi.leakage.bottom / Math.max(1e-12, kpi.initialPower)) * 100).toFixed(2)} /{' '}
                {((kpi.leakage.side / Math.max(1e-12, kpi.initialPower)) * 100).toFixed(2)} %
              </strong>
            </div>
            <div className="akpi-row">
              <span>Absorbed / Residual</span>
              <strong>
                {power(kpi.absorbed)} / {power(kpi.residual)}
              </strong>
            </div>
            <div className={`akpi-row balance ${Math.abs(kpi.energyBalanceRelError) < 1e-6 ? 'ok' : ''}`}>
              <span>Energy balance error</span>
              <strong>{(kpi.energyBalanceRelError * 100).toExponential(2)} %</strong>
            </div>
            <div className="mini-note basis">
              Uniformity basis — ROI X {kpi.roi.x0}–{kpi.roi.x1} mm · station X{' '}
              {kpi.uniformityStationX == null ? '—' : kpi.uniformityStationX.toFixed(1)} mm · {kpi.uniformityBins ?? '—'} Y bins ·{' '}
              {kpi.rayCount.toLocaleString()} rays · {kpi.uniformity?.cells ?? 0} cells · noise ±
              {kpi.uniformity ? (kpi.uniformity.relNoise * 100).toFixed(1) : '—'} %
            </div>
          </div>
        )}

        {grid && (
          <div className="analysis-controls">
            <div className="analysis-controls-head">
              <span className="subhead">Heatmap colour range</span>
              <Toggle
                label="Fixed range"
                checked={range != null}
                onChange={(v) => setRange(v ? { min: range?.min ?? 0, max: range?.max ?? densityMax(grid) } : null)}
              />
            </div>
            {range != null && (
              <div className="field-grid">
                <Field label="Min" unit="W/mm²">
                  <NumberInput value={range.min} min={0} max={1e6} digits={6} onChange={(v) => setRange({ min: v })} />
                </Field>
                <Field label="Max" unit="W/mm²">
                  <NumberInput value={range.max} min={0} max={1e6} digits={6} onChange={(v) => setRange({ max: v })} />
                </Field>
              </div>
            )}
            <div className="export-row">
              <button
                type="button"
                className="btn tiny"
                onClick={() => {
                  downloadText(exportFileNames.detectorMap(grid.id), detectorMapCsv(grid));
                  onMessage('Detector Map CSV를 저장했습니다.');
                }}
                data-testid="export-detector-csv"
              >
                Detector Map CSV
              </button>
              <button
                type="button"
                className="btn tiny"
                onClick={() => {
                  downloadText(exportFileNames.lineProfile(), lineProfileCsv(grid));
                  onMessage('Line Profile CSV를 저장했습니다.');
                }}
                data-testid="export-line-csv"
              >
                Line Profile CSV
              </button>
              {kpi && (
                <button
                  type="button"
                  className="btn tiny"
                  onClick={() => {
                    downloadText(exportFileNames.kpi(), kpiCsv(kpi));
                    onMessage('KPI CSV를 저장했습니다.');
                  }}
                >
                  KPI CSV
                </button>
              )}
              <button
                type="button"
                className="btn tiny"
                onClick={() => {
                  const canvas = heatmapBox.current?.querySelector('canvas');
                  if (canvas) {
                    canvasToPng(canvas as HTMLCanvasElement, `luminea-heatmap-${Date.now()}.png`);
                    onMessage('Detector Heatmap PNG를 저장했습니다.');
                  }
                }}
                data-testid="export-heatmap-png"
              >
                Heatmap PNG
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="analysis-charts">
        <div className="chart-cell wide" ref={heatmapBox}>
          {grid ? (
            <DetectorHeatmap grid={grid} range={range} testId="detector-heatmap" />
          ) : (
            <div className="chart-empty">Detector 데이터 없음</div>
          )}
        </div>

        <div className="chart-cell" ref={pitchBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={pitchBox} name="pitch-profile" onMessage={onMessage} />
          </div>
          <LineChart
            title="LED Pitch Direction Line Profile (Y)"
            series={
              pitch
                ? [
                    {
                      label: 'Density',
                      color: colors.accent,
                      points: Array.from(pitch.centres).map((x, i) => ({ x, y: pitch.values[i] })),
                    },
                  ]
                : []
            }
            xLabel="Y (mm)"
            yLabel="W/mm²"
            testId="chart-pitch-profile"
          />
        </div>

        <div className="chart-cell" ref={thicknessBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={thicknessBox} name="thickness-profile" onMessage={onMessage} />
          </div>
          <LineChart
            title="Thickness Direction Line Profile (Z)"
            series={
              thickness
                ? [
                    {
                      label: 'Density',
                      color: colors.accent2,
                      points: Array.from(thickness.centres).map((x, i) => ({ x, y: thickness.values[i] })),
                    },
                  ]
                : []
            }
            xLabel="Z (mm)"
            yLabel="W/mm²"
            testId="chart-thickness-profile"
          />
        </div>

        <div className="chart-cell" ref={angularBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={angularBox} name="angular-distribution" onMessage={onMessage} />
          </div>
          <BarChart
            title="Angular Distribution (emission angle)"
            items={
              angular
                ? angular.angles.map((a, i) => ({
                    label: `${a.toFixed(0)}°`,
                    value: angular.counts[i],
                    color: colors.accent2,
                  }))
                : []
            }
            unit=""
            testId="chart-angular"
            height={210}
          />
        </div>

        <div className="chart-cell" ref={xUniformBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={xUniformBox} name="x-uniformity" onMessage={onMessage} />
          </div>
          <LineChart
            title="X-position vs Uniformity (Y min/max)"
            series={[
              {
                label: 'Uniformity',
                color: colors.accent3,
                points: series
                  .filter((p) => Number.isFinite(p.uniformity))
                  .map((p) => ({ x: p.x, y: p.uniformity })),
              },
            ]}
            xLabel="X (mm)"
            yLabel="min / max"
            yDomain={[0, 1.05]}
            threshold={threshold}
            markerX={kpi?.mixing.distanceMm ?? null}
            testId="chart-x-uniformity"
          />
        </div>

        <div className="chart-cell" ref={xPowerBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={xPowerBox} name="x-guided-power" onMessage={onMessage} />
          </div>
          <LineChart
            title="X-position vs Guided Power"
            series={[
              {
                label: 'Guided power',
                color: colors.warn,
                points: series.map((p) => ({ x: p.x, y: p.guidedPower })),
              },
            ]}
            xLabel="X (mm)"
            yLabel="W"
            testId="chart-x-power"
          />
        </div>

        <div className="chart-cell" ref={energyBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={energyBox} name="energy-budget" onMessage={onMessage} />
          </div>
          <EnergyBudgetChart result={result} testId="chart-energy-budget" />
        </div>

        <div className="chart-cell" ref={classBox}>
          <div className="chart-toolbar">
            <span />
            <ExportSvgButton container={classBox} name="ray-classification" onMessage={onMessage} />
          </div>
          <RayClassChart result={result} testId="chart-ray-classification" />
        </div>
      </div>
    </div>
  );
}

function densityMax(grid: DetectorGrid): number {
  const values = cellDensities(grid);
  let max = 0;
  for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]);
  return max > 0 ? max : 1e-6;
}

function EnergyBudgetChart({ result, testId }: { result: TraceResult | null; testId?: string }): JSX.Element {
  const e = result?.energy;
  const total = Math.max(1e-12, e?.initial ?? 1);
  const items: BarItem[] = e
    ? [
        { label: 'Coupled (guided)', value: e.coupledPower, color: '#7c4dff' },
        { label: 'Reflector-assisted', value: e.coupledReflectorPower, color: '#a78bfa' },
        { label: 'Top leakage', value: e.topLeakage, color: '#f97316' },
        { label: 'Bottom leakage', value: e.bottomLeakage, color: '#ef4444' },
        { label: 'Side leakage', value: e.sideLeakage, color: '#10b981' },
        { label: 'Absorbed', value: e.absorbed, color: '#6b7280' },
        { label: 'Terminated', value: e.terminated, color: '#94a3b8' },
        { label: 'Residual', value: e.residual, color: '#cbd5e1' },
      ]
    : [];
  return (
    <div className="energy-chart">
      <BarChart title="Optical Energy Budget" items={items} unit=" W" testId={testId} />
      {e && (
        <div className="mini-note">
          Initial {e.initial.toFixed(3)} W · Balance {(e.balanceError / total * 100).toExponential(2)} % · Power density only,
          not luminance
        </div>
      )}
    </div>
  );
}

function RayClassChart({ result, testId }: { result: TraceResult | null; testId?: string }): JSX.Element {
  const counts = result?.summary.byClassification;
  const items: BarItem[] = RAY_CLASSIFICATIONS.map((key) => ({
    label: RAY_CLASSIFICATION_LABEL[key],
    value: counts?.[key] ?? 0,
    color:
      key === 'top-leakage'
        ? '#f97316'
        : key === 'bottom-leakage'
          ? '#ef4444'
          : key === 'side-leakage'
            ? '#10b981'
            : key === 'absorbed'
              ? '#6b7280'
              : undefined,
  }));
  return <BarChart title="Ray Classification Distribution" items={items} testId={testId} unit=" rays" />;
}
