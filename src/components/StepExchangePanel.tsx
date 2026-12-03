import { useRef, useState } from 'react';
import type { ProjectFile } from '../engine/project';
import type { CadFaceInfo } from '../engine/cad/imported';
import type { OpticalRole, PartConfig, PartSurfaceModel } from '../engine/parts';
import { OPTICAL_ROLE_LABEL, setPartEmitter } from '../engine/parts';

export type StepImportMode = 'new-part' | 'replace';

interface StepExchangePanelProps {
  /** Kept for future project-wide exchange actions; the panel edits one Part. */
  project?: ProjectFile;
  part: PartConfig | null;
  faces: CadFaceInfo[];
  busy: boolean;
  hasSource: boolean;
  onImport: (file: File, mode: StepImportMode, partId?: string) => void;
  onExport: (partIds: string[] | null, mode: 'selected' | 'assembly') => void;
  update: (fn: (draft: ProjectFile) => void) => void;
  onMessage: (text: string) => void;
}

const roleOptions = (Object.keys(OPTICAL_ROLE_LABEL) as OpticalRole[]).map((role) => ({
  value: role,
  label: OPTICAL_ROLE_LABEL[role],
}));

const SURFACE_OPTIONS: Array<{ value: PartSurfaceModel; label: string }> = [
  { value: 'planar', label: 'Planar' },
  { value: 'serration', label: 'Physical serration' },
  { value: 'lenticular', label: 'Lenticular' },
];

const formatMm = (v: number): string => (Math.abs(v) < 0.01 ? v.toExponential(1) : v.toFixed(2));

/**
 * R2 CP4/CP5 — STEP exchange and per-Face Optical Role editor.
 *
 * The kernel lives in a Worker: this panel only stages files and reads the
 * metadata the worker already tessellated (faces, area, normal). No geometry
 * is produced on the main thread.
 */
