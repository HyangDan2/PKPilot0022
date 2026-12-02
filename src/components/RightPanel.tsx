import { useEffect, useRef } from 'react';
import { CLASSIFICATION_CODE, SURFACE_LABEL } from '../engine/constants';
import type { KpiReport } from '../engine/analysis';
import type { EnergyReport, RayPath, TraceResult } from '../engine/types';
import { RAY_CLASSIFICATION_LABEL } from '../engine/types';
import { CLASSIFICATION_COLORS } from '../render/colors';
import type { SelectionState } from '../state/types';

interface RightPanelProps {
  result: TraceResult | null;
  kpi: KpiReport | null;
  selection: SelectionState | null;
  onSelectSegment: (index: number) => void;
  onClearSelection: () => void;
  running: boolean;
}

const INTERACTION_NAMES: Record<string, string> = {
  emission: 'Emission',
  'refraction-in': 'Refraction in',
  'refraction-out': 'Refraction out',
  'fresnel-reflect': 'Fresnel reflection',
  tir: 'Total internal reflection',
  'specular-reflect': 'Specular reflection',
  'lambertian-reflect': 'Lambertian reflection',
  absorption: 'Absorption',
  escape: 'Escape',
  termination: 'Termination',
};

const pct = (value: number, total: number): string =>
  total > 0 ? `${((value / total) * 100).toFixed(2)} %` : '—';

const fmt = (value: number, digits = 4): string =>
  Math.abs(value) >= 1000 ? value.toFixed(0) : value.toFixed(digits);

const pwr = (value: number): string => {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (Math.abs(value) < 0.001) return value.toExponential(2);
  return value.toFixed(4);
};

