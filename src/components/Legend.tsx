import type { LegendSpec } from '../render/colors';

export function Legend({ spec }: { spec: LegendSpec }) {
  return (
    <div className="legend">
      <div className="legend-title">{spec.title}</div>
      {spec.kind === 'gradient' ? (
        <>
          <div className="legend-bar" style={{ background: spec.gradient }} />
          <div className="legend-ends">
            <span>{spec.stops[0].label}</span>
            <span>{spec.stops[spec.stops.length - 1].label}</span>
          </div>
        </>
      ) : (
        <div className="legend-swatches">
          {spec.stops.map((s) => (
            <span key={s.label} className="legend-swatch">
              <i style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
