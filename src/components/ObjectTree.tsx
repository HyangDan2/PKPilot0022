import { useMemo } from 'react';
import { activeLed, activeReflector } from '../engine/project';
import type { ProjectFile } from '../engine/project';
import { PART_LABEL, isGuardKind, unassignedImportedParts } from '../engine/parts';
import { effectiveSerration } from '../engine/serration';
import { resolveExtraction } from '../engine/extraction';
import type { ObjectSelection } from '../state/types';

interface ObjectTreeProps {
  project: ProjectFile;
  selection: ObjectSelection | null;
  onSelect: (selection: ObjectSelection | null) => void;
  /** Mobile drawer mode. */
  onNavigate?: () => void;
  /** CP1 — Part CRUD entry points. */
  onCreatePart?: () => void;
  onTogglePart?: (partId: string, enabled: boolean) => void;
  /** CP2 §4.4 — BLU structure presets. */
  onApplyPreset?: (id: 'open-lgp' | 'entrance-shielded-blu' | 'edge-wrapped-blu') => void;
  onToggleVisibility?: (partId: string, visible: boolean) => void;
}

interface Row {
  key: string;
  label: string;
  summary?: string;
  depth: number;
  selection?: ObjectSelection;
  group?: boolean;
}

const num = (v: number, digits = 2): string => {
  const rounded = Number(v.toFixed(digits));
  return String(rounded);
};

/**
 * WO-R1-RC2 WP-02 §2.2 — object-centred Model Tree.
 * Each row carries only the summary value an engineer reads at a glance; the
 * full property list lives in the drawer for the selected object.
 */
