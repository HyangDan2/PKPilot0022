/**
 * Lightweight engineering charts (SVG + canvas, no external chart library).
 * All charts are static SVG so they can be exported as PNG.
 */
import { useEffect, useMemo, useRef } from 'react';
import { cellDensities } from '../engine/analysis';
import type { DetectorGrid } from '../engine/detector';

const PAD = { left: 46, right: 14, top: 26, bottom: 30 };
const W = 520;

export interface Point {
  x: number;
  y: number;
}

export interface Series {
  label: string;
  color: string;
  points: Point[];
  dashed?: boolean;
  width?: number;
}

const finite = (v: number): boolean => Number.isFinite(v);

function extent(series: Series[], axis: 'x' | 'y'): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    for (const p of s.points) {
      if (!finite(p[axis])) continue;
      min = Math.min(min, p[axis]);
      max = Math.max(max, p[axis]);
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) return [min - 1, max + 1];
  return [min, max];
}

const niceTicks = (min: number, max: number, count = 4): number[] => {
  const span = max - min;
  if (!(span > 0)) return [min];
  const rough = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.ceil(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) out.push(Number(v.toPrecision(10)));
  return out;
};

const fmt = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs === 0) return '0';
  if (abs >= 1e4 || abs < 1e-3) return v.toExponential(1);
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return v.toFixed(1);
  return v.toFixed(2);
};

