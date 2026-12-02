import { useEffect, useRef } from 'react';
import { CLASSIFICATION_CODE, SURFACE_LABEL } from '../engine/constants';
import type { RayPath } from '../engine/types';
import { RAY_CLASSIFICATION_LABEL } from '../engine/types';
import { CLASSIFICATION_COLORS } from '../render/colors';
import type { SelectionState } from '../state/types';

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

const pwr = (value: number): string => {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (Math.abs(value) < 0.001) return value.toExponential(2);
  return value.toFixed(4);
};

function SegmentDetail({ path, index }: { path: RayPath; index: number }) {
  const seg = path.segments[index];
  if (!seg) return null;
  const rows: Array<[string, string]> = [
    ['Start', `(${seg.start.x.toFixed(3)}, ${seg.start.y.toFixed(3)}, ${seg.start.z.toFixed(3)}) mm`],
    ['End', `(${seg.end.x.toFixed(3)}, ${seg.end.y.toFixed(3)}, ${seg.end.z.toFixed(3)}) mm`],
    ['Surface ID', `${seg.surfaceId} · ${seg.surfaceLabel}`],
    ['Medium', seg.medium === 'lgp' ? `LGP (n = ${(seg.n1 ?? 1.49).toFixed(3)})` : 'Air (n = 1.000)'],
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

/**
 * WO-R1-RC2 WP-03 §3.3 — Ray Inspector. It is only mounted when a ray or a ray
 * segment is selected; the Trace workspace never shows it by default.
 */
export function RayInspectorPanel({
  selection,
  onSelectSegment,
  onClearSelection,
  variant = 'drawer',
}: {
  selection: SelectionState;
  onSelectSegment: (index: number) => void;
  onClearSelection: () => void;
  variant?: 'drawer' | 'sheet';
}) {
  const { path, segmentIndex } = selection;
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (segmentIndex == null) return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('.seg-row.active');
    if (!list || !row) return;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
    else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
  }, [segmentIndex, path.id]);

  const seg = segmentIndex != null ? path.segments[segmentIndex] : null;

  return (
    <aside className={`inspector ${variant}`} data-testid="ray-inspector">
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

      {seg && (
        <div className="ri-selected">
          <span className="ri-selected-head">Selected interaction</span>
          <div className="ri-selected-grid">
            <span>Source</span>
            <strong>LED #{path.sourceId + 1}</strong>
            <span>Ray / Segment</span>
            <strong>
              #{path.id} / #{segmentIndex}
            </strong>
            <span>Surface</span>
            <strong>
              {seg.surfaceId} · {SURFACE_LABEL[seg.surfaceId] ?? seg.surfaceLabel}
            </strong>
            <span>Incident angle</span>
            <strong>{seg.incidentAngleDeg == null ? '—' : `${seg.incidentAngleDeg.toFixed(2)}°`}</strong>
            <span>Refraction</span>
            <strong>{seg.refractionAngleDeg == null ? '—' : `${seg.refractionAngleDeg.toFixed(2)}°`}</strong>
            <span>Reflection</span>
            <strong>{seg.reflectionAngleDeg == null ? '—' : `${seg.reflectionAngleDeg.toFixed(2)}°`}</strong>
            <span>Interaction</span>
            <strong>{INTERACTION_NAMES[seg.interaction] ?? seg.interaction}</strong>
            <span>Optical power</span>
            <strong>{pwr(seg.incidentPower)} W</strong>
            <span>Propagation</span>
            <strong>{seg.length.toFixed(3)} mm</strong>
          </div>
        </div>
      )}

      {segmentIndex != null && <SegmentDetail path={path} index={segmentIndex} />}

      <div className="ri-segments" ref={listRef}>
        {path.segments.map((s, i) => {
          const active = i === segmentIndex;
          const share = path.initialPower > 0 ? Math.max(0.02, s.incidentPower / path.initialPower) : 0;
          return (
            <button
              key={`${i}-${s.surfaceId}-${s.branch}`}
              type="button"
              className={`seg-row ${active ? 'active' : ''}`}
              onClick={() => onSelectSegment(i)}
              data-testid={`segment-row-${i}`}
            >
              <span className="seg-index">{i}</span>
              <span className="seg-surface" title={s.surfaceLabel}>
                {s.surfaceId === 0 ? 'Free space' : SURFACE_LABEL[s.surfaceId] ?? s.surfaceLabel}
              </span>
              <span className={`seg-type t-${s.interaction.replace(/[^a-z]/g, '')}`}>
                {s.interaction === 'tir' ? 'TIR' : s.interaction.replace('-', ' ')}
              </span>
              <span className="seg-power" title="Incident power">
                {pwr(s.incidentPower)}
              </span>
              <span className="seg-meter">
                <i style={{ width: `${share * 100}%` }} />
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