export function ObjectTree({
  project,
  selection,
  onSelect,
  onNavigate,
  onCreatePart,
  onTogglePart,
  onApplyPreset,
  onToggleVisibility,
}: ObjectTreeProps) {
  const led = activeLed(project);
  const reflector = activeReflector(project);
  const lgp = project.geometry.lgp;
  const serration = effectiveSerration(project);
  const extraction = resolveExtraction(project);
  const unassigned = unassignedImportedParts(project);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [
      {
        key: 'lgp',
        label: 'LGP',
        summary: `${num(lgp.length)} × ${num(lgp.width)} × ${num(lgp.thickness)} mm`,
        depth: 0,
        selection: { kind: 'lgp' },
      },
      {
        key: 'material',
        label: 'Material',
        summary: `${project.materials.lgp.name} · n ${project.materials.lgp.refractiveIndex.toFixed(2)}`,
        depth: 1,
        selection: { kind: 'material' },
      },
      {
        key: 'extraction',
        label: 'Bottom Surface · Extraction Pattern',
        summary: `${extraction.config.enabled && extraction.config.mode === 'effective' ? 'ON' : 'OFF'} · ${
          extraction.config.patternType === 'none'
            ? 'None'
            : extraction.config.patternType === 'uniform'
              ? `Uniform ${(extraction.config.uniformProbability * 100).toFixed(0)} %`
              : extraction.config.patternType === 'linear'
                ? `Linear ${(extraction.config.startProbability * 100).toFixed(0)}→${(extraction.config.endProbability * 100).toFixed(0)} %`
                : extraction.config.patternType === 'nonlinear'
                  ? `Nonlinear γ ${extraction.config.gamma}`
                  : extraction.config.patternType === 'segmented'
                    ? `Segmented ×${extraction.config.segments.length}`
                    : 'Custom Map'
        }`,
        depth: 1,
        selection: { kind: 'extraction' },
      },
      {
        key: 'led',
        label: 'LED Array',
        summary: `${led.count} LEDs / pitch ${num(led.pitch)} mm`,
        depth: 0,
        selection: { kind: 'led-geometry' },
      },
      {
        key: 'led-emission',
        label: 'Emission',
        summary: `${led.distribution.kind === 'custom' ? 'Custom' : led.distribution.kind === 'uniform' ? 'Uniform' : 'Lambertian'} · H ${num(
          led.distribution.horizontalHalfAngleDeg ?? led.distribution.halfIntensityAngleDeg,
          0,
        )}° / V ${num(
          led.distribution.verticalHalfAngleDeg ?? led.distribution.halfIntensityAngleDeg,
          0,
        )}°`,
        depth: 1,
        selection: { kind: 'led-emission' },
      },
      {
        key: 'reflector',
        label: 'Reflector',
        summary: reflector.enabled ? `R ${Math.round(reflector.reflectance * 100)}%` : 'Off',
        depth: 0,
        selection: { kind: 'reflector' },
      },
      {
        key: 'shading',
        label: 'Shading Area',
        summary: `${num(project.shading.length)} mm · ${
          project.shading.mode === 'reference'
            ? 'Reference'
            : project.shading.mode === 'reflecting'
              ? 'Reflecting'
              : 'Absorbing'
        }`,
        depth: 0,
        selection: { kind: 'shading' },
      },
      ...project.parts
        .filter((part) => isGuardKind(part.kind) || part.kind === 'imported')
        .map<Row>((part) => ({
          key: `part-${part.id}`,
          label: part.name,
          summary: `${part.enabled ? 'ON' : 'OFF'} · ${
            part.geometrySource === 'imported'
              ? part.opticalRole === 'non-optical'
                ? 'STEP · 광학 미할당 (제외)'
                : `STEP · ${part.opticalRole}`
              : `R ${Math.round((part.opticalProperties.reflectance ?? 0) * 100)}%`
          } · ${PART_LABEL[part.kind]}`,
          depth: 1,
          selection: { kind: 'part', partId: part.id },
        })),
      {
        key: 'serration',
        label: 'Effective Serration',
        summary: serration.active
          ? `ON · ×${serration.expansion} · ${serration.referenceFullAngleDeg}° → ${serration.targetFullAngleDeg}°`
          : `OFF${serration.reason ? ' · ' + serration.reason : ''}`,
        depth: 0,
        selection: { kind: 'serration' },
      },
      {
        key: 'detectors',
        label: 'Detectors',
        summary: `${project.detectors.filter((d) => d.enabled).length} enabled`,
        depth: 0,
        selection: { kind: 'detectors' },
      },
    ];
    for (const d of project.detectors) {
      out.push({
        key: `det-${d.id}`,
        label: d.primary ? 'Primary Detector' : d.name,
        summary: `${d.type} · ${num(d.position)} mm${d.primary ? ' · KPI' : ''}`,
        depth: 1,
        selection: { kind: 'detector', detectorId: d.id },
      });
    }
    out.push(
      {
        key: 'analysis',
        label: 'Analysis',
        summary: `ROI ${num(project.analysis.roiStartX)}–${num(project.analysis.roiEndX)} mm`,
        depth: 0,
        selection: { kind: 'analysis' },
      },
      {
        key: 'solver',
        label: 'Solver',
        summary: `${project.simulation.rayCount.toLocaleString()} rays · seed ${project.simulation.randomSeed}`,
        depth: 0,
        selection: { kind: 'solver' },
      },
    );
    return out;
  }, [project, led, reflector, lgp]);

  const isActive = (s?: ObjectSelection): boolean => {
    if (!s || !selection) return false;
    if (s.kind !== selection.kind) return false;
    if (s.kind === 'detector') return s.detectorId === selection.detectorId;
    if (s.kind === 'part') return s.partId === selection.partId;
    return true;
  };

  return (
    <div className="tree" data-testid="object-tree">
      <div className="tree-head">
        <span>Model Tree</span>
        <span className="tree-note">mm · deg</span>
      </div>
      <div className="tree-actions">
        <button
          type="button"
          className="ghost-btn tiny"
          onClick={() => onCreatePart?.()}
          data-testid="create-part"
          title="새 CAD Part를 추가합니다."
        >
          + Part
        </button>
        <span className="tree-note">{project.parts.length} Parts</span>
      </div>
      {onApplyPreset && (
        <div className="preset-row tree-presets" data-testid="blu-presets">
          {(
            [
              ['open-lgp', 'Open LGP'],
              ['entrance-shielded-blu', 'Entrance Shielded'],
              ['edge-wrapped-blu', 'Edge Wrapped'],
            ] as Array<['open-lgp' | 'entrance-shielded-blu' | 'edge-wrapped-blu', string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`preset ${project.blueprint?.preset === id ? 'active' : ''}`}
              onClick={() => onApplyPreset(id)}
              data-testid={`preset-${id}`}
              title={id === 'open-lgp' ? 'R1/R2 회귀 기준 구조' : '실제 BLU 입광부 구조'}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="tree-body" role="tree" aria-label="Optical model">
        <div className="tree-root">Optical Model</div>
        {rows.map((row) => (
          <button
            key={row.key}
            type="button"
            role="treeitem"
            aria-selected={isActive(row.selection)}
            className={`tree-row d${row.depth} ${isActive(row.selection) ? 'active' : ''}`}
            data-testid={`tree-${row.key}`}
            onClick={() => {
              // Close the mobile tree first, then let the parent open the
              // property sheet for the new selection.
              onNavigate?.();
              onSelect(isActive(row.selection) ? null : (row.selection ?? null));
            }}
          >
            <span className="tree-label">{row.label}</span>
            <span className="tree-summary">{row.summary}</span>
            {row.selection?.kind === 'part' && onToggleVisibility && (
              <span
                className={`tree-switch vis ${project.parts.find((p) => p.id === row.selection?.partId)?.visible ? 'on' : ''}`}
                role="switch"
                aria-checked={project.parts.find((p) => p.id === row.selection?.partId)?.visible ?? false}
                aria-label="Visibility"
                tabIndex={0}
                title="Viewport 표시 (Optical Enable과 독립)"
                onClick={(e) => {
                  e.stopPropagation();
                  const partId = row.selection?.partId;
                  if (!partId) return;
                  const part = project.parts.find((p) => p.id === partId);
                  onToggleVisibility(partId, !part?.visible);
                }}
              >
                {project.parts.find((p) => p.id === row.selection?.partId)?.visible ? 'V' : '—'}
              </span>
            )}
            {row.selection?.kind === 'part' && (
              <span
                className={`tree-switch ${project.parts.find((p) => p.id === row.selection?.partId)?.enabled ? 'on' : ''}`}
                role="switch"
                aria-checked={
                  project.parts.find((p) => p.id === row.selection?.partId)?.enabled ?? false
                }
                tabIndex={0}
                title="Part Optical ON/OFF"
                onClick={(e) => {
                  e.stopPropagation();
                  const partId = row.selection?.partId;
                  if (!partId) return;
                  const part = project.parts.find((p) => p.id === partId);
                  onTogglePart?.(partId, !part?.enabled);
                }}
              >
                {project.parts.find((p) => p.id === row.selection?.partId)?.enabled ? 'ON' : 'OFF'}
              </span>
            )}
          </button>
        ))}
      </div>
      {unassigned.length > 0 && (
        <div className="tree-foot warn" data-testid="unassigned-imported">
          광학 미할당 Imported Part {unassigned.length}개 — 시뮬레이션에서 제외됩니다. Part를 선택해 Optical Role을
          지정하세요.
        </div>
      )}
      <div className="tree-foot">
        객체를 선택하면 Property Drawer가 열립니다. 선택 해제 시 Viewport가 넓어집니다.
      </div>
    </div>
  );
}
