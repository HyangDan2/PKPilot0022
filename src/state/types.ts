import type { FanAxis } from '../engine/emission';
import type { ViewSettings } from '../viewport/Workbench';

export type { ViewSettings };

export type RayMode = 'single' | 'fan' | 'distribution';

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
  sectionEnabled: false,
  sectionX: 15,
  colorMode: 'emission-angle',
  rayOpacity: 0.55,
  displayRays: 60,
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
