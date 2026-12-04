import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectFile } from '../engine/project';
import {
  SWEEP_MAX_CASES,
  SWEEP_PARAMS,
  axisValues,
  buildSweepCase,
  caseCount,
  sweepParam,
  sweepCsv,
} from '../engine/sweep';
import type { SweepCaseResult, SweepConfig, SweepObjective, SweepParamId, SweepResult } from '../engine/sweep';
import { downloadText, exportStamp } from '../state/exports';
import { LineChart, ScatterChart } from './charts';
import type { Series } from './charts';
import { Field, NumberInput, RangeField, Segmented, SelectField, Toggle } from './controls';

interface SweepPanelProps {
  project: ProjectFile;
  config: SweepConfig;
  setConfig: (patch: Partial<SweepConfig>) => void;
  result: SweepResult | null;
  running: boolean;
  progress: { done: number; total: number } | null;
  onRun: () => void;
  onCancel: () => void;
  onApplyProject: (project: ProjectFile) => void;
  update: (fn: (draft: ProjectFile) => void) => void;
  onMessage: (text: string) => void;
  theme: 'light' | 'dark';
}

const OBJECTIVES: Array<{ value: SweepObjective; label: string }> = [
  { value: 'balanced', label: 'Balanced (U + η + P + mixing)' },
  { value: 'coupling', label: 'Max coupling efficiency' },
  { value: 'uniformity', label: 'Max uniformity' },
  { value: 'guided', label: 'Max guided power' },
  { value: 'mixing', label: 'Min mixing distance' },
  { value: 'outputUniformity', label: 'Max Output Uniformity' },
  { value: 'outputEfficiency', label: 'Max Output Efficiency' },
];

const PARAM_OPTIONS = SWEEP_PARAMS.map((p) => ({
  value: p.id,
  label: `${p.group === 'angular' ? '∠' : p.group === 'extraction' ? '◇' : '▭'} ${p.label}`,
}));

const metricValue = (c: SweepCaseResult, objective: SweepObjective): number => {
  switch (objective) {
    case 'coupling':
      return c.kpi.couplingEfficiency;
    case 'uniformity':
      return c.kpi.uniformity?.uniformity ?? 0;
    case 'guided':
      return c.kpi.guidedPower;
    case 'mixing':
      return c.kpi.mixing.distanceMm ?? Number.NaN;
    case 'outputUniformity':
      return c.output?.uniformity?.uniformity ?? 0;
    case 'outputEfficiency':
      return c.output?.outputEfficiency ?? 0;
    case 'balanced':
    default:
      return c.score;
  }
};

const metricLabel = (objective: SweepObjective): string => {
  switch (objective) {
    case 'coupling':
      return 'Coupling efficiency';
    case 'uniformity':
      return 'Uniformity (min/max)';
    case 'guided':
      return 'Guided power (W)';
    case 'mixing':
      return 'Mixing distance (mm)';
    case 'outputUniformity':
      return 'Output uniformity (min/max)';
    case 'outputEfficiency':
      return 'Output efficiency';
    case 'balanced':
    default:
      return 'Balanced score';
  }
};

function SweepHeatmap({
  result,
  metric,
  testId,
}: {
  result: SweepResult;
  metric: SweepObjective;
  testId?: string;
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const valuesA = axisValues(result.config.axes[0]);
  const valuesB = result.config.axes[1] ? axisValues(result.config.axes[1]) : [];
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || valuesB.length === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 520;
    const h = 230;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const values = result.cases.map((c) => metricValue(c, metric));
    const finite = values.filter(Number.isFinite);
    const max = Math.max(...finite, 1e-12);
    const min = Math.min(...finite, 0);
    const pad = { l: 52, r: 12, t: 10, b: 34 };
    const cw = (w - pad.l - pad.r) / valuesA.length;
    const ch = (h - pad.t - pad.b) / valuesB.length;
    for (let bi = 0; bi < valuesB.length; bi++) {
      for (let ai = 0; ai < valuesA.length; ai++) {
        const c = result.cases[bi * valuesA.length + ai];
        const v = c ? metricValue(c, metric) : Number.NaN;
        const t = Number.isFinite(v) ? (v - min) / Math.max(1e-12, max - min) : 0;
        ctx.fillStyle = Number.isFinite(v)
          ? `hsl(${250 - t * 210}, ${55 + t * 25}%, ${28 + t * 34}%)`
          : 'rgba(120,120,140,0.12)';
        ctx.fillRect(pad.l + ai * cw, pad.t + (valuesB.length - 1 - bi) * ch, Math.ceil(cw), Math.ceil(ch));
        if (c && c.rank <= 3) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.strokeRect(pad.l + ai * cw + 1, pad.t + (valuesB.length - 1 - bi) * ch + 1, cw - 2, ch - 2);
        }
      }
    }
    ctx.fillStyle = 'currentColor';
    ctx.font = '10px -apple-system, "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    valuesA.forEach((v, i) => {
      ctx.fillText(String(v), pad.l + (i + 0.5) * cw, h - pad.b + 6);
    });
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    valuesB.forEach((v, i) => {
      ctx.fillText(String(v), pad.l - 5, pad.t + (valuesB.length - 1 - i + 0.5) * ch);
    });
  }, [result, metric, valuesA, valuesB]);
  if (valuesB.length === 0) return <div className="chart-empty">2D Sweep 결과가 없습니다.</div>;
  return (
    <figure className="chart heatmap-figure" data-testid={testId}>
      <figcaption className="chart-title">
        Parameter Heatmap — {metricLabel(metric)}
        <span className="chart-note">
          {sweepParam(result.config.axes[0].param).label} × {sweepParam(result.config.axes[1]!.param).label}
        </span>
      </figcaption>
      <canvas ref={ref} className="heatmap-canvas" style={{ height: 230 }} />
      <div className="mini-note">흰 테두리 = 상위 3개 Case · 색이 밝을수록 목적함수에 유리</div>
    </figure>
  );
}

