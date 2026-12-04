import type { KpiReport } from '../engine/analysis';
import type { ResultStatus } from '../state/resultLifecycle';

interface StatusBarProps {
  status: string;
  kpi: KpiReport | null;
  resultStatus: ResultStatus;
  running: boolean;
  message: string | null;
  /** Set while the Sweep workspace is open: the trace KPI block is hidden. */
  sweep?: { cases: number; excluded: number; elapsedMs: number; status: ResultStatus } | null;
}

const pct = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(2)} %`;

const uniformity = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(1)} %`;

/**
 * WO-R1-RC2 §1.2 / WP-02 — bottom status strip. It replaces the old bottom
 * panel: Status · Coupling · Uniformity · Mixing Distance, with the result
 * status (current / stale / cancelled) and the engine version.
 */
export function StatusBar({ status, kpi, resultStatus, running, message, sweep }: StatusBarProps) {
  const stale = resultStatus === 'stale';
  const mixing = kpi
    ? kpi.mixing.status === 'achieved'
      ? `${kpi.mixing.distanceMm!.toFixed(2)} mm`
      : kpi.mixing.status === 'insufficient-sampling'
        ? 'Sampling 부족'
        : '미달'
    : '—';
  return (
    <footer className="statusbar" data-testid="statusbar">
      <span className="sb-status" title={message ?? status}>
        {message ?? status}
      </span>
      <span className="sb-metrics">
        {sweep ? (
          <>
            <span className="sb-item">
              <em>Sweep cases</em>
              <strong>{sweep.cases}</strong>
            </span>
            <span className="sb-item">
              <em>Excluded</em>
              <strong className={sweep.excluded > 0 ? 'is-stale' : ''}>{sweep.excluded}</strong>
            </span>
            <span className="sb-item">
              <em>Elapsed</em>
              <strong>{Math.round(sweep.elapsedMs).toLocaleString()} ms</strong>
            </span>
          </>
        ) : (
          <>
        <span className="sb-item">
          <em>Coupling</em>
          <strong>{kpi ? pct(kpi.couplingEfficiency) : '—'}</strong>
        </span>
        <span className="sb-item">
          <em>Uniformity · edge</em>
          <strong className={stale ? 'is-stale' : ''}>
            {kpi ? uniformity(kpi.shadingEdgeUniformity?.uniformity ?? null) : '—'}
          </strong>
        </span>
        <span className="sb-item">
          <em>Uniformity · ROI end</em>
          <strong className={stale ? 'is-stale' : ''}>
            {kpi ? uniformity(kpi.uniformity?.uniformity ?? null) : '—'}
          </strong>
        </span>
        <span className="sb-item">
          <em>Mixing Distance</em>
          <strong className={stale ? 'is-stale' : ''}>{mixing}</strong>
        </span>
        <span className="sb-item">
          <em>Guided Power</em>
          <strong>{kpi ? `${kpi.guidedPower.toFixed(3)} W` : '—'}</strong>
        </span>
          </>
        )}
      </span>
      <span className={`sb-state ${sweep ? sweep.status : resultStatus}`}>
        {running ? 'RUNNING' : (sweep ? sweep.status : resultStatus).toUpperCase()}
      </span>
      <span className="sb-engine">GEISLI Engine v2.0</span>
    </footer>
  );
}
