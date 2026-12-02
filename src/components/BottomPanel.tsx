import { useMemo, useRef, type ReactNode } from 'react';
import {
  demoCustomDistribution,
  parseDistributionCsv,
  summarizeDistribution,
  validateCustomSamples,
} from '../engine/distribution';
import type { ProjectFile } from '../engine/project';
import { activeLed } from '../engine/project';
import type { FanRayConfig, RayMode, SingleRayConfig } from '../state/types';
import { Field, NumberInput, RangeField, Segmented, SelectField } from './controls';

export type BottomTab = 'rays' | 'analysis' | 'sweep';

interface BottomPanelProps {
  tab: BottomTab;
  setTab: (tab: BottomTab) => void;
  analysisNode?: ReactNode;
  sweepNode?: ReactNode;
  onCollapse: () => void;
  collapsed: boolean;
  mode: RayMode;
  setMode: (mode: RayMode) => void;
  project: ProjectFile;
  update: (fn: (draft: ProjectFile) => void) => void;
  single: SingleRayConfig;
  setSingle: (patch: Partial<SingleRayConfig>) => void;
  fan: FanRayConfig;
  setFan: (patch: Partial<FanRayConfig>) => void;
  running: boolean;
  progress: { done: number; total: number } | null;
  onRun: () => void;
  onCancel: () => void;
  lastMessage: string | null;
  selectionSummary: string | null;
}

function PolarProfile({ project }: { project: ProjectFile }) {
  const spec = activeLed(project).distribution;
  const data = useMemo(() => {
    const summary = summarizeDistribution(spec);
    const points: Array<{ a: number; r: number }> = [];
    let peak = 0;
    for (let a = -90; a <= 90; a += 1) {
      const v = profileValue(spec, a);
      peak = Math.max(peak, v);
      points.push({ a, r: v });
    }
    return { points, peak: peak || 1, summary };
  }, [spec]);

  const W = 236;
  const H = 118;
  const cx = 8;
  const cy = H / 2;
  const R = 104;
  const path = data.points
    .map((p, i) => {
      const rad = (p.a * Math.PI) / 180;
      const r = (p.r / data.peak) * R;
      const x = cx + Math.cos(rad) * r;
      const y = cy + Math.sin(rad) * r;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');

  const half = spec.halfIntensityAngleDeg;
  const halfRad = (half * Math.PI) / 180;

  return (
    <div className="polar">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="배광 분포 미리보기">
        <g className="polar-grid">
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <path
              key={f}
              d={`M${cx},${cy - R * f} A${R * f},${R * f} 0 0 1 ${cx + R * f},${cy} A${R * f},${R * f} 0 0 1 ${cx},${cy + R * f}`}
            />
          ))}
          {[-60, -30, 0, 30, 60].map((a) => {
            const rad = (a * Math.PI) / 180;
            return (
              <line
                key={a}
                x1={cx}
                y1={cy}
                x2={cx + Math.cos(rad) * R}
                y2={cy + Math.sin(rad) * R}
              />
            );
          })}
        </g>
        <path className="polar-curve" d={`${path} L${cx},${cy} Z`} />
        {spec.kind !== 'uniform' && (
          <line
            className="polar-half"
            x1={cx}
            y1={cy}
            x2={cx + Math.cos(halfRad) * R}
            y2={cy + Math.sin(halfRad) * R}
          />
        )}
        <text className="polar-label" x={cx + R - 2} y={cy - 4}>
          0°
        </text>
        <text className="polar-label" x={cx + 4} y={cy - R - 2}>
          −90°
        </text>
        <text className="polar-label" x={cx + 4} y={cy + R + 10}>
          90°
        </text>
      </svg>
      <div className="polar-meta">
        <div>
          <span>Peak</span>
          <strong>{data.summary.peakIntensity.toFixed(3)}</strong>
        </div>
        <div>
          <span>Half</span>
          <strong>{spec.halfIntensityAngleDeg.toFixed(1)}°</strong>
        </div>
        <div>
          <span>Cut-off</span>
          <strong>{spec.cutoffAngleDeg.toFixed(0)}°</strong>
        </div>
        <div>
          <span>∫I dΩ</span>
          <strong>{data.summary.fluxIntegral.toFixed(3)}</strong>
        </div>
      </div>
    </div>
  );
}