export function SweepPanel({
  project,
  config,
  setConfig,
  result,
  running,
  progress,
  onRun,
  onCancel,
  onApplyProject,
  update,
  onMessage,
  theme,
}: SweepPanelProps) {
  const [dimension, setDimension] = useState<'1d' | '2d'>(config.axes.length > 1 ? '2d' : '1d');
  const [selectedCase, setSelectedCase] = useState<number | null>(null);
  const axisA = config.axes[0];
  const axisB = config.axes[1];
  const defA = sweepParam(axisA.param);
  const defB = axisB ? sweepParam(axisB.param) : null;
  const cases = caseCount(config);
  const tooMany = cases > SWEEP_MAX_CASES;

  const colors = useMemo(
    () => ({
      accent: theme === 'dark' ? '#a78bfa' : '#7c4dff',
      accent2: theme === 'dark' ? '#38bdf8' : '#0284c7',
      good: theme === 'dark' ? '#4ade80' : '#15803d',
      warn: theme === 'dark' ? '#fbbf24' : '#b45309',
      palette: ['#7c4dff', '#0284c7', '#15803d', '#b45309', '#be123c', '#0f766e', '#6d28d9', '#4d7c0f'],
    }),
    [theme],
  );

  const setAxis = (index: 0 | 1, patch: Partial<typeof axisA>) => {
    const next = config.axes.map((a, i) => (i === index ? { ...a, ...patch } : a));
    setConfig({ axes: next });
  };

  const setDimensionTo = (value: '1d' | '2d') => {
    setDimension(value);
    if (value === '1d') setConfig({ axes: [axisA] });
    else if (config.axes.length < 2) {
      setConfig({
        axes: [axisA, { param: 'airGap', start: 0, end: 0.4, step: 0.1 }],
      });
    }
  };

  const applyCase = (c: SweepCaseResult) => {
    const built = buildSweepCase(project, config, c.a, c.b);
    onApplyProject(built.project);
    onMessage(`Case ${c.index + 1} 파라미터를 프로젝트에 적용했습니다.`);
  };

  const saveCase = (c: SweepCaseResult) => {
    update((draft) => {
      draft.savedCases = [
        ...draft.savedCases,
        {
          id: `case-${Date.now()}`,
          name: c.label,
          createdAt: new Date().toISOString(),
          note: `η ${(c.kpi.couplingEfficiency * 100).toFixed(2)} % · U ${(c.kpi.uniformity?.uniformity ?? 0).toFixed(3)}`,
          metrics: {
            a: c.a,
            b: c.b,
            couplingEfficiency: c.kpi.couplingEfficiency,
            uniformity: c.kpi.uniformity?.uniformity ?? null,
            guidedPower: c.kpi.guidedPower,
            mixingDistance: c.kpi.mixing.distanceMm,
            rays: c.kpi.rayCount,
          },
        },
      ].slice(-20);
    });
    onMessage('Case를 프로젝트 Saved Cases에 저장했습니다.');
  };

  const profileSeries: Series[] = useMemo(() => {
    if (!result) return [];
    const list = [...result.cases]
      .filter((c) => c.profile.length > 0)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 6);
    return list.map((c, i) => ({
      label: `#${c.rank} ${c.label}`,
      color: colors.palette[i % colors.palette.length],
      points: c.profileY.map((x, k) => ({ x, y: c.profile[k] })),
    }));
  }, [result, colors.palette]);

  const sweepSeries: Series[] = useMemo(() => {
    if (!result) return [];
    if (result.cases.length === 0) return [];
    if (dimension === '1d') {
      return [
        {
          label: metricLabel(config.objective),
          color: colors.accent,
          points: result.cases
            .map((c) => ({ x: c.a, y: metricValue(c, config.objective) }))
            .filter((p) => Number.isFinite(p.y)),
        },
      ];
    }
    const bValue = result.cases.find((c) => c.index === (selectedCase ?? result.bestIndex ?? 0))?.b ?? result.cases[0].b;
    return [
      {
        label: `${metricLabel(config.objective)} @ ${defB?.label} ${bValue}${defB?.unit}`,
        color: colors.accent2,
        points: result.cases
          .filter((c) => c.b === bValue)
          .map((c) => ({ x: c.a, y: metricValue(c, config.objective) }))
          .filter((p) => Number.isFinite(p.y)),
      },
    ];
  }, [result, dimension, config.objective, selectedCase, colors, defB]);

  const best = result?.bestIndex != null ? result.cases.find((c) => c.index === result.bestIndex) : null;
  const estimateSeconds = cases * config.rayCount / 12000;

  return (
    <div className="sweep-panel" data-testid="sweep-panel">
      <div className="sweep-config">
        <div className="sweep-config-row">
          <Segmented
            value={dimension}
            ariaLabel="Sweep 차원"
            options={[
              { value: '1d' as const, label: '1D Sweep', testId: 'sweep-1d' },
              { value: '2d' as const, label: '2D Sweep', testId: 'sweep-2d' },
            ]}
            onChange={setDimensionTo}
          />
          <span className="sweep-count">
            {cases.toLocaleString()} cases · {(cases * config.rayCount).toLocaleString()} rays · ≈
            {estimateSeconds < 1 ? '<1' : Math.round(estimateSeconds)} s
          </span>
        </div>

        <div className="sweep-axis">
          <SelectField
            label="Parameter A"
            value={axisA.param}
            options={PARAM_OPTIONS}
            onChange={(v) => {
              const def = sweepParam(v as SweepParamId);
              setAxis(0, {
                param: v as SweepParamId,
                start: def.start,
                end: def.end,
                step: def.step,
              });
            }}
            testId="sweep-param-a"
            hint={defA.hint}
          />
          <Field label="Start" unit={defA.unit}>
            <NumberInput
              value={axisA.start}
              min={defA.min}
              max={defA.max}
              digits={defA.digits}
              onChange={(v) => setAxis(0, { start: v })}
              testId="sweep-start-a"
            />
          </Field>
          <Field label="End" unit={defA.unit}>
            <NumberInput
              value={axisA.end}
              min={defA.min}
              max={defA.max}
              digits={defA.digits}
              onChange={(v) => setAxis(0, { end: v })}
              testId="sweep-end-a"
            />
          </Field>
          <Field label="Step" unit={defA.unit}>
            <NumberInput
              value={axisA.step}
              min={0.001}
              max={defA.max - defA.min}
              digits={defA.digits}
              onChange={(v) => setAxis(0, { step: v })}
              testId="sweep-step-a"
            />
          </Field>
        </div>

        {dimension === '2d' && axisB && defB && (
          <div className="sweep-axis">
            <SelectField
              label="Parameter B"
              value={axisB.param}
              options={PARAM_OPTIONS}
              onChange={(v) => {
                const def = sweepParam(v as SweepParamId);
                setAxis(1, { param: v as SweepParamId, start: def.start, end: def.end, step: def.step });
              }}
              testId="sweep-param-b"
              hint={defB.hint}
            />
            <Field label="Start" unit={defB.unit}>
              <NumberInput
                value={axisB.start}
                min={defB.min}
                max={defB.max}
                digits={defB.digits}
                onChange={(v) => setAxis(1, { start: v })}
                testId="sweep-start-b"
              />
            </Field>
            <Field label="End" unit={defB.unit}>
              <NumberInput
                value={axisB.end}
                min={defB.min}
                max={defB.max}
                digits={defB.digits}
                onChange={(v) => setAxis(1, { end: v })}
                testId="sweep-end-b"
              />
            </Field>
            <Field label="Step" unit={defB.unit}>
              <NumberInput
                value={axisB.step}
                min={0.001}
                max={defB.max - defB.min}
                digits={defB.digits}
                onChange={(v) => setAxis(1, { step: v })}
                testId="sweep-step-b"
              />
            </Field>
          </div>
        )}

        <div className="sweep-axis">
          <SelectField
            label="Objective"
            value={config.objective}
            options={OBJECTIVES}
            onChange={(v) => setConfig({ objective: v })}
            testId="sweep-objective"
          />
          <Field label="Rays / case">
            <NumberInput
              value={config.rayCount}
              min={100}
              max={100000}
              digits={0}
              onChange={(v) => setConfig({ rayCount: Math.round(v) })}
              testId="sweep-rays"
            />
          </Field>
          <RangeField
            label="Min uniformity"
            min={0}
            max={1}
            step={0.01}
            digits={2}
            value={config.constraints.minUniformity}
            onChange={(v) => setConfig({ constraints: { ...config.constraints, minUniformity: v } })}
            hint="이 값보다 낮은 Case는 Best Case 후보에서 제외됩니다."
          />
          <Toggle
            label="Max mixing"
            checked={config.constraints.maxMixingMm != null}
            onChange={(v) =>
              setConfig({
                constraints: { ...config.constraints, maxMixingMm: v ? project.analysis.roiEndX : null },
              })
            }
          />
          {config.constraints.maxMixingMm != null && (
            <Field label="Max mixing" unit="mm">
              <NumberInput
                value={config.constraints.maxMixingMm}
                min={0}
                max={2000}
                digits={2}
                onChange={(v) => setConfig({ constraints: { ...config.constraints, maxMixingMm: v } })}
              />
            </Field>
          )}
          <RangeField
            label="Min Output Efficiency"
            min={0}
            max={0.9}
            step={0.01}
            digits={2}
            value={config.constraints.minOutputEfficiency ?? 0}
            onChange={(v) =>
              setConfig({ constraints: { ...config.constraints, minOutputEfficiency: v } })
            }
            hint="출력 효율이 이 값보다 낮은 Case는 Best Case에서 제외합니다 (어둡고 균일한 오답 방지)."
          />
          <Field label="Min Output Power" unit="W" hint="0 = 제한 없음. Net Surface Output 기준입니다.">
            <NumberInput
              value={config.constraints.minOutputPower ?? 0}
              min={0}
              max={1000}
              digits={3}
              onChange={(v) =>
                setConfig({
                  constraints: { ...config.constraints, minOutputPower: v > 0 ? v : null },
                })
              }
            />
          </Field>
        </div>

        <div className="sweep-actions">
          {running ? (
            <button type="button" className="btn danger" onClick={onCancel} data-testid="sweep-cancel">
              Sweep 취소
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              onClick={onRun}
              disabled={tooMany}
              data-testid="sweep-run"
            >
              {tooMany ? `Case 초과 (${cases} > ${SWEEP_MAX_CASES})` : 'Sweep 실행'}
            </button>
          )}
          {result && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                downloadText(`luminea-sweep-${exportStamp()}.csv`, sweepCsv(result));
                onMessage('Sweep CSV를 저장했습니다.');
              }}
              data-testid="sweep-csv"
            >
              Sweep CSV
            </button>
          )}
          {running && progress && (
            <span className="progress">
              <span className="progress-bar">
                <i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </span>
              {progress.done} / {progress.total} cases
            </span>
          )}
          {result && !running && (
            <span className="mini-note">
              {result.cases.length} cases · {Math.round(result.elapsedMs).toLocaleString()} ms ·{' '}
              {Math.round(result.throughput).toLocaleString()} rays/s{result.cancelled ? ' · 취소됨' : ''}
              {result.excluded && result.excluded.length > 0
                ? ` · 유효성 미확보 ${result.excluded.length}건 (Ranking 제외)`
                : ''}
            </span>
          )}
        </div>
      </div>

      <div className="sweep-results">
        {best && (
          <div className="best-case" data-testid="sweep-best">
            <div className="best-head">
              <span className="badge best">BEST</span>
              <strong>{best.label}</strong>
              <span className="mini-note">rank #{best.rank}</span>
            </div>
            <div className="best-metrics">
              <div>
                <span>η</span>
                <strong>{(best.kpi.couplingEfficiency * 100).toFixed(2)} %</strong>
              </div>
              <div>
                <span>U</span>
                <strong>
                  {best.kpi.uniformity?.uniformity == null
                    ? '—'
                    : best.kpi.uniformity.uniformity.toFixed(3)}
                </strong>
              </div>
              <div>
                <span>Guided</span>
                <strong>{best.kpi.guidedPower.toFixed(3)} W</strong>
              </div>
              <div>
                <span>Mixing</span>
                <strong>
                  {best.kpi.mixing.distanceMm == null ? '—' : `${best.kpi.mixing.distanceMm.toFixed(2)} mm`}
                </strong>
              </div>
              <div>
                <span>Score</span>
                <strong>{best.score.toFixed(3)}</strong>
              </div>
            </div>
            <div className="best-actions">
              <button type="button" className="btn tiny" onClick={() => applyCase(best)} data-testid="sweep-apply">
                Apply to project
              </button>
              <button type="button" className="btn tiny" onClick={() => saveCase(best)}>
                Save case
              </button>
            </div>
          </div>
        )}

        <div className="sweep-table-wrap">
          <table className="sweep-table" data-testid="sweep-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Case</th>
                <th>η</th>
                <th>U</th>
                <th>Confidence</th>
                <th>CV</th>
                <th>Guided W</th>
                <th>Mixing mm</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {result
                ? [...result.cases]
                    .sort((a, b) => a.rank - b.rank)
                    .map((c) => (
                      <tr
                        key={c.index}
                        className={`${c.index === result.bestIndex ? 'best' : ''} ${selectedCase === c.index ? 'selected' : ''} ${
                          c.feasible ? '' : 'infeasible'
                        }`}
                        onClick={() => setSelectedCase(c.index)}
                        data-testid={`sweep-row-${c.index}`}
                      >
                        <td>{c.rank > 0 ? c.rank : '—'}</td>
                        <td title={c.label}>{c.label}</td>
                        <td>{(c.kpi.couplingEfficiency * 100).toFixed(2)} %</td>
                        <td>{c.kpi.uniformity?.uniformity == null ? '—' : c.kpi.uniformity.uniformity.toFixed(3)}</td>
                        <td>
                          {c.validity === 'valid' ? (
                            <span className="badge ok">{c.kpi.uniformity?.confidence.level ?? 'valid'}</span>
                          ) : (
                            <span className="badge warn" title={c.validityNote}>
                              {c.validity === 'invalid' ? 'INVALID' : 'LOW SAMPLE'}
                            </span>
                          )}
                        </td>
                        <td>{(c.kpi.uniformity?.cv ?? 0).toFixed(3)}</td>
                        <td>{c.kpi.guidedPower.toFixed(3)}</td>
                        <td>{c.kpi.mixing.distanceMm == null ? '—' : c.kpi.mixing.distanceMm.toFixed(2)}</td>
                        <td>{c.score.toFixed(3)}</td>
                      </tr>
                    ))
                : (
                  <tr>
                    <td colSpan={9} className="empty-note">
                      Sweep을 실행하면 Case Ranking이 표시됩니다.
                    </td>
                  </tr>
                )}
            </tbody>
          </table>
        </div>

        <div className="sweep-charts">
          <div className="chart-cell">
            <LineChart
              title={`${dimension === '1d' ? 'Sweep' : 'Sweep slice'} — ${metricLabel(config.objective)}`}
              series={sweepSeries}
              xLabel={`${defA.label} (${defA.unit})`}
              yLabel={metricLabel(config.objective)}
              testId="sweep-line"
            />
          </div>
          <div className="chart-cell">
            <ScatterChart
              title="Efficiency vs Uniformity trade-off"
              points={
                result
                  ? result.cases.map((c) => ({
                      x: c.kpi.couplingEfficiency,
                      y: c.kpi.uniformity?.uniformity ?? 0,
                      label: c.label,
                      best: c.index === result.bestIndex,
                    }))
                  : []
              }
              xLabel="Coupling efficiency"
              yLabel="Uniformity"
              highlight={best ? { x: best.kpi.couplingEfficiency, y: best.kpi.uniformity?.uniformity ?? 0, label: 'BEST' } : null}
              testId="sweep-tradeoff"
            />
          </div>
          <div className="chart-cell">
            {result && dimension === '2d' ? (
              <SweepHeatmap result={result} metric={config.objective} testId="sweep-heatmap" />
            ) : (
              <LineChart
                title="Multi-case LED pitch line profile overlay"
                series={profileSeries}
                xLabel="Y (mm)"
                yLabel="W/mm²"
                testId="sweep-profiles"
              />
            )}
          </div>
          {result && dimension === '2d' && (
            <div className="chart-cell">
              <LineChart
                title="Multi-case LED pitch line profile overlay"
                series={profileSeries}
                xLabel="Y (mm)"
                yLabel="W/mm²"
                testId="sweep-profiles"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
