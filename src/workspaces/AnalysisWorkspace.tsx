import { useMemo, useState } from 'react';
import {
  angularDistributionHV,
  angularHistogram,
  cellDensities,
  computeOutputKpi,
  outputDetectorGrid,
  profileAlongU,
  profileAlongV,
  xScanSeries,
} from '../engine/analysis';
import type { KpiReport, OutputKpiReport } from '../engine/analysis';
import { patternPreviewRaster } from '../engine/extraction';
import type { DetectorGrid } from '../engine/detector';
import type { ProjectFile } from '../engine/project';
import { RAY_CLASSIFICATION_LABEL, RAY_CLASSIFICATIONS } from '../engine/types';
import type { TraceResult } from '../engine/types';
import type { ResultStatus } from '../state/resultLifecycle';
import { BarChart, DetectorHeatmap, LineChart } from '../components/charts';
import type { BarItem } from '../components/charts';
import { Field, NumberInput, Segmented, Toggle } from '../components/controls';

interface AnalysisWorkspaceProps {
  project: ProjectFile;
  result: TraceResult | null;
  kpi: KpiReport | null;
  resultStatus: ResultStatus;
  theme: 'light' | 'dark';
  selectedDetectorId: string;
  onSelectDetector: (id: string) => void;
  update: (fn: (draft: ProjectFile) => void) => void;
  onMessage: (text: string) => void;
  onExportDetector: () => void;
  onExportKpi: () => void;
  /** CP3 — cache re-measurement of a dragged detector (no re-trace). */
  previewGrid?: DetectorGrid | null;
  previewPosition?: number | null;
  onClearPreview?: () => void;
  /** CP4 §6.2 — full-resolution automatic update after a Drag. */
  autoUpdate?: boolean;
  onAutoUpdate?: (value: boolean) => void;
  /** CP4 §6.3 — cache coverage of the current result. */
  cacheRays?: number;
  cacheTotalRays?: number;
  /** CP3 — true when the preview is an exact re-measurement of every ray. */
  previewExact?: boolean | null;
  /** Project revision the shown result belongs to. */
  resultRevision?: number | null;
}