export function StepExchangePanel({
  project,
  part,
  faces,
  busy,
  hasSource,
  onImport,
  onExport,
  update,
  onMessage,
}: StepExchangePanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingMode, setPendingMode] = useState<StepImportMode>('new-part');
  const [emitterPower, setEmitterPower] = useState(0.5);

  const pickFile = (mode: StepImportMode): void => {
    setPendingMode(mode);
    fileRef.current?.click();
  };

  const faceRole = (faceId: string): OpticalRole | '' => {
    const assignment = part?.faceRoles?.find((f) => f.faceId === faceId);
    return assignment ? assignment.role : '';
  };

  const setFaceRole = (faceId: string, role: OpticalRole | ''): void => {
    if (!part) return;
    update((p) => {
      const target = p.parts.find((x) => x.id === part.id);
      if (!target) return;
      const list = (target.faceRoles ?? []).filter((f) => f.faceId !== faceId);
      if (role) {
        const previous = target.faceRoles?.find((f) => f.faceId === faceId);
        list.push({ faceId, role, surface: previous?.surface });
      }
      target.faceRoles = list;
    });
  };

  const setFaceSurface = (faceId: string, surface: PartSurfaceModel): void => {
    if (!part) return;
    update((p) => {
      const target = p.parts.find((x) => x.id === part.id);
      if (!target) return;
      const assignment = (target.faceRoles ?? []).find((f) => f.faceId === faceId);
      if (assignment) assignment.surface = surface;
      else target.faceRoles = [...(target.faceRoles ?? []), { faceId, role: target.opticalRole, surface }];
    });
  };

  const makeEmitter = (face: CadFaceInfo): void => {
    if (!part) return;
    const size = Math.max(0.05, Math.sqrt(Math.max(face.areaMm2, 1e-6)));
    const normal = face.normalMm;
    const helper = Math.abs(normal.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    let u = {
      x: helper.y * normal.z - helper.z * normal.y,
      y: helper.z * normal.x - helper.x * normal.z,
      z: helper.x * normal.y - helper.y * normal.x,
    };
    const ul = Math.hypot(u.x, u.y, u.z) || 1;
    u = { x: u.x / ul, y: u.y / ul, z: u.z / ul };
    const v = {
      x: normal.y * u.z - normal.z * u.y,
      y: normal.z * u.x - normal.x * u.z,
      z: normal.x * u.y - normal.y * u.x,
    };
    update((p) => {
      const target = p.parts.find((x) => x.id === part.id);
      if (!target) return;
      target.opticalRole = 'led-emitter';
      setPartEmitter(p, part.id, {
        faceId: face.faceId,
        enabled: true,
        powerW: emitterPower,
        origin: { ...face.centroidMm },
        direction: { ...normal },
        uAxis: u,
        vAxis: v,
        uSizeMm: size,
        vSizeMm: size,
        halfAngleDeg: 60,
      });
    });
    onMessage(`${face.faceId} 를 발광 Face로 지정했습니다 (${emitterPower} W, 법선 방향).`);
  };

  const editEmitter = (faceId: string, patch: Partial<NonNullable<PartConfig['emitters']>[number]>): void => {
    if (!part) return;
    const current = part.emitters?.find((e) => e.faceId === faceId);
    if (!current) return;
    update((p) => {
      const target = p.parts.find((x) => x.id === part.id);
      if (!target) return;
      const next = { ...current, ...patch };
      const len = Math.hypot(next.direction.x, next.direction.y, next.direction.z) || 1;
      next.direction = {
        x: next.direction.x / len,
        y: next.direction.y / len,
        z: next.direction.z / len,
      };
      setPartEmitter(p, part.id, next);
    });
  };

  const imported = part?.geometrySource === 'imported';
  const faceRows = imported ? faces : [];
  const visibleIds = (project?.parts ?? [])
    .filter((p) => p.visible && p.kind !== 'led-array')
    .map((p) => p.id);
  const visibleParts = visibleIds.length;

  return (
    <div className="step-exchange" data-testid="step-exchange">
      <div className="export-row">
        <button
          type="button"
          className="btn tiny"
          disabled={busy}
          onClick={() => pickFile('new-part')}
          data-testid="step-import-new"
        >
          STEP 가져오기 (새 Part)
        </button>
        {part && (
          <button
            type="button"
            className="btn tiny"
            disabled={busy}
            onClick={() => pickFile('replace')}
            data-testid="step-replace-part"
          >
            이 Part 교체
          </button>
        )}
      </div>
      <div className="export-row">
        <button
          type="button"
          className="btn tiny"
          disabled={busy || !part}
          onClick={() => part && onExport([part.id], 'selected')}
          data-testid="step-export-part"
        >
          이 Part STEP
        </button>
        <button
          type="button"
          className="btn tiny"
          disabled={busy}
          onClick={() => onExport(null, 'assembly')}
          data-testid="step-export-assembly"
        >
          어셈블리 STEP
        </button>
        <button
          type="button"
          className="btn tiny"
          disabled={busy || !visibleParts}
          onClick={() => onExport(visibleIds, 'selected')}
          data-testid="step-export-visible"
          title="표시 중인 모든 Part를 하나의 STEP Assembly로 내보냅니다."
        >
          표시 Part {visibleParts}개 STEP
        </button>
      </div>
      <div className="mini-note">
        {busy
          ? 'CAD 커널 작업 중… (Worker)'
          : hasSource
            ? 'STEP 원본이 프로젝트에 저장되어 있습니다 (재해석·재Export 가능).'
            : part?.geometrySource === 'imported'
              ? '이 Part의 STEP 원본이 프로젝트에 없습니다 — 재Import가 필요합니다.'
              : 'Import는 Body 단위로 분리되며, 광학 Role을 지정하기 전까지 시뮬레이션에서 제외됩니다.'}
      </div>

      {imported && (
        <>
          <div className="mini-note">
            Body <strong>{part?.cad?.bodyId}</strong> · {part?.cad?.faces} faces · Face Mapping{' '}
            <strong>{part?.native ? 'native' : part?.cad?.faceMapping}</strong> · 단위 {part?.cad?.sourceUnit}
          </div>
          {part?.cad?.faceMapping === 'unavailable' && (
            <div className="mini-note warn" data-testid="face-mapping-warning">
              Face Mapping 보존 불가 — Face별 Optical Role을 다시 지정해야 합니다 (자동 승계하지 않음).
            </div>
          )}
          <div className="face-table">
            {faceRows.length === 0 && <div className="mini-note">Face 정보를 불러오려면 CAD Worker가 필요합니다.</div>}
            {faceRows.map((face) => {
              const role = faceRole(face.faceId);
              return (
                <div className="face-row" key={face.faceId} data-testid={`face-${face.faceId}`}>
                  <div className="face-head">
                    <span>{face.faceId}</span>
                    <em>
                      {formatMm(face.areaMm2)} mm² · n ({face.normalMm.x.toFixed(2)}, {face.normalMm.y.toFixed(2)},{' '}
                      {face.normalMm.z.toFixed(2)})
                    </em>
                  </div>
                  <div className="export-row">
                    <select
                      className="select-input"
                      value={role}
                      onChange={(e) => setFaceRole(face.faceId, e.target.value as OpticalRole | '')}
                      aria-label={`${face.faceId} Optical Role`}
                    >
                      <option value="">Body role</option>
                      {roleOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {(role === 'dielectric' || part?.opticalRole === 'dielectric') && (
                      <select
                        className="select-input"
                        value={part?.faceRoles?.find((f) => f.faceId === face.faceId)?.surface ?? 'planar'}
                        onChange={(e) => setFaceSurface(face.faceId, e.target.value as PartSurfaceModel)}
                        aria-label={`${face.faceId} surface model`}
                      >
                        {SURFACE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <button type="button" className="btn tiny" onClick={() => makeEmitter(face)} data-testid={`emitter-${face.faceId}`}>
                      발광 Face
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="field-grid">
            <label className="field">
              <span>발광 Face 파워 (W)</span>
              <input
                className="text-input"
                type="number"
                min={0}
                step={0.1}
                value={emitterPower}
                onChange={(e) => setEmitterPower(Number(e.target.value) || 0)}
              />
            </label>
          </div>
          {(part?.emitters?.length ?? 0) > 0 && (
            <div className="face-table">
              {(part?.emitters ?? []).map((emitter) => (
                <div className="face-row" key={emitter.faceId}>
                  <div className="face-head">
                    <span>{emitter.faceId} 발광</span>
                    <em>{emitter.powerW.toFixed(2)} W · half {emitter.halfAngleDeg}°</em>
                  </div>
                  <div className="export-row">
                    <label className="mini-note">
                      W
                      <input
                        className="text-input"
                        type="number"
                        min={0}
                        step={0.1}
                        value={emitter.powerW}
                        style={{ width: 58 }}
                        onChange={(e) =>
                          editEmitter(emitter.faceId, { powerW: Number(e.target.value) || 0 })
                        }
                      />
                    </label>
                    <label className="mini-note">
                      dir X
                      <input
                        className="text-input"
                        type="number"
                        step={0.1}
                        value={emitter.direction.x}
                        style={{ width: 58 }}
                        onChange={(e) =>
                          editEmitter(emitter.faceId, {
                            direction: { ...emitter.direction, x: Number(e.target.value) || 0 },
                          })
                        }
                      />
                    </label>
                    <label className="mini-note">
                      Y
                      <input
                        className="text-input"
                        type="number"
                        step={0.1}
                        value={emitter.direction.y}
                        style={{ width: 58 }}
                        onChange={(e) =>
                          editEmitter(emitter.faceId, {
                            direction: { ...emitter.direction, y: Number(e.target.value) || 0 },
                          })
                        }
                      />
                    </label>
                    <label className="mini-note">
                      Z
                      <input
                        className="text-input"
                        type="number"
                        step={0.1}
                        value={emitter.direction.z}
                        style={{ width: 58 }}
                        onChange={(e) =>
                          editEmitter(emitter.faceId, {
                            direction: { ...emitter.direction, z: Number(e.target.value) || 0 },
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="btn tiny"
                      onClick={() => editEmitter(emitter.faceId, { enabled: !emitter.enabled })}
                    >
                      {emitter.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              ))}
              <div className="mini-note">
                발광 Face 합계{' '}
                {(part?.emitters ?? []).reduce((sum, e) => sum + (e.enabled ? e.powerW : 0), 0).toFixed(2)} W — Emission
                Plan에 광량 비례 배분되며, 방향은 지정한 벡터로 정규화됩니다.
              </div>
            </div>
          )}
        </>
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".step,.stp,.STEP,.STP,application/step,text/plain"
        className="hidden-file"
        data-testid="step-file-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onImport(file, pendingMode, part?.id);
          e.target.value = '';
        }}
      />
    </div>
  );
}