export function LineChart({
  title,
  series,
  xLabel,
  yLabel,
  xDomain,
  yDomain,
  threshold,
  markerX,
  height = 190,
  testId,
  emptyLabel = '데이터 없음',
}: {
  title: string;
  series: Series[];
  xLabel: string;
  yLabel: string;
  xDomain?: [number, number];
  yDomain?: [number, number];
  threshold?: number;
  markerX?: number | null;
  height?: number;
  testId?: string;
  emptyLabel?: string;
}): JSX.Element {
  const [x0, x1] = xDomain ?? extent(series, 'x');
  let [y0, y1] = yDomain ?? extent(series, 'y');
  if (y0 === y1) {
    y0 -= 1;
    y1 += 1;
  }
  const hasData = series.some((s) => s.points.length > 0);
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const sx = (x: number): number => PAD.left + ((x - x0) / (x1 - x0)) * innerW;
  const sy = (y: number): number => PAD.top + innerH - ((y - y0) / (y1 - y0)) * innerH;
  const yTicks = niceTicks(y0, y1, 4);
  const xTicks = niceTicks(x0, x1, 5);

  return (
    <figure className="chart" data-testid={testId}>
      <figcaption className="chart-title">{title}</figcaption>
      {!hasData ? (
        <div className="chart-empty">{emptyLabel}</div>
      ) : (
        <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={title} className="chart-svg">
          {yTicks.map((t) => (
            <g key={`y-${t}`}>
              <line className="grid-line" x1={PAD.left} x2={W - PAD.right} y1={sy(t)} y2={sy(t)} />
              <text className="tick-label" x={PAD.left - 6} y={sy(t) + 3} textAnchor="end">
                {fmt(t)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <g key={`x-${t}`}>
              <line className="axis-line" x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={PAD.top + innerH} />
              <text className="tick-label" x={sx(t)} y={height - PAD.bottom + 12} textAnchor="middle">
                {fmt(t)}
              </text>
            </g>
          ))}
          {threshold != null && threshold >= y0 && threshold <= y1 && (
            <line
              className="chart-threshold"
              x1={PAD.left}
              x2={W - PAD.right}
              y1={sy(threshold)}
              y2={sy(threshold)}
            />
          )}
          {markerX != null && markerX >= x0 && markerX <= x1 && (
            <g>
              <line className="chart-marker" x1={sx(markerX)} x2={sx(markerX)} y1={PAD.top} y2={PAD.top + innerH} />
              <text className="tick-label" x={sx(markerX) + 4} y={PAD.top + 10}>
                {fmt(markerX)}
              </text>
            </g>
          )}
          {series.map((s) => {
            const d = s.points
              .filter((p) => finite(p.x) && finite(p.y))
              .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(2)},${sy(p.y).toFixed(2)}`)
              .join(' ');
            return (
              <path
                key={s.label}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width ?? 1.7}
                strokeDasharray={s.dashed ? '4 3' : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}
          <line className="axis-line" x1={PAD.left} x2={W - PAD.right} y1={PAD.top + innerH} y2={PAD.top + innerH} />
          <text className="axis-label" x={PAD.left + innerW / 2} y={height - 4} textAnchor="middle">
            {xLabel}
          </text>
          <text className="axis-label" x={10} y={PAD.top + innerH / 2} textAnchor="middle" transform={`rotate(-90 10 ${PAD.top + innerH / 2})`}>
            {yLabel}
          </text>
        </svg>
      )}
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.label} className="legend-item">
              <i style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}

export interface BarItem {
  label: string;
  value: number;
  color?: string;
  suffix?: string;
}

export function BarChart({
  title,
  items,
  height,
  testId,
  unit,
}: {
  title: string;
  items: BarItem[];
  height?: number;
  testId?: string;
  unit?: string;
}): JSX.Element {
  const max = Math.max(1e-12, ...items.map((i) => Math.abs(i.value)));
  const rowH = 19;
  const h = height ?? Math.max(90, items.length * rowH + 18);
  return (
    <figure className="chart" data-testid={testId}>
      <figcaption className="chart-title">{title}</figcaption>
      <div className="bar-chart" style={{ minHeight: h }}>
        {items.map((item) => {
          const pct = Math.max(0, (Math.abs(item.value) / max) * 100);
          return (
            <div className="bar-row" key={item.label}>
              <span className="bar-label" title={item.label}>
                {item.label}
              </span>
              <span className="bar-track">
                <i style={{ width: `${pct}%`, background: item.color ?? 'var(--accent)' }} />
              </span>
              <span className="bar-value">
                {fmt(item.value)}
                {unit ?? item.suffix ?? ''}
              </span>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

export function ScatterChart({
  title,
  points,
  xLabel,
  yLabel,
  testId,
  highlight,
}: {
  title: string;
  points: Array<{ x: number; y: number; label: string; best?: boolean }>;
  xLabel: string;
  yLabel: string;
  testId?: string;
  highlight?: { x: number; y: number; label: string } | null;
}): JSX.Element {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs, 0);
  const x1 = Math.max(...xs, 1);
  const y0 = Math.min(...ys, 0);
  const y1 = Math.max(...ys, 1);
  const W2 = W;
  const H2 = 230;
  const innerW = W2 - PAD.left - PAD.right;
  const innerH = H2 - PAD.top - PAD.bottom;
  const sx = (x: number): number => PAD.left + ((x - x0) / Math.max(1e-12, x1 - x0)) * innerW;
  const sy = (y: number): number => PAD.top + innerH - ((y - y0) / Math.max(1e-12, y1 - y0)) * innerH;
  return (
    <figure className="chart" data-testid={testId}>
      <figcaption className="chart-title">{title}</figcaption>
      <svg viewBox={`0 0 ${W2} ${H2}`} className="chart-svg" role="img" aria-label={title}>
        {niceTicks(y0, y1, 4).map((t) => (
          <g key={`sy-${t}`}>
            <line className="grid-line" x1={PAD.left} x2={W2 - PAD.right} y1={sy(t)} y2={sy(t)} />
            <text className="tick-label" x={PAD.left - 6} y={sy(t) + 3} textAnchor="end">
              {fmt(t)}
            </text>
          </g>
        ))}
        {niceTicks(x0, x1, 5).map((t) => (
          <g key={`sx-${t}`}>
            <line className="axis-line" x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={PAD.top + innerH} />
            <text className="tick-label" x={sx(t)} y={H2 - PAD.bottom + 12} textAnchor="middle">
              {fmt(t)}
            </text>
          </g>
        ))}
        {points.map((p) => (
          <circle
            key={p.label}
            cx={sx(p.x)}
            cy={sy(p.y)}
            r={p.best ? 5 : 3}
            className={p.best ? 'scatter-best' : 'scatter-dot'}
          >
            <title>{p.label}</title>
          </circle>
        ))}
        {highlight && (
          <text className="tick-label" x={sx(highlight.x) + 7} y={sy(highlight.y) - 7}>
            {highlight.label}
          </text>
        )}
        <text className="axis-label" x={PAD.left + innerW / 2} y={H2 - 4} textAnchor="middle">
          {xLabel}
        </text>
        <text className="axis-label" x={10} y={PAD.top + innerH / 2} textAnchor="middle" transform={`rotate(-90 10 ${PAD.top + innerH / 2})`}>
          {yLabel}
        </text>
      </svg>
    </figure>
  );
}

const COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [0, [10, 12, 40]],
  [0.16, [40, 44, 140]],
  [0.34, [14, 120, 190]],
  [0.52, [40, 185, 150]],
  [0.7, [180, 210, 70]],
  [0.85, [245, 160, 40]],
  [1, [250, 60, 40]],
];

const colorFor = (t: number): string => {
  const v = Math.max(0, Math.min(1, t));
  for (let i = 1; i < COLOR_STOPS.length; i++) {
    if (v <= COLOR_STOPS[i][0]) {
      const [p0, c0] = COLOR_STOPS[i - 1];
      const [p1, c1] = COLOR_STOPS[i];
      const f = (v - p0) / Math.max(1e-9, p1 - p0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f);
      return `rgb(${r},${g},${b})`;
    }
  }
  const last = COLOR_STOPS[COLOR_STOPS.length - 1][1];
  return `rgb(${last[0]},${last[1]},${last[2]})`;
};

export function colorLegendCss(): string {
  return COLOR_STOPS.map(([p]) => `${colorFor(p)} ${Math.round(p * 100)}%`).join(', ');
}

/** 2-D detector heatmap with a fixed, user-lockable colour range. */
export function DetectorHeatmap({
  grid,
  range,
  title,
  testId,
  height = 230,
}: {
  grid: DetectorGrid;
  range: { min: number; max: number } | null;
  title?: string;
  testId?: string;
  height?: number;
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const values = useMemo(() => cellDensities(grid), [grid]);
  const autoMax = useMemo(() => {
    let max = 0;
    for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]);
    return max > 0 ? max : 1;
  }, [values]);
  const lo = range ? range.min : 0;
  const hi = range ? Math.max(range.max, range.min + 1e-12) : autoMax;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 520;
    const cssH = height;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const padL = 44;
    const padB = 26;
    const padT = 8;
    const padR = 8;
    const plotW = cssW - padL - padR;
    const plotH = cssH - padT - padB;
    const cw = plotW / grid.nu;
    const ch = plotH / grid.nv;
    for (let iv = 0; iv < grid.nv; iv++) {
      for (let iu = 0; iu < grid.nu; iu++) {
        const i = iv * grid.nu + iu;
        const t = (values[i] - lo) / (hi - lo);
        ctx.fillStyle = values[i] <= 0 ? 'rgba(120,120,140,0.12)' : colorFor(t);
        ctx.fillRect(padL + iu * cw, padT + (grid.nv - 1 - iv) * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, plotW, plotH);
    // axis labels
    ctx.fillStyle = 'currentColor';
    ctx.font = '10px -apple-system, "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const v = grid.vMin + ((grid.nv - 1 - k * (grid.nv - 1) / 4) / (grid.nv - 1)) * (grid.vMax - grid.vMin);
      const y = padT + (k / 4) * plotH;
      ctx.fillText(v.toFixed(2), padL - 5, y);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k <= 4; k++) {
      const u = grid.uMin + (k / 4) * (grid.uMax - grid.uMin);
      ctx.fillText(u.toFixed(2), padL + (k / 4) * plotW, padT + plotH + 5);
    }
  }, [grid, values, lo, hi, height]);

  const uLabel = ['X', 'Y', 'Z'][grid.uAxis];
  const vLabel = ['X', 'Y', 'Z'][grid.vAxis];
  return (
    <figure className="chart heatmap-figure" data-testid={testId}>
      <figcaption className="chart-title">
        {title ?? `Detector Heatmap — ${grid.name}`}
        <span className="chart-note">
          {uLabel} × {vLabel} · {grid.nu}×{grid.nv} cells · W/mm²
        </span>
      </figcaption>
      <canvas ref={canvasRef} className="heatmap-canvas" style={{ height }} data-testid={testId ? `${testId}-canvas` : undefined} />
      <div className="colorbar-row">
        <span className="tick-label">{fmt(lo)}</span>
        <span className="colorbar" style={{ background: `linear-gradient(90deg, ${colorLegendCss()})` }} />
        <span className="tick-label">{fmt(hi)}</span>
      </div>
    </figure>
  );
}