function EnergyBar({ energy }: { energy: EnergyReport }) {
  const total = Math.max(1e-12, energy.initial);
  const parts = [
    { key: 'top', label: 'Top leakage', value: energy.topLeakage, color: '#f97316' },
    { key: 'bottom', label: 'Bottom leakage', value: energy.bottomLeakage, color: '#ef4444' },
    { key: 'side', label: 'Side leakage', value: energy.sideLeakage, color: '#10b981' },
    { key: 'absorbed', label: 'Absorbed', value: energy.absorbed, color: '#6b7280' },
    { key: 'terminated', label: 'Terminated', value: energy.terminated, color: '#94a3b8' },
    { key: 'residual', label: 'Residual', value: energy.residual, color: '#cbd5e1' },
  ];
  return (
    <div className="energy-block">
      <div className="energy-bar" role="img" aria-label="에너지 수지">
        {parts.map((p) => (
          <span
            key={p.key}
            className="energy-seg"
            style={{ width: `${Math.max(0, (p.value / total) * 100)}%`, background: p.color }}
            title={`${p.label}: ${pct(p.value, total)}`}
          />
        ))}
      </div>
      <div className="energy-legend">
        {parts.map((p) => (
          <span key={p.key} className="energy-item">
            <i style={{ background: p.color }} />
            <span className="energy-name">{p.label}</span>
            <span className="energy-val">{pct(p.value, total)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function SegmentDetail({ path, index }: { path: RayPath; index: number }) {
  const seg = path.segments[index];
  if (!seg) return null;
  const rows: Array<[string, string]> = [
    ['Start', `(${seg.start.x.toFixed(3)}, ${seg.start.y.toFixed(3)}, ${seg.start.z.toFixed(3)}) mm`],
    ['End', `(${seg.end.x.toFixed(3)}, ${seg.end.y.toFixed(3)}, ${seg.end.z.toFixed(3)}) mm`],
    ['Surface ID', `${seg.surfaceId} · ${seg.surfaceLabel}`],
    ['Medium', seg.medium === 'lgp' ? 'LGP (n = ' + (seg.n1 ?? 1.49).toFixed(3) + ')' : 'Air (n = 1.000)'],
    ['Length', `${seg.length.toFixed(4)} mm`],
    ['Incident angle', seg.incidentAngleDeg == null ? '—' : `${seg.incidentAngleDeg.toFixed(3)}°`],
    ['Refraction angle', seg.refractionAngleDeg == null ? '—' : `${seg.refractionAngleDeg.toFixed(3)}°`],
    ['Reflection angle', seg.reflectionAngleDeg == null ? '—' : `${seg.reflectionAngleDeg.toFixed(3)}°`],
    [
      'Fresnel R / T',
      seg.fresnelReflectance == null
        ? '—'
        : `${(seg.fresnelReflectance * 100).toFixed(3)} % / ${((1 - seg.fresnelReflectance) * 100).toFixed(3)} %`,
    ],
    ['Incident power', `${pwr(seg.incidentPower)} W`],
    ['Reflected power', `${pwr(seg.reflectedPower)} W`],
    ['Transmitted power', `${pwr(seg.transmittedPower)} W`],
    ['Absorbed power', `${pwr(seg.absorbedPower)} W`],
    ['Interaction', INTERACTION_NAMES[seg.interaction] ?? seg.interaction],
  ];
  return (
    <div className="seg-detail">
      <div className="seg-detail-head">
        <span>Segment #{index}</span>
        <span className="tag">{seg.interaction}</span>
      </div>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="kv">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RayInspector({
  selection,
  onSelectSegment,
  onClearSelection,
}: {
  selection: SelectionState;
  onSelectSegment: (index: number) => void;
  onClearSelection: () => void;
}) {
  const { path, segmentIndex } = selection;
  const maxPower = path.initialPower;
  const segments = path.segments;
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (segmentIndex == null) return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('.seg-row.active');
    if (!list || !row) return;
    // Scroll only the segment list, never the outer panel.
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
    else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
  }, [segmentIndex, path.id]);
  return (
    <div className="ray-inspector">
      <div className="ri-head">
        <div>
          <div className="ri-title">
            Ray #{path.id}
            <span
              className="badge"
              style={{ background: CLASSIFICATION_COLORS[CLASSIFICATION_CODE[path.classification]] }}
            >
              {RAY_CLASSIFICATION_LABEL[path.classification]}
            </span>
          </div>
          <div className="ri-sub">
            LED #{path.sourceId + 1} · θ {path.emissionThetaDeg.toFixed(2)}° · φ{' '}
            {path.emissionPhiDeg.toFixed(2)}° · {path.termination}
          </div>
        </div>
        <button type="button" className="ghost-btn" onClick={onClearSelection} title="선택 해제">
          ✕
        </button>
      </div>

      <div className="ri-stats">
        <div>
          <span>Initial</span>
          <strong>{pwr(path.initialPower)} W</strong>
        </div>
        <div>
          <span>Final</span>
          <strong>{pwr(path.finalPower)} W</strong>
        </div>
        <div>
          <span>Path</span>
          <strong>{path.pathLength.toFixed(2)} mm</strong>
        </div>
        <div>
          <span>Bounces</span>
          <strong>{path.internalReflections + path.tirCount}</strong>
        </div>
      </div>

      {segmentIndex != null && <SegmentDetail path={path} index={segmentIndex} />}

      <div className="ri-segments" ref={listRef}>
        {segments.map((seg, i) => {
          const active = i === segmentIndex;
          const share = maxPower > 0 ? Math.max(0.02, seg.incidentPower / maxPower) : 0;
          return (
            <button
              key={`${i}-${seg.surfaceId}-${seg.branch}`}
              type="button"
              className={`seg-row ${active ? 'active' : ''}`}
              onClick={() => onSelectSegment(i)}
              data-testid={`segment-row-${i}`}
            >
              <span className="seg-index">{i}</span>
              <span className="seg-surface" title={seg.surfaceLabel}>
                {seg.surfaceId === 0 ? 'Free space' : SURFACE_LABEL[seg.surfaceId] ?? seg.surfaceLabel}
              </span>
              <span className={`seg-type t-${seg.interaction.replace(/[^a-z]/g, '')}`}>
                {seg.interaction === 'tir' ? 'TIR' : seg.interaction.replace('-', ' ')}
              </span>
              <span className="seg-power" title="Incident power">
                {pwr(seg.incidentPower)}
              </span>
              <span className="seg-meter">
                <i style={{ width: `${share * 100}%` }} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RightPanel({ result, kpi, selection, onSelectSegment, onClearSelection, running }: RightPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hadSelection = useRef(false);

  useEffect(() => {
    if (hadSelection.current && !selection) {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
    hadSelection.current = Boolean(selection);
  }, [selection]);

  const energy = result?.energy ?? null;
  const summary = result?.summary ?? null;
  const stats = result?.stats ?? null;
  const initial = energy?.initial ?? 0;

  return (
    <div className="panel panel-right">
      <div className="panel-head">
        <span className="panel-title">KPI · Inspector</span>
        <span className="panel-note">{running ? '연산 중…' : '실시간'}</span>
      </div>
      <div className="panel-scroll" ref={scrollRef}>
        <div className="kpi-block">
          <div className="kpi-row kpi-primary">
            <span>입력 광속 (Initial)</span>
            <strong>{energy ? `${energy.initial.toFixed(3)} W` : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>결합 광속 (Coupled)</span>
            <strong>{energy ? `${energy.coupledPower.toFixed(3)} W` : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>결합 효율 (Coupling)</span>
            <strong className="accent">{energy ? pct(energy.coupledPower, initial) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Reflector-assisted coupling</span>
            <strong>{kpi ? pct(kpi.reflectorCoupledPower, kpi.initialPower) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Guided power @ Detector</span>
            <strong>{kpi ? `${kpi.guidedPower.toFixed(4)} W` : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Detector power density</span>
            <strong>{kpi ? `${kpi.guidedPowerDensity.toExponential(2)} W/mm²` : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Uniformity (min/max) @ ROI end</span>
            <strong>{kpi?.uniformity ? kpi.uniformity.uniformity.toFixed(4) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>CV · Hot spot</span>
            <strong>
              {kpi?.uniformity ? `${kpi.uniformity.cv.toFixed(3)} · ${kpi.uniformity.hotSpot.toFixed(2)}` : '—'}
            </strong>
          </div>
          <div className="kpi-row">
            <span>Optical mixing distance</span>
            <strong>
              {kpi?.mixing.distanceMm == null
                ? kpi
                  ? '미달'
                  : '—'
                : `${kpi.mixing.distanceMm.toFixed(2)} mm`}
            </strong>
          </div>
          {kpi?.uniformity && (
            <div className="kpi-footnote">
              U basis: ROI {kpi.roi.x0}–{kpi.roi.x1} mm · station X {kpi.uniformityStationX?.toFixed(1) ?? '—'} mm ·{' '}
              {kpi.uniformityBins ?? '—'} Y bins · {kpi.rayCount.toLocaleString()} rays · noise ±
              {(kpi.uniformity.relNoise * 100).toFixed(1)} %
            </div>
          )}
          <div className="kpi-row">
            <span>Top leakage</span>
            <strong>{energy ? pct(energy.topLeakage, initial) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Bottom leakage</span>
            <strong>{energy ? pct(energy.bottomLeakage, initial) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>Side leakage</span>
            <strong>{energy ? pct(energy.sideLeakage, initial) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>흡수 (Absorbed)</span>
            <strong>{energy ? pct(energy.absorbed, initial) : '—'}</strong>
          </div>
          <div className="kpi-row">
            <span>종료·잔여 (Residual)</span>
            <strong>{energy ? pct(energy.terminated + energy.residual, initial) : '—'}</strong>
          </div>
          <div className={`kpi-row kpi-balance ${energy && Math.abs(energy.relativeError) < 1e-6 ? 'ok' : ''}`}>
            <span>에너지 수지 오차</span>
            <strong>{energy ? `${(energy.relativeError * 100).toExponential(2)} %` : '—'}</strong>
          </div>
        </div>

        <div className="divider" />

        <div className="kpi-grid">
          <div>
            <span>연산 광선</span>
            <strong>{summary ? summary.rays.toLocaleString() : '—'}</strong>
          </div>
          <div>
            <span>세그먼트</span>
            <strong>{summary ? summary.segments.toLocaleString() : '—'}</strong>
          </div>
          <div>
            <span>소요 시간</span>
            <strong>
              {stats ? (stats.elapsedMs < 1 ? '<1 ms' : `${fmt(stats.elapsedMs, 0)} ms`) : '—'}
            </strong>
          </div>
          <div>
            <span>처리량</span>
            <strong>{stats ? `${Math.round(stats.raysPerSecond).toLocaleString()} /s` : '—'}</strong>
          </div>
        </div>

        <div className="divider" />
        <div className="subhead">Ray Inspector</div>
        {selection ? (
          <RayInspector
            selection={selection}
            onSelectSegment={onSelectSegment}
            onClearSelection={onClearSelection}
          />
        ) : (
          <div className="empty-note">
            뷰포트에서 광선을 클릭하면 구간(Segment)별 입사각·굴절각·파워를 확인할 수 있습니다.
          </div>
        )}

        <div className="divider" />

        <div className="subhead">광학 에너지 수지</div>
        {energy ? <EnergyBar energy={energy} /> : <div className="empty-note">시뮬레이션을 실행해 주세요.</div>}

        <div className="divider" />

        <div className="subhead">광선 분류</div>
        {summary ? (
          <div className="class-list">
            {Object.entries(summary.byClassification).map(([key, count]) => (
              <div className="class-row" key={key}>
                <i
                  style={{
                    background:
                      CLASSIFICATION_COLORS[
                        CLASSIFICATION_CODE[key as keyof typeof CLASSIFICATION_CODE]
                      ],
                  }}
                />
                <span>{RAY_CLASSIFICATION_LABEL[key as RayPath['classification']]}</span>
                <strong>{count.toLocaleString()}</strong>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-note">—</div>
        )}

      </div>
    </div>
  );
}