/** Local 2-D profile used only for the preview chart. */
function profileValue(
  spec: ReturnType<typeof activeLed>['distribution'],
  angleDeg: number,
): number {
  const a = Math.abs(angleDeg);
  if (a >= spec.cutoffAngleDeg) return 0;
  if (spec.kind === 'uniform') return 1;
  if (spec.kind === 'custom') {
    const samples = spec.custom;
    if (!samples.length) return 0;
    let best = samples[0];
    let bestD = Infinity;
    for (const s of samples) {
      const d = Math.abs(s.thetaDeg - angleDeg) + Math.abs(s.phiDeg);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best.relativeIntensity;
  }
  const m =
    spec.kind === 'lambertian'
      ? 1
      : Math.log(0.5) / Math.log(Math.cos((Math.min(89.9, spec.halfIntensityAngleDeg) * Math.PI) / 180));
  return Math.pow(Math.cos((a * Math.PI) / 180), m);
}

export function BottomPanel({
  tab,
  setTab,
  analysisNode,
  sweepNode,
  onCollapse,
  collapsed,
  mode,
  setMode,
  project,
  update,
  single,
  setSingle,
  fan,
  setFan,
  running,
  progress,
  onRun,
  onCancel,
  lastMessage,
  selectionSummary,
}: BottomPanelProps) {
  const led = activeLed(project);
  const csvRef = useRef<HTMLInputElement>(null);
  const custom = led.distribution.custom;
  const customValidation = useMemo(
    () => (custom.length ? validateCustomSamples(custom) : null),
    [custom],
  );

  const ledOptions = Array.from({ length: led.count }, (_, i) => ({
    value: String(i),
    label: `LED #${i + 1}`,
  }));

  return (
    <section className={`bottom-panel tab-${tab} ${collapsed ? 'collapsed' : ''}`}>
      <div className="bottom-head">
        <div className="bottom-tabs">
          <Segmented
            value={tab}
            ariaLabel="워크벤치 탭"
            options={[
              { value: 'rays' as const, label: 'Rays', testId: 'tab-rays' },
              { value: 'analysis' as const, label: 'Analysis', testId: 'tab-analysis' },
              { value: 'sweep' as const, label: 'Sweep', testId: 'tab-sweep' },
            ]}
            onChange={setTab}
          />
          {tab === 'rays' && (
            <Segmented
              value={mode}
              ariaLabel="광선 모드"
              options={[
                { value: 'single' as const, label: 'Single Ray', testId: 'tab-single' },
                { value: 'fan' as const, label: 'Fan Ray', testId: 'tab-fan' },
                { value: 'distribution' as const, label: 'LED Distribution', testId: 'tab-distribution' },
              ]}
              onChange={setMode}
            />
          )}
        </div>
        <div className="bottom-status">
          {running && progress && (
            <span className="progress">
              <span className="progress-bar">
                <i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </span>
              {progress.done.toLocaleString()} / {progress.total.toLocaleString()}
            </span>
          )}
          {lastMessage && !running && <span className="bottom-msg">{lastMessage}</span>}
          {selectionSummary && <span className="bottom-sel">{selectionSummary}</span>}
        </div>
        <div className="bottom-actions">
          {tab === 'rays' &&
            (running ? (
              <button type="button" className="btn danger" onClick={onCancel} data-testid="cancel-run">
                취소
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={onRun} data-testid="run-button">
                {mode === 'distribution' ? '시뮬레이션 실행' : '광선 추적'}
              </button>
            ))}
          <button
            type="button"
            className="collapse-btn bottom-collapse"
            onClick={onCollapse}
            title={collapsed ? '하단 패널 펼치기' : '하단 패널 접기'}
            data-testid="bottom-collapse"
          >
            {collapsed ? '⌃' : '⌄'}
          </button>
        </div>
      </div>

      <div className="bottom-body">
        {tab === 'analysis' && analysisNode}
        {tab === 'sweep' && sweepNode}
        {tab === 'rays' && mode === 'single' && (
          <div className="mode-body single-body">
            <div className="mode-col">
              <SelectField
                label="Source LED"
                value={String(single.ledIndex)}
                options={ledOptions}
                onChange={(v) => setSingle({ ledIndex: Number(v) })}
              />
              <div className="mini-note">
                위치 ({(-(led.gap + led.offsetX)).toFixed(2)}, {(single.ledIndex - (led.count - 1) / 2) * led.pitch + led.offsetY}, {led.offsetZ}) mm
              </div>
            </div>
            <div className="mode-col grow">
              <RangeField
                label="Horizontal θ"
                unit="deg"
                min={-90}
                max={90}
                step={0.5}
                digits={1}
                value={single.thetaDeg}
                onChange={(v) => setSingle({ thetaDeg: v })}
                hint="X축 기준 수평 발사각입니다."
                testId="single-theta"
              />
              <RangeField
                label="Vertical φ"
                unit="deg"
                min={-90}
                max={90}
                step={0.5}
                digits={1}
                value={single.phiDeg}
                onChange={(v) => setSingle({ phiDeg: v })}
                hint="X축 기준 수직 발사각입니다."
                testId="single-phi"
              />
            </div>
            <div className="mode-col narrow">
              <Field label="θ" unit="deg">
                <NumberInput
                  value={single.thetaDeg}
                  min={-90}
                  max={90}
                  digits={1}
                  onChange={(v) => setSingle({ thetaDeg: v })}
                />
              </Field>
              <Field label="φ" unit="deg">
                <NumberInput
                  value={single.phiDeg}
                  min={-90}
                  max={90}
                  digits={1}
                  onChange={(v) => setSingle({ phiDeg: v })}
                />
              </Field>
            </div>
            <div className="mode-hint">
              <span className="hint-title">단일 광선</span>
              뷰포트에서 구간을 클릭하면 우측 Inspector에 입사·굴절·반사각과 파워가 표시됩니다.
              θ/φ는 월드 좌표계 기준 절대 발사각입니다.
            </div>
          </div>
        )}

        {tab === 'rays' && mode === 'fan' && (
          <div className="mode-body fan-body">
            <div className="mode-col">
              <SelectField
                label="Source LED"
                value={String(fan.ledIndex)}
                options={ledOptions}
                onChange={(v) => setFan({ ledIndex: Number(v) })}
              />
              <Segmented
                value={fan.axis}
                ariaLabel="팬 축"
                options={[
                  { value: 'horizontal' as const, label: 'Horizontal' },
                  { value: 'vertical' as const, label: 'Vertical' },
                  { value: 'combined' as const, label: 'Combined 3D' },
                ]}
                onChange={(v) => setFan({ axis: v })}
              />
            </div>
            <div className="mode-col grow">
              <div className="field-grid">
                <Field label="Start" unit="deg">
                  <NumberInput
                    value={fan.startDeg}
                    min={-180}
                    max={180}
                    digits={1}
                    onChange={(v) => setFan({ startDeg: v })}
                  />
                </Field>
                <Field label="End" unit="deg">
                  <NumberInput
                    value={fan.endDeg}
                    min={-180}
                    max={180}
                    digits={1}
                    onChange={(v) => setFan({ endDeg: v })}
                  />
                </Field>
                <Field label="Step" unit="deg">
                  <NumberInput
                    value={fan.stepDeg}
                    min={0.1}
                    max={45}
                    digits={1}
                    onChange={(v) => setFan({ stepDeg: v })}
                  />
                </Field>
              </div>
              {fan.axis === 'combined' && (
                <div className="field-grid">
                  <Field label="φ start" unit="deg">
                    <NumberInput
                      value={fan.phiStartDeg}
                      min={-90}
                      max={90}
                      digits={1}
                      onChange={(v) => setFan({ phiStartDeg: v })}
                    />
                  </Field>
                  <Field label="φ end" unit="deg">
                    <NumberInput
                      value={fan.phiEndDeg}
                      min={-90}
                      max={90}
                      digits={1}
                      onChange={(v) => setFan({ phiEndDeg: v })}
                    />
                  </Field>
                  <Field label="φ step" unit="deg">
                    <NumberInput
                      value={fan.phiStepDeg}
                      min={0.1}
                      max={45}
                      digits={1}
                      onChange={(v) => setFan({ phiStepDeg: v })}
                    />
                  </Field>
                </div>
              )}
            </div>
            <div className="mode-hint">
              <span className="hint-title">팬 광선</span>
              설정한 각도 범위에 일정 간격으로 광선을 발사합니다. 각도별 색상으로 구분되며, Combined는
              3D 팬(θ × φ)을 생성합니다.
            </div>
          </div>
        )}

        {tab === 'rays' && mode === 'distribution' && (
          <div className="mode-body dist-body">
            <div className="mode-col">
              <div className="field-grid">
                <Field label="Ray count">
                  <NumberInput
                    value={project.simulation.rayCount}
                    min={1}
                    max={1000000}
                    digits={0}
                    onChange={(v) => update((p) => void (p.simulation.rayCount = Math.round(v)))}
                    testId="distribution-ray-count"
                  />
                </Field>
                <Field label="Seed">
                  <NumberInput
                    value={project.simulation.randomSeed}
                    min={0}
                    max={2147483647}
                    digits={0}
                    onChange={(v) => update((p) => void (p.simulation.randomSeed = Math.round(v)))}
                  />
                </Field>
              </div>
              <div className="mini-note">
                {led.distribution.kind === 'lambertian' ? 'Lambertian' : led.distribution.kind} ·
                half {led.distribution.halfIntensityAngleDeg}° · cut-off {led.distribution.cutoffAngleDeg}°
                {led.distribution.axis !== 'both' ? ` · ${led.distribution.axis}` : ''}
              </div>
            </div>

            <div className="mode-col grow">
              <PolarProfile project={project} />
            </div>

            <div className="mode-col csv-col">
              {led.distribution.kind === 'custom' ? (
                <>
                  <div className="csv-actions">
                    <button type="button" className="btn" onClick={() => csvRef.current?.click()}>
                      CSV 불러오기
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        update((p) => {
                          p.lightSources[0].distribution.custom = demoCustomDistribution();
                          p.lightSources[0].distribution.customName = 'demo-half-41deg';
                          p.lightSources[0].distribution.kind = 'custom';
                        })
                      }
                    >
                      샘플 배광
                    </button>
                  </div>
                  <div className="csv-path">
                    {led.distribution.customName ?? 'custom.csv'} · {custom.length} rows
                  </div>
                  {customValidation && (
                    <div className={`csv-msg ${customValidation.valid ? 'ok' : 'bad'}`}>
                      {customValidation.valid ? '검증 통과' : customValidation.errors[0]}
                      {customValidation.warnings.length > 0 && (
                        <span className="csv-warn"> · 경고 {customValidation.warnings.length}건</span>
                      )}
                    </div>
                  )}
                  {customValidation && customValidation.warnings.length > 0 && (
                    <ul className="csv-warnings">
                      {customValidation.warnings.slice(0, 3).map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                  <input
                    ref={csvRef}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden-file"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const text = await file.text();
                      try {
                        const { samples, validation } = parseDistributionCsv(text);
                        if (!validation.valid) {
                          window.alert(`CSV 검증 실패\n${validation.errors.join('\n')}`);
                          return;
                        }
                        update((p) => {
                          p.lightSources[0].distribution.custom = samples;
                          p.lightSources[0].distribution.customName = file.name;
                          p.lightSources[0].distribution.kind = 'custom';
                        });
                      } catch (err) {
                        window.alert((err as Error).message);
                      }
                      e.target.value = '';
                    }}
                  />
                </>
              ) : (
                <div className="mode-hint tight">
                  <span className="hint-title">배광 모델</span>
                  좌측 ‘배광 모델’에서 Lambertian · Generalized · Uniform · Custom을 선택합니다.
                  Custom은 <code>theta_deg,phi_deg,relative_intensity</code> 헤더의 CSV를 사용합니다.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