const pct = (v: number | null | undefined, digits = 2): string =>
  v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits)} %`;

const power = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0 W';
  if (Math.abs(v) < 0.001) return `${v.toExponential(2)} W`;
  return `${v.toFixed(4)} W`;
};

const confidenceLabel = (level: string | undefined): string => {
  switch (level) {
    case 'high':
      return 'Confidence · high';
    case 'medium':
      return 'Confidence · medium';
    case 'insufficient':
      return 'Sampling 부족';
    case 'no-power':
      return '광량 없음';
    default:
      return '—';
  }
};

function PrimaryKpi({
  label,
  value,
  sub,
  tone,
  testId,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'warn' | 'bad' | 'ok';
  testId?: string;
}) {
  return (
    <div className={`kpi-card ${tone ?? ''}`} data-testid={testId}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}

/**
 * WO-R1-RC2 WP-04 — Analysis workspace.
 *
 * Only the four design-decision KPIs sit at the top; the former 13-KPI block is
 * kept, moved into the collapsible detail area. Shading-edge uniformity and
 * ROI-end uniformity are shown as separate quantities, never as one number.
 */
export function AnalysisWorkspace({
  project,
  result,
  kpi,
  resultStatus,
  theme,
  selectedDetectorId,
  onSelectDetector,
  update,
  onExportDetector,
  onExportKpi,
  previewGrid = null,
  previewPosition = null,
  onClearPreview,
  autoUpdate = true,
  onAutoUpdate,
  cacheRays = 0,
  cacheTotalRays = 0,
  previewExact = null,
  resultRevision = null,
}: AnalysisWorkspaceProps) {
  const [contextOpen, setContextOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** R2.1 CP3 — Analysis mode: Internal Propagation / Surface Output. */
  const [mode, setMode] = useState<'internal' | 'output'>('internal');

  const detection = result?.detection ?? null;
  const grids = detection?.detectors ?? [];
  const liveGrid: DetectorGrid | null =
    grids.find((g) => g.id === selectedDetectorId) ??
    grids.find((g) => g.id === 'det-primary') ??
    grids[0] ??
    null;
  const grid: DetectorGrid | null = previewGrid ?? liveGrid;
  const optical = result?.energy.optical ?? null;
  const previewing = previewGrid != null;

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
    }),
    [theme],
  );

  const range = grid?.colorRange ?? null;
  const stale = resultStatus === 'stale';
  const mixing = kpi?.mixing;
  const mixingValue = !mixing
    ? '—'
    : mixing.status === 'achieved'
      ? `${mixing.distanceMm!.toFixed(2)} mm`
      : mixing.status === 'insufficient-sampling'
        ? 'Sampling 부족'
        : '미달';
  const mixingTone: 'ok' | 'warn' | 'bad' | undefined = !mixing
    ? undefined
    : mixing.status === 'achieved'
      ? 'ok'
      : mixing.status === 'insufficient-sampling'
        ? 'warn'
        : 'bad';

  const roiU = kpi?.uniformity ?? null;
  const edgeU = kpi?.shadingEdgeUniformity ?? null;

  const setDetector = (fn: (draft: ProjectFile['detectors'][number]) => void) => {
    if (!grid) return;
    update((draft) => {
      const target = draft.detectors.find((d) => d.id === grid.id);
      if (target) fn(target);
    });
  };

  return (
    <div className={`analysis-ws ${stale ? 'is-stale' : ''}`} data-testid="analysis-panel">
      <div className="analysis-mode-tabs" role="tablist" aria-label="Analysis mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'internal'}
          className={`analysis-mode ${mode === 'internal' ? 'active' : ''}`}
          onClick={() => setMode('internal')}
          data-testid="analysis-mode-internal"
        >
          Internal Propagation
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'output'}
          className={`analysis-mode ${mode === 'output' ? 'active' : ''}`}
          onClick={() => setMode('output')}
          data-testid="analysis-mode-output"
        >
          Surface Output
        </button>
      </div>
      {mode === 'output' ? (
        <SurfaceOutputPanel project={project} result={result} theme={theme} />
      ) : (
        <>
      <div className="kpi-band" data-testid="analysis-kpi">
        <PrimaryKpi
          label="Coupling Efficiency"
          value={kpi ? pct(kpi.couplingEfficiency) : '—'}
          sub={kpi ? `first-entry ${power(kpi.entrance.firstEntry)} · re-entry ${power(kpi.entrance.reEntry)}` : undefined}
          testId="kpi-coupling"
        />
        <PrimaryKpi
          label="Shading-edge Uniformity"
          value={edgeU ? pct(edgeU.uniformity, 1) : '—'}
          sub={
            edgeU
              ? `min/max @ detector X ${kpi?.detector?.position.toFixed(2) ?? '—'} mm · ${confidenceLabel(edgeU.confidence.level)}`
              : undefined
          }
          tone={edgeU && edgeU.uniformity != null ? undefined : 'bad'}
          testId="kpi-uniformity-edge"
        />
        <PrimaryKpi
          label="Mixing Distance"
          value={mixingValue}
          sub={
            mixing
              ? `U ≥ ${mixing.threshold.toFixed(2)} · ${mixing.consecutive} stations · ${confidenceLabel(mixing.confidence?.level)}`
              : undefined
          }
          tone={mixingTone}
          testId="mixing-distance"
        />
        <PrimaryKpi
          label="Guided Power"
          value={kpi ? power(kpi.guidedPower) : '—'}
          sub={kpi ? `net flux @ ${kpi.detector?.type ?? 'detector'} · ${kpi.rayCount.toLocaleString()} rays` : undefined}
          testId="kpi-guided"
        />
      </div>

      {stale && (
        <div className="stale-banner" role="status">
          결과가 현재 설계와 일치하지 않습니다(STALE). Geometry 또는 Property가 변경되었습니다 — Run으로
          재해석하세요.
        </div>
      )}

      <div className={`detector-context ${contextOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="context-toggle"
          onClick={() => setContextOpen((v) => !v)}
          aria-expanded={contextOpen}
        >
          <span className={`chev ${contextOpen ? 'open' : ''}`} aria-hidden>
            ▸
          </span>
          Detector Context
          <em>
            {grid ? `${grid.name} · ${grid.type} · X ${grid.position.toFixed(2)} mm` : '데이터 없음'}
          </em>
        </button>
        {contextOpen && (
          <div className="context-body">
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
              {grids.length === 0 && <span className="mini-note">시뮬레이션 후 생성됩니다.</span>}
            </div>

            <div className="context-grid">
              <div className="field-grid">
                <Field label="Detector X" unit="mm" hint="위치 변경 시 재해석이 필요합니다.">
                  <NumberInput
                    value={grid?.position ?? 0}
                    min={-1000}
                    max={1000}
                    digits={2}
                    onChange={(v) =>
                      setDetector((d) => {
                        d.position = v;
                        d.autoPosition = false;
                      })
                    }
                  />
                </Field>
                <Field label="ROI end" unit="mm">
                  <NumberInput
                    value={project.analysis.roiEndX}
                    min={0}
                    max={project.geometry.lgp.length}
                    digits={2}
                    onChange={(v) => update((p) => void (p.analysis.roiEndX = v))}
                  />
                </Field>
              </div>
              <div className="field-grid">
                <Field label="Uniformity threshold">
                  <NumberInput
                    value={project.analysis.uniformityThreshold}
                    min={0}
                    max={1}
                    digits={2}
                    onChange={(v) => update((p) => void (p.analysis.uniformityThreshold = v))}
                  />
                </Field>
                <Field label="Crossing">
                  <Segmented
                    value={grid?.crossings ?? 'net'}
                    ariaLabel="Crossing direction"
                    options={[
                      { value: 'net' as const, label: 'Net' },
                      { value: 'forward' as const, label: 'Fwd' },
                      { value: 'backward' as const, label: 'Bwd' },
                    ]}
                    onChange={(v) => setDetector((d) => void (d.crossings = v))}
                  />
                </Field>
              </div>
              <div className="context-actions">
                <Toggle
                  label="Fixed colour scale"
                  checked={range != null}
                  onChange={(v) =>
                    setDetector((d) => {
                      d.colorRange = v ? { min: 0, max: d.colorRange?.max ?? densityMax(grid!) } : null;
                    })
                  }
                />
                {range && grid && (
                  <div className="field-grid">
                    <Field label="Min" unit="W/mm²">
                      <NumberInput
                        value={range.min}
                        min={0}
                        max={1e6}
                        digits={6}
                        onChange={(v) => setDetector((d) => void (d.colorRange && (d.colorRange.min = v)))}
                      />
                    </Field>
                    <Field label="Max" unit="W/mm²">
                      <NumberInput
                        value={range.max}
                        min={0}
                        max={1e6}
                        digits={6}
                        onChange={(v) => setDetector((d) => void (d.colorRange && (d.colorRange.max = v)))}
                      />
                    </Field>
                  </div>
                )}
                <div className="export-row">
                  <button type="button" className="btn tiny" onClick={onExportDetector} data-testid="export-detector-csv">
                    Detector CSV
                  </button>
                  <button type="button" className="btn tiny" onClick={onExportKpi}>
                    KPI CSV
                  </button>
                </div>
              </div>
            </div>
            <div className="context-grid detector-lifecycle" data-testid="detector-lifecycle">
              <div className="field-grid">
                <Field label="Cache coverage">
                  <div className="readout" data-testid="detector-coverage">
                    {cacheTotalRays > 0
                      ? `${cacheRays.toLocaleString()} / ${cacheTotalRays.toLocaleString()} rays · ${((cacheRays / cacheTotalRays) * 100).toFixed(1)} %`
                      : '결과 없음'}
                  </div>
                </Field>
                <Field label="Result">
                  <div className="readout">
                    {previewing
                      ? previewExact
                        ? 'Exact (cache re-measurement)'
                        : 'Preview (subsampled cache)'
                      : resultStatus === 'stale'
                        ? 'Stale — 재해석 필요'
                        : resultStatus === 'current'
                          ? 'Current (full run)'
                          : '—'}
                  </div>
                </Field>
              </div>
              <div className="field-grid">
                <Field label="Detector position" unit="mm">
                  <div className="readout" data-testid="detector-position-readout">
                    {(previewPosition ?? grid?.position ?? 0).toFixed(3)}
                  </div>
                </Field>
                <Field label="Project revision">
                  <div className="readout">{resultRevision != null ? `#${resultRevision}` : '—'}</div>
                </Field>
              </div>
              {onAutoUpdate && (
                <Toggle
                  label="Auto Update (Drag 후 Full-resolution 자동)"
                  checked={autoUpdate}
                  onChange={onAutoUpdate}
                />
              )}
            </div>
            {previewing && (
              <div
                className={`preview-banner ${previewExact ? 'exact' : ''}`}
                role="status"
                data-testid="detector-preview-banner"
              >
                <strong>{previewExact ? 'Exact cache' : 'Cache preview'}</strong> · Detector X{' '}
                {previewPosition?.toFixed(2) ?? grid?.position.toFixed(2)} mm —{' '}
                {previewExact
                  ? '전체 광선이 Cache에 있어 재추적 없이 정확히 재계측했습니다.'
                  : 'Subsample Cache로 재계측했습니다. Full-resolution 결과는 Auto Update/Run으로 갱신됩니다.'}
                {onClearPreview && (
                  <button type="button" className="ghost-btn tiny" onClick={onClearPreview}>
                    Live 결과로 복귀
                  </button>
                )}
              </div>
            )}
            <div className="mini-note">
              Detector 면을 Viewport에서 Drag하면 Cache 기반 Preview가 즉시 갱신되고, 놓는 순간 위치가 Commit됩니다.
              Auto Update가 켜져 있으면 Cache가 불완전할 때 Whole-resolution 재해석이 자동 시작됩니다(Run 버튼은
              그대로 사용 가능).
            </div>
          </div>
        )}
      </div>

      {optical && (
        <div className="card optical-accounting" data-testid="optical-accounting">
          <div className="card-head">
            <span>Optical Accounting — Guard 적용 결과</span>
            <em>누설 감소만으로 효율 개선을 선언하지 않습니다 (§4.5)</em>
          </div>
          <div className="accounting-grid">
            <span>Guard Incident</span><strong>{power(optical.guardIncident)}</strong>
            <span>Guard Reflected</span><strong>{power(optical.guardReflected)}</strong>
            <span>Guard Absorbed</span><strong>{power(optical.guardAbsorbed)}</strong>
            <span>Re-entry</span><strong>{power(optical.reEntry)}</strong>
            <span>Guided</span><strong>{power(optical.guided)}</strong>
            <span>Final Escape</span><strong>{power(optical.finalEscape)}</strong>
            <span>Unresolved / Residual</span><strong>{power(optical.residual)}</strong>
          </div>
        </div>
      )}

      <div className="analysis-grid">
        <div className="chart-cell">
          <LineChart
            title="Y-direction Profile (LED pitch) — primary of the chart set"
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
        <div className="chart-cell heatmap-cell">
          {grid ? (
            <DetectorHeatmap grid={grid} range={range} testId="detector-heatmap" />
          ) : (
            <div className="chart-empty">시뮬레이션을 실행하면 Detector Heatmap이 생성됩니다.</div>
          )}
        </div>
        <div className="chart-cell">
          <LineChart
            title="Uniformity vs X"
            series={[
              {
                label: 'min/max (ROI end)',
                color: colors.accent3,
                points: series
                  .filter((p) => Number.isFinite(p.uniformity))
                  .map((p) => ({ x: p.x, y: p.uniformity })),
              },
            ]}
            xLabel="X (mm)"
            yLabel="min / max"
            yDomain={[0, 1.05]}
            threshold={project.analysis.uniformityThreshold}
            markerX={mixing?.distanceMm ?? null}
            testId="chart-x-uniformity"
          />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Guided Power vs X"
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
      </div>

      <div className={`details ${detailsOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="context-toggle"
          onClick={() => setDetailsOpen((v) => !v)}
          aria-expanded={detailsOpen}
        >
          <span className={`chev ${detailsOpen ? 'open' : ''}`} aria-hidden>
            ▸
          </span>
          Detail KPIs & Diagnostics
          <em>{roiU ? `ROI-end uniformity ${pct(roiU.uniformity, 1)}` : '데이터 없음'}</em>
        </button>
        {detailsOpen && (
          <div className="details-body">
            <div className="detail-kpis">
              <div className="detail-group">
                <h4>Coupling</h4>
                <dl>
                  <div>
                    <dt>Initial power</dt>
                    <dd>{kpi ? power(kpi.initialPower) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Coupled (first entry)</dt>
                    <dd>{kpi ? power(kpi.coupledPower) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Direct / Reflector-assisted</dt>
                    <dd>
                      {kpi ? `${power(kpi.directCoupledPower)} / ${power(kpi.reflectorCoupledPower)}` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Entrance incident</dt>
                    <dd>{kpi ? power(kpi.entrance.incident) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Entrance reflected (Fresnel)</dt>
                    <dd>{kpi ? power(kpi.entrance.reflected) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Entrance transmitted</dt>
                    <dd>{kpi ? power(kpi.entrance.transmitted) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Re-entry (not counted)</dt>
                    <dd>{kpi ? power(kpi.entrance.reEntry) : '—'}</dd>
                  </div>
                </dl>
              </div>
              <div className="detail-group">
                <h4>Uniformity & sampling</h4>
                <dl>
                  <div>
                    <dt>ROI-end uniformity</dt>
                    <dd data-testid="roi-uniformity">{roiU ? pct(roiU.uniformity, 2) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Shading-edge uniformity</dt>
                    <dd>{edgeU ? pct(edgeU.uniformity, 2) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Zero-hit bin ratio</dt>
                    <dd>{roiU ? pct(roiU.confidence.zeroHitRatio, 1) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Effective sample size</dt>
                    <dd>{roiU ? roiU.confidence.effectiveSampleSize.toFixed(1) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Relative noise</dt>
                    <dd>{roiU ? pct(roiU.confidence.relNoise, 1) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Half-run convergence</dt>
                    <dd>
                      {result?.detection.convergence?.delta == null
                        ? '—'
                        : `${(result.detection.convergence.delta * 100).toFixed(1)} pp`}
                    </dd>
                  </div>
                  <div>
                    <dt>CV · Hot spot</dt>
                    <dd>{roiU ? `${roiU.cv.toFixed(3)} · ${roiU.hotSpot.toFixed(2)}` : '—'}</dd>
                  </div>
                  <div>
                    <dt>Basis</dt>
                    <dd>{roiU ? `${roiU.basis} · ${roiU.evaluationCells} cells` : '—'}</dd>
                  </div>
                </dl>
              </div>
              <div className="detail-group">
                <h4>Flux & leakage</h4>
                <dl>
                  <div>
                    <dt>Top leakage</dt>
                    <dd>{kpi ? power(kpi.leakage.top) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Bottom leakage</dt>
                    <dd>{kpi ? power(kpi.leakage.bottom) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Side leakage</dt>
                    <dd>{kpi ? power(kpi.leakage.side) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Absorbed · Residual</dt>
                    <dd>{kpi ? `${power(kpi.absorbed)} · ${power(kpi.residual)}` : '—'}</dd>
                  </div>
                  <div>
                    <dt>Energy conservation error</dt>
                    <dd className={kpi && Math.abs(kpi.energyConservationRelError) < 1e-9 ? 'ok' : ''}>
                      {kpi ? `${(kpi.energyConservationRelError * 100).toExponential(2)} %` : '—'}
                    </dd>
                  </div>
                  {kpi && Math.abs(kpi.estimatorAdjustmentPower) > 0 && (
                    <div>
                      <dt>MC estimator weight (RR)</dt>
                      <dd>{power(kpi.estimatorAdjustmentPower)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>External X flux (not guided)</dt>
                    <dd>
                      {kpi
                        ? `${power(kpi.externalXFlux.forward)} / ${power(kpi.externalXFlux.backward)}`
                        : '—'}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="detail-charts">
              <div className="chart-cell">
                <LineChart
                  title="Thickness Profile (Z)"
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
              <div className="chart-cell">
                <BarChart
                  title="Angular Distribution"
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
                  height={200}
                />
              </div>
              <div className="chart-cell">
                <EnergyBudgetChart result={result} testId="chart-energy-budget" />
              </div>
              <div className="chart-cell">
                <RayClassChart result={result} testId="chart-ray-classification" />
              </div>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

/**
 * R2.1 CP3/WP-06 — Surface Output panel.
 *
 * Every number comes from the six-term Surface Output ledger and the Output XY
 * detector; TIR is never output and a re-entry is never counted twice. All
 * values are radiometric (W, W/mm², %) — never cd/m² or BLU luminance.
 */
function SurfaceOutputPanel({
  project,
  result,
  theme,
}: {
  project: ProjectFile;
  result: TraceResult | null;
  theme: 'light' | 'dark';
}): JSX.Element {
  const colors = {
    accent: theme === 'dark' ? '#a78bfa' : '#7c4dff',
    accent2: theme === 'dark' ? '#38bdf8' : '#0284c7',
    accent3: theme === 'dark' ? '#4ade80' : '#15803d',
    warn: theme === 'dark' ? '#fbbf24' : '#b45309',
  };
  const output: OutputKpiReport | null = result ? computeOutputKpi(result, project) : null;
  const grid = result ? outputDetectorGrid(result.detection) : null;
  const angular = result ? angularDistributionHV(result) : null;
  // Output grid axes: u = X, v = Y for an XY detector. Power per X column (W)
  // and power per Y column (W) over the ROI, both with zero bins kept.
  const outputX: Array<{ x: number; y: number }> = [];
  const outputY: Array<{ x: number; y: number }> = [];
  if (grid && output) {
    const roi = output.roi;
    for (let iu = 0; iu < grid.nu; iu++) {
      let sum = 0;
      let used = false;
      for (let iv = 0; iv < grid.nv; iv++) {
        const cell = iv * grid.nu + iu;
        const u = grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin);
        if (u < roi.x0 - 1e-9 || u > roi.x1 + 1e-9) continue;
        used = true;
        sum += Math.max(0, grid.forward[cell] - grid.backward[cell]);
      }
      if (!used) continue;
      outputX.push({ x: grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin), y: sum });
    }
    for (let iv = 0; iv < grid.nv; iv++) {
      let sum = 0;
      for (let iu = 0; iu < grid.nu; iu++) {
        const cell = iv * grid.nu + iu;
        const u = grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin);
        if (u < roi.x0 - 1e-9 || u > roi.x1 + 1e-9) continue;
        sum += Math.max(0, grid.forward[cell] - grid.backward[cell]);
      }
      outputY.push({ x: grid.vMin + ((iv + 0.5) / grid.nv) * (grid.vMax - grid.vMin), y: sum });
    }
  }
  const series = result ? xScanSeries(result.detection, project) : [];
  const pattern = patternPreviewRaster(project, project.extraction, 64, 8);
  const patternX = Array.from({ length: pattern.nx }, (_, i) =>
    ((i + 0.5) / pattern.nx) * project.geometry.lgp.length,
  );
  const patternMean = patternX.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < pattern.ny; j++) sum += pattern.values[j * pattern.nx + i];
    return sum / pattern.ny;
  });
  const patternMax = patternX.map((_, i) => {
    let max = 0;
    for (let j = 0; j < pattern.ny; j++) max = Math.max(max, pattern.values[j * pattern.nx + i]);
    return max;
  });
  // Output power per X-region (6 bands over the ROI).
  const regions: BarItem[] = [];
  if (grid && output) {
    const bands = 6;
    const span = Math.max(1e-9, output.roi.x1 - output.roi.x0);
    const sums = new Array<number>(bands).fill(0);
    for (let iv = 0; iv < grid.nv; iv++) {
      for (let iu = 0; iu < grid.nu; iu++) {
        const { u } = cellCentreOf(grid, iu, iv);
        if (u < output.roi.x0 || u > output.roi.x1) continue;
        const band = Math.min(bands - 1, Math.floor(((u - output.roi.x0) / span) * bands));
        const cell = iv * grid.nu + iu;
        sums[band] += Math.max(0, grid.forward[cell] - grid.backward[cell]);
      }
    }
    sums.forEach((value, i) => {
      regions.push({
        label: `${(output.roi.x0 + (span * i) / bands).toFixed(0)}–${(output.roi.x0 + (span * (i + 1)) / bands).toFixed(0)} mm`,
        value,
        color: colors.accent,
      });
    });
  }
  const surface = output?.surface ?? null;
  return (
    <div className="surface-output" data-testid="surface-output-panel">
      <div className="kpi-band" data-testid="output-kpi">
        <PrimaryKpi
          label="Output Efficiency"
          value={output ? pct(output.outputEfficiency) : '—'}
          sub={output ? `net output ${power(output.netOutputPower)} / input ${power(output.inputPower)}` : undefined}
          testId="kpi-output-efficiency"
        />
        <PrimaryKpi
          label="Extraction Efficiency"
          value={output ? pct(output.extractionEfficiency) : '—'}
          sub={output ? `net output / first-entry ${power(output.coupledPower)}` : undefined}
          testId="kpi-extraction-efficiency"
        />
        <PrimaryKpi
          label="Output Uniformity"
          value={output?.uniformity ? pct(output.uniformity.uniformity, 1) : 'N/A'}
          sub={
            output?.uniformity
              ? `min/max · ROI ${output.roi.x0}–${output.roi.x1} mm · ${confidenceLabel(output.uniformity.confidence.level)}`
              : '출력 없음 (N/A)'
          }
          tone={output?.uniformity?.confidence.level === 'insufficient' ? 'warn' : undefined}
          testId="kpi-output-uniformity"
        />
        <PrimaryKpi
          label="Mean Power Density"
          value={output ? `${output.meanPowerDensity.toFixed(5)} W/mm²` : '—'}
          sub={output ? `ROI ${output.roiAreaMm2.toFixed(1)} mm² · radiometric` : undefined}
          testId="kpi-output-density"
        />
      </div>

      {!result && (
        <div className="chart-empty">시뮬레이션을 실행하면 Surface Output 결과가 생성됩니다.</div>
      )}

      {output && (
        <div className="card optical-accounting" data-testid="output-accounting">
          <div className="card-head">
            <span>Output Surface Accounting — 6 항목</span>
            <em> · TIR은 출광량이 아니며 재입광은 중복 산입하지 않습니다 (WP-05 §5.2)</em>
          </div>
          <div className="accounting-grid">
            <span>Incident at Top</span><strong>{power(surface?.incident ?? 0)}</strong>
            <span>Fresnel Reflected (TIR 포함)</span><strong>{power(surface?.fresnelReflected ?? 0)}</strong>
            <span>Transmitted</span><strong>{power(surface?.transmitted ?? 0)}</strong>
            <span>Re-entered (제외)</span><strong>{power(surface?.reEntered ?? 0)}</strong>
            <span>Net Surface Output</span><strong>{power(surface?.netOutput ?? 0)}</strong>
            <span>Final Escaped</span><strong>{power(surface?.finalEscaped ?? 0)}</strong>
            <span>End-face Leakage</span><strong>{power(output.endFaceLeakage)}</strong>
            <span>Pattern Absorption</span><strong>{power(output.patternAbsorption)}</strong>
          </div>
          <div className="mini-note">
            Pattern interactions {output.patternInteractions.toLocaleString()} · Output CV{' '}
            {output.outputCv.toFixed(3)} · Hot spot {output.hotSpotRatio.toFixed(2)} · Conservation{' '}
            {(output.energyConservationRelError * 100).toExponential(2)} %
            {Math.abs(output.estimatorAdjustmentPower) > 0
              ? ` · MC weight ${output.estimatorAdjustmentPower.toExponential(2)} W`
              : ''}{' '}
            · Power density only, not luminance
          </div>
        </div>
      )}

      <div className="analysis-grid">
        <div className="chart-cell heatmap-cell">
          {grid ? (
            <DetectorHeatmap grid={grid} range={grid.colorRange} testId="output-heatmap" />
          ) : (
            <div className="chart-empty">Output XY Detector 결과가 없습니다.</div>
          )}
        </div>
        <div className="chart-cell">
          <LineChart
            title="X-direction Output Profile (ROI)"
            series={[
              { label: 'Output power per X (W)', color: colors.accent, points: outputX },
            ]}
            xLabel="X (mm)"
            yLabel="W"
            testId="output-profile-x"
          />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Y-direction Output Profile (LED pitch)"
            series={[
              { label: 'Output power per Y (W)', color: colors.accent2, points: outputY },
            ]}
            xLabel="Y (mm)"
            yLabel="W"
            testId="output-profile-y"
          />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Angular Distribution H / V"
            series={
              angular
                ? [
                    {
                      label: 'H (LED pitch)',
                      color: colors.accent,
                      points: angular.h.map((a, i) => ({ x: a, y: angular.countsH[i] })),
                    },
                    {
                      label: 'V (thickness)',
                      color: colors.accent2,
                      points: angular.v.map((a, i) => ({ x: a, y: angular.countsV[i] })),
                    },
                  ]
                : []
            }
            xLabel="deg"
            yLabel="rays"
            testId="output-angular"
          />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Extraction Probability Map (X 평균/최대)"
            series={[
              { label: 'P mean', color: colors.accent3, points: patternX.map((x, i) => ({ x, y: patternMean[i] })) },
              { label: 'P max', color: colors.warn, points: patternX.map((x, i) => ({ x, y: patternMax[i] })) },
            ]}
            xLabel="X (mm)"
            yLabel="P_ext"
            yDomain={[0, 1]}
            testId="output-pattern-map"
          />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Internal Guided Power vs X"
            series={[
              {
                label: 'Guided power',
                color: colors.warn,
                points: series.map((p) => ({ x: p.x, y: p.guidedPower })),
              },
            ]}
            xLabel="X (mm)"
            yLabel="W"
            testId="output-guided-x"
          />
        </div>
        <div className="chart-cell">
          <BarChart title="Output Power per X-region" items={regions} unit=" W" testId="output-regions" />
        </div>
        <div className="chart-cell">
          <EnergyBudgetChart result={result} testId="output-energy-budget" />
        </div>
        <div className="chart-cell">
          <LineChart
            title="Internal Guided Power vs X"
            series={[
              {
                label: 'Guided power (W)',
                color: colors.warn,
                points: series.map((p) => ({ x: p.x, y: p.guidedPower })),
              },
            ]}
            xLabel="X (mm)"
            yLabel="W"
            testId="output-guided-internal"
          />
        </div>
      </div>
    </div>
  );
}

function cellCentreOf(grid: DetectorGrid, iu: number, iv: number): { u: number; v: number } {
  const u = grid.uMin + ((iu + 0.5) / grid.nu) * (grid.uMax - grid.uMin);
  const v = grid.vMin + ((iv + 0.5) / grid.nv) * (grid.vMax - grid.vMin);
  return { u, v };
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
          Initial {e.initial.toFixed(3)} W · Conservation{' '}
          {((e.conservationError / total) * 100).toExponential(2)} %
          {e.estimator && Math.abs(e.estimator.netAdjustment) > 0
            ? ` · MC weight (RR) ${e.estimator.netAdjustment.toExponential(2)} W`
            : ''}{' '}
          · Power density only, not luminance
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
