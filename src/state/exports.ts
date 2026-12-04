/**
 * Export helpers (WO-09 §13.2): CSV, PNG and JSON, all client-side.
 */
import { cellCentre, detectorPower } from '../engine/detector';
import type { DetectorGrid } from '../engine/detector';
import { profileAlongU } from '../engine/analysis';
import type { KpiReport } from '../engine/analysis';
import { activeLed } from '../engine/project';
import type { ProjectFile } from '../engine/project';
import { intensityAt } from '../engine/distribution';

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(filename: string, text: string, type = 'text/csv'): void {
  downloadBlob(filename, new Blob([text], { type }));
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const stamp = (): string => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

/**
 * LED distribution CSV (`theta_deg,phi_deg,relative_intensity`).
 * Custom samples are exported verbatim; analytic models are sampled on a 2°
 * grid so the file can be re-imported as a custom distribution.
 */
export function distributionCsv(project: ProjectFile): string {
  const spec = activeLed(project).distribution;
  const lines = ['theta_deg,phi_deg,relative_intensity'];
  if (spec.kind === 'custom' && spec.custom.length > 0) {
    for (const s of spec.custom) {
      lines.push(`${s.thetaDeg},${s.phiDeg},${s.relativeIntensity}`);
    }
    return `${lines.join('\n')}\n`;
  }
  for (let phi = -90; phi <= 90; phi += 2) {
    for (let theta = -90; theta <= 90; theta += 2) {
      const value = intensityAt(spec, theta, phi);
      lines.push(`${theta},${phi},${value.toFixed(6)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Detector map CSV — one row per cell with its 3-D centre and flux. */
export function detectorMapCsv(grid: DetectorGrid): string {
  const header = [
    'cell_u_index',
    'cell_v_index',
    'u_mm',
    'v_mm',
    'x_mm',
    'y_mm',
    'z_mm',
    'forward_power_W',
    'backward_power_W',
    'net_power_W',
    'power_density_W_mm2',
    'crossings',
  ].join(',');
  const rows: string[] = [];
  for (let iv = 0; iv < grid.nv; iv++) {
    for (let iu = 0; iu < grid.nu; iu++) {
      const i = iv * grid.nu + iu;
      const c = cellCentre(grid, iu, iv);
      const net = grid.forward[i] - grid.backward[i];
      rows.push(
        [
          iu,
          iv,
          c.u.toFixed(5),
          c.v.toFixed(5),
          c.x.toFixed(5),
          c.y.toFixed(5),
          c.z.toFixed(5),
          grid.forward[i].toExponential(8),
          grid.backward[i].toExponential(8),
          net.toExponential(8),
          (net / grid.cellArea).toExponential(8),
          grid.count[i],
        ].join(','),
      );
    }
  }
  return `${header}\n${rows.join('\n')}\n`;
}

/** LED-pitch (Y) line profile CSV of the primary detector. */
export function lineProfileCsv(grid: DetectorGrid): string {
  const { values, centres } = profileAlongU(grid);
  const lines = ['y_mm,density_W_mm2'];
  for (let i = 0; i < values.length; i++) {
    lines.push(`${centres[i].toFixed(5)},${values[i].toExponential(8)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** KPI summary CSV (one metric per row) for the current simulation. */
export function kpiCsv(kpi: KpiReport): string {
  const rows: Array<[string, string]> = [
    ['initial_power_W', kpi.initialPower.toFixed(9)],
    ['coupled_power_W', kpi.coupledPower.toFixed(9)],
    ['coupling_efficiency', kpi.couplingEfficiency.toFixed(9)],
    ['direct_coupled_power_W', kpi.directCoupledPower.toFixed(9)],
    ['reflector_coupled_power_W', kpi.reflectorCoupledPower.toFixed(9)],
    ['reflector_assisted_fraction', kpi.reflectorAssistedFraction.toFixed(9)],
    ['guided_power_W', kpi.guidedPower.toFixed(9)],
    ['detector_power_density_W_mm2', kpi.guidedPowerDensity.toExponential(9)],
    ['uniformity_min_max', kpi.uniformity?.uniformity == null ? '' : kpi.uniformity.uniformity.toFixed(6)],
    ['uniformity_cv', kpi.uniformity ? kpi.uniformity.cv.toFixed(6) : ''],
    ['hot_spot_ratio', kpi.uniformity ? kpi.uniformity.hotSpot.toFixed(6) : ''],
    ['uniformity_cells', kpi.uniformity ? String(kpi.uniformity.cells) : ''],
    ['uniformity_rays', kpi.uniformity ? String(kpi.uniformity.rays) : ''],
    ['uniformity_noise_rel', kpi.uniformity ? kpi.uniformity.relNoise.toFixed(6) : ''],
    ['uniformity_basis', kpi.uniformity?.basis ?? ''],
    ['uniformity_confidence', kpi.uniformity?.confidence.level ?? ''],
    ['uniformity_zero_hit_ratio', kpi.uniformity ? kpi.uniformity.confidence.zeroHitRatio.toFixed(6) : ''],
    ['uniformity_effective_samples', kpi.uniformity ? kpi.uniformity.confidence.effectiveSampleSize.toFixed(3) : ''],
    ['uniformity_rel_noise', kpi.uniformity ? kpi.uniformity.confidence.relNoise.toFixed(6) : ''],
    ['mixing_status', kpi.mixing.status],
    ['entrance_incident_W', kpi.entrance.incident.toFixed(9)],
    ['entrance_reflected_W', kpi.entrance.reflected.toFixed(9)],
    ['entrance_transmitted_W', kpi.entrance.transmitted.toFixed(9)],
    ['entrance_first_entry_W', kpi.entrance.firstEntry.toFixed(9)],
    ['entrance_re_entry_W', kpi.entrance.reEntry.toFixed(9)],
    ['uniformity_evaluation_cells', kpi.uniformity ? String(kpi.uniformity.evaluationCells) : ''],
    ['uniformity_station_x_mm', kpi.uniformityStationX == null ? '' : kpi.uniformityStationX.toFixed(3)],
    ['uniformity_bins', kpi.uniformityBins == null ? '' : String(kpi.uniformityBins)],
    ['detector_uniformity_min_max', kpi.detectorUniformity?.uniformity == null ? '' : kpi.detectorUniformity.uniformity.toFixed(6)],
    ['detector_uniformity_basis', kpi.detectorUniformity?.basis ?? ''],
    ['roi_start_x_mm', kpi.roi.x0.toFixed(3)],
    ['roi_end_x_mm', kpi.roi.x1.toFixed(3)],
    ['detector_grid', kpi.grid ? `${kpi.grid.nu}x${kpi.grid.nv}` : ''],
    ['mixing_distance_mm', kpi.mixing.distanceMm == null ? '' : kpi.mixing.distanceMm.toFixed(4)],
    ['mixing_threshold', kpi.mixing.threshold.toFixed(4)],
    ['mixing_consecutive', String(kpi.mixing.consecutive)],
    ['mixing_noise_rel', kpi.mixing.noiseRel.toFixed(6)],
    ['top_leakage_W', kpi.leakage.top.toFixed(9)],
    ['bottom_leakage_W', kpi.leakage.bottom.toFixed(9)],
    ['side_leakage_W', kpi.leakage.side.toFixed(9)],
    ['absorbed_W', kpi.absorbed.toFixed(9)],
    ['terminated_W', kpi.terminated.toFixed(9)],
    ['residual_W', kpi.residual.toExponential(9)],
    ['energy_balance_error_W', kpi.energyBalanceError.toExponential(9)],
    ['energy_balance_rel', kpi.energyBalanceRelError.toExponential(9)],
    ['estimator_adjustment_W', kpi.estimatorAdjustmentPower.toExponential(9)],
    ['energy_conservation_error_W', kpi.energyConservationError.toExponential(9)],
    ['energy_conservation_rel', kpi.energyConservationRelError.toExponential(9)],
    ['rays', String(kpi.rayCount)],
  ];
  return `metric,value\n${rows.map(([k, v]) => `${k},${v}`).join('\n')}\n`;
}

/** Serialise an SVG element and save it as a PNG through an offscreen canvas. */
export function svgToPng(svg: SVGSVGElement, filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const width = Math.max(320, Math.round(rect.width || 640));
    const height = Math.max(180, Math.round(rect.height || 320));
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    const background = getComputedStyle(document.documentElement).getPropertyValue('--panel') || '#ffffff';
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `
      text { font-family: -apple-system, "Segoe UI", system-ui, sans-serif; }
      .axis-line, .grid-line { stroke: #9aa0b5; }
      .tick-label { fill: #6b7280; font-size: 10px; }
      .chart-title { fill: #111827; font-size: 11px; font-weight: 600; }
    `;
    clone.insertBefore(style, clone.firstChild);
    const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    back.setAttribute('width', '100%');
    back.setAttribute('height', '100%');
    back.setAttribute('fill', background.trim() || '#ffffff');
    clone.insertBefore(back, clone.firstChild);
    const data = new XMLSerializer().serializeToString(clone);
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width * 2;
      canvas.height = height * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas unavailable'));
        return;
      }
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, width, height);
      downloadDataUrl(filename, canvas.toDataURL('image/png'));
      resolve();
    };
    img.onerror = () => reject(new Error('SVG export failed'));
    img.src = url;
  });
}

export function canvasToPng(canvas: HTMLCanvasElement, filename: string): void {
  downloadDataUrl(filename, canvas.toDataURL('image/png'));
}

export const exportStamp = stamp;

/** Convenience names used by the header menu. */
export const exportFileNames = {
  project: () => `luminea-project-${stamp()}.json`,
  detectorMap: (id: string) => `luminea-detector-${id}-${stamp()}.csv`,
  lineProfile: () => `luminea-line-profile-${stamp()}.csv`,
  distribution: () => `luminea-led-distribution-${stamp()}.csv`,
  kpi: () => `luminea-kpi-${stamp()}.csv`,
};

/** Flux totals used by the analysis view (kept here so exports stay in one place). */
export function detectorFlux(grid: DetectorGrid): { forward: number; backward: number; net: number } {
  return detectorPower(grid);
}
