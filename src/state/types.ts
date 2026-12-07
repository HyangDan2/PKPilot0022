import type { FanAxis } from '../engine/emission';
import type { ViewSettings } from '../viewport/Workbench';

export type { ViewSettings };

export type RayMode = 'single' | 'fan' | 'distribution';

/** WO-R1-RC2 WP-01 — four purpose-built workspaces. */
export type WorkspaceId = 'design' | 'trace' | 'analysis' | 'sweep';

export const WORKSPACES: Array<{ id: WorkspaceId; label: string; hint: string }> = [
  { id: 'design', label: 'Design', hint: '광학 구조 및 객체 설정' },
  { id: 'trace', label: 'Trace', hint: '발사각 제어 및 광선 전파 분석' },
  { id: 'analysis', label: 'Analysis', hint: 'Detector 및 광학 성능 평가' },
  { id: 'sweep', label: 'Sweep', hint: '설계 변수별 비교 분석' },
];

/** Design workspace object selection (tree, viewport and drawer share it). */
export type ObjectSelectionKind =
  | 'lgp'
  | 'material'
  | 'led-geometry'
  | 'led-emission'
  | 'reflector'
  | 'shading'
  | 'detectors'
  | 'detector'
  | 'part'
  | 'serration'
  | 'extraction'
  | 'solver'
  | 'analysis';

export interface ObjectSelection {
  kind: ObjectSelectionKind;
  detectorId?: string;
  /** CP1 — selected CAD Part (guards, imported parts, …). */
  partId?: string;
}

export interface SingleRayConfig {
  ledIndex: number;
  thetaDeg: number;
  phiDeg: number;
}

export interface FanRayConfig {
  axis: FanAxis;
  ledIndex: number;
  startDeg: number;
  endDeg: number;
  stepDeg: number;
  phiStartDeg: number;
  phiEndDeg: number;
  phiStepDeg: number;
}

export interface DistributionRunConfig {
  rayCount: number;
  seed: number;
}

export interface SelectionState {
  rayIndex: number;
  segmentIndex: number | null;
  path: import('../engine/types').RayPath;
  origin: RayMode;
}

export type ThemeName = 'light' | 'dark';

export const DEFAULT_VIEW: ViewSettings = {
  projection: 'perspective',
  preset: 'iso',
  showGrid: true,
  showAxes: true,
  showLabels: true,
  lgpOpacity: 0.12,
  showReflector: true,
  showRays: true,
  showShading: true,
  showLgp: true,
  showDetectors: true,
  showGuards: true,
  sectionEnabled: false,
  sectionX: 15,
  colorMode: 'emission-angle',
  rayOpacity: 0.55,
  displayRays: 60,
  patternVisualization: 'none',
  fitRequest: 0,
};

export const DEFAULT_SINGLE: SingleRayConfig = { ledIndex: 2, thetaDeg: 0, phiDeg: 30 };

export const DEFAULT_FAN: FanRayConfig = {
  axis: 'vertical',
  ledIndex: 2,
  startDeg: -40,
  endDeg: 40,
  stepDeg: 4,
  phiStartDeg: -40,
  phiEndDeg: 40,
  phiStepDeg: 10,
};

export const DEFAULT_DISTRIBUTION: DistributionRunConfig = { rayCount: 10000, seed: 20261202 };
