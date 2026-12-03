import type { TraceBuffer } from '../engine/types';

export type RayColorMode =
  | 'emission-angle'
  | 'source'
  | 'power'
  | 'interaction'
  | 'distance'
  | 'classification';

export const RAY_COLOR_MODES: RayColorMode[] = [
  'emission-angle',
  'source',
  'power',
  'interaction',
  'distance',
  'classification',
];

export const RAY_COLOR_MODE_LABEL: Record<RayColorMode, string> = {
  'emission-angle': '방사각 (Emission Angle)',
  source: 'LED 소스 (Source)',
  power: '광학 파워 (Power)',
  interaction: '상호작용 (Interaction)',
  distance: '전파 거리 (Distance)',
  classification: '광선 분류 (Classification)',
};

export type RGB = [number, number, number];

const hexToRgb = (hex: string): RGB => {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

const RAMP: Record<string, string[]> = {
  emission: ['#06b6d4', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444'],
  power: ['#1d4ed8', '#7c3aed', '#db2777', '#f59e0b', '#fde68a'],
  distance: ['#22d3ee', '#3b82f6', '#8b5cf6', '#ec4899'],
};

const SOURCE_COLORS = [
  '#f43f5e',
  '#f59e0b',
  '#22c55e',
  '#06b6d4',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#84cc16',
  '#fb923c',
  '#14b8a6',
];

export const INTERACTION_COLORS: Record<number, string> = {
  0: '#94a3b8', // emission
  1: '#38bdf8', // refraction-in
  2: '#34d399', // refraction-out
  3: '#a78bfa', // fresnel-reflect
  4: '#fbbf24', // tir
  5: '#c4b5fd', // specular-reflect
  6: '#4ade80', // lambertian-reflect
  7: '#ef4444', // absorption
  8: '#64748b', // escape
  9: '#475569', // termination
};

export const INTERACTION_LABEL: Record<number, string> = {
  0: 'Emission',
  1: 'Refraction in',
  2: 'Refraction out',
  3: 'Fresnel reflection',
  4: 'TIR',
  5: 'Specular reflection',
  6: 'Lambertian reflection',
  7: 'Absorption',
  8: 'Escape',
  9: 'Termination',
};

export const CLASSIFICATION_COLORS: Record<number, string> = {
  0: '#22d3ee',
  1: '#a78bfa',
  2: '#3b82f6',
  3: '#fbbf24',
  4: '#f97316',
  5: '#ef4444',
  6: '#10b981',
  7: '#6b7280',
  8: '#94a3b8',
};

export const CLASSIFICATION_LABELS = [
  'Direct Coupling',
  'Reflector-assisted',
  'Internal Reflection',
  'TIR',
  'Top Leakage',
  'Bottom Leakage',
  'Side Leakage',
  'Absorbed',
  'Terminated',
];

const rampCache = new Map<string, RGB[]>();
function rampColors(name: string): RGB[] {
  const cached = rampCache.get(name);
  if (cached) return cached;
  const colors = RAMP[name].map(hexToRgb);
  rampCache.set(name, colors);
  return colors;
}

export function sampleRamp(name: string, t: number): RGB {
  const stops = rampColors(name);
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export interface ColorStats {
  maxEmission: number;
  minPower: number;
  maxPower: number;
  maxDistance: number;
  sources: number;
}

export function bufferStats(buffer: TraceBuffer): ColorStats {
  let maxEmission = 0;
  let minPower = Infinity;
  let maxPower = 0;
  let maxDistance = 0;
  const sources = new Set<number>();
  for (let i = 0; i < buffer.count; i++) {
    maxEmission = Math.max(maxEmission, buffer.emissionAngleDeg[i]);
    const p = buffer.power[i];
    if (p > 0) {
      minPower = Math.min(minPower, p);
      maxPower = Math.max(maxPower, p);
    }
    maxDistance = Math.max(maxDistance, buffer.pathLength[i]);
    sources.add(buffer.sourceId[i]);
  }
  return {
    maxEmission: maxEmission || 90,
    minPower: Number.isFinite(minPower) ? minPower : 1e-6,
    maxPower: maxPower || 1,
    maxDistance: maxDistance || 1,
    sources: sources.size,
  };
}

/** Build an RGB colour per segment for the requested colour mode. */
export function buildSegmentColors(
  buffer: TraceBuffer,
  mode: RayColorMode,
  stats: ColorStats,
  visibleRay: (rayIndex: number) => boolean,
): Float32Array {
  const colors = new Float32Array(buffer.count * 3);
  const logMin = Math.log10(Math.max(1e-12, stats.minPower));
  const logMax = Math.log10(Math.max(stats.minPower * 1.0001, stats.maxPower));
  const span = Math.max(1e-9, logMax - logMin);
  const sourcePalette = SOURCE_COLORS.map(hexToRgb);
  const interactionPalette: Record<number, RGB> = {};
  for (const [k, v] of Object.entries(INTERACTION_COLORS)) interactionPalette[Number(k)] = hexToRgb(v);
  const classPalette: Record<number, RGB> = {};
  for (const [k, v] of Object.entries(CLASSIFICATION_COLORS)) classPalette[Number(k)] = hexToRgb(v);

  for (let i = 0; i < buffer.count; i++) {
    if (!visibleRay(buffer.rayIndex[i])) continue;
    let rgb: RGB;
    switch (mode) {
      case 'emission-angle':
        rgb = sampleRamp('emission', buffer.emissionAngleDeg[i] / Math.max(1, stats.maxEmission));
        break;
      case 'source':
        rgb = sourcePalette[buffer.sourceId[i] % sourcePalette.length];
        break;
      case 'power': {
        const t = (Math.log10(Math.max(1e-12, buffer.power[i])) - logMin) / span;
        rgb = sampleRamp('power', t);
        break;
      }
      case 'interaction':
        rgb = interactionPalette[buffer.interaction[i]] ?? [0.6, 0.6, 0.6];
        break;
      case 'distance':
        rgb = sampleRamp('distance', buffer.pathLength[i] / Math.max(1, stats.maxDistance));
        break;
      case 'classification':
        rgb = classPalette[buffer.classification[i]] ?? [0.6, 0.6, 0.6];
        break;
      default:
        rgb = [0.8, 0.8, 0.8];
    }
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
  }
  return colors;
}

export interface LegendStop {
  color: string;
  label: string;
}

export interface LegendSpec {
  title: string;
  kind: 'gradient' | 'swatches';
  gradient?: string;
  stops: LegendStop[];
}

export function legendSpec(mode: RayColorMode, stats: ColorStats, sourceCount: number): LegendSpec {
  switch (mode) {
    case 'emission-angle':
      return {
        title: '방사각 (deg)',
        kind: 'gradient',
        gradient: `linear-gradient(90deg, ${RAMP.emission.join(', ')})`,
        stops: [
          { color: RAMP.emission[0], label: '0°' },
          { color: RAMP.emission[RAMP.emission.length - 1], label: `${stats.maxEmission.toFixed(0)}°` },
        ],
      };
    case 'power':
      return {
        title: '광학 파워 (W)',
        kind: 'gradient',
        gradient: `linear-gradient(90deg, ${RAMP.power.join(', ')})`,
        stops: [
          { color: RAMP.power[0], label: stats.minPower.toExponential(1) },
          { color: RAMP.power[RAMP.power.length - 1], label: stats.maxPower.toFixed(3) },
        ],
      };
    case 'distance':
      return {
        title: '전파 거리 (mm)',
        kind: 'gradient',
        gradient: `linear-gradient(90deg, ${RAMP.distance.join(', ')})`,
        stops: [
          { color: RAMP.distance[0], label: '0' },
          { color: RAMP.distance[RAMP.distance.length - 1], label: stats.maxDistance.toFixed(1) },
        ],
      };
    case 'source':
      return {
        title: 'LED 소스',
        kind: 'swatches',
        stops: Array.from({ length: Math.max(1, sourceCount) }, (_, i) => ({
          color: SOURCE_COLORS[i % SOURCE_COLORS.length],
          label: `#${i + 1}`,
        })),
      };
    case 'interaction':
      return {
        title: '상호작용',
        kind: 'swatches',
        stops: [
          { color: INTERACTION_COLORS[1], label: 'Refraction in' },
          { color: INTERACTION_COLORS[2], label: 'Refraction out' },
          { color: INTERACTION_COLORS[4], label: 'TIR' },
          { color: INTERACTION_COLORS[3], label: 'Fresnel refl.' },
          { color: INTERACTION_COLORS[6], label: 'Lambertian' },
          { color: INTERACTION_COLORS[7], label: 'Absorption' },
          { color: INTERACTION_COLORS[8], label: 'Escape' },
        ],
      };
    default:
      return {
        title: '광선 분류',
        kind: 'swatches',
        stops: CLASSIFICATION_LABELS.map((label, i) => ({
          color: CLASSIFICATION_COLORS[i],
          label,
        })),
      };
  }
}
