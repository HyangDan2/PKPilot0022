import { useRef } from 'react';
import { MATERIAL_PRESETS } from '../engine/constants';
import { parseDistributionCsv, summarizeDistribution } from '../engine/distribution';
import { activeLed, activeReflector, confidenceThresholds } from '../engine/project';
import type { DetectorConfig, ProjectFile } from '../engine/project';
import {
  OPTICAL_ROLE_LABEL,
  PART_LABEL,
  TESSELATION_PRESETS,
  bumpGeometry,
  deletePart,
  duplicatePart,
  partById,
  renamePart,
  tessellationQuality,
} from '../engine/parts';
import type { OpticalRole, PartConfig } from '../engine/parts';
import { effectiveSerration } from '../engine/serration';
import {
  EXTRACTION_PRESETS,
  applyExtractionPreset,
  parseExtractionMapCsv,
  patternPreviewRaster,
  validateExtraction,
} from '../engine/extraction';
import type { ExtractionPatternType, ExtractionScatteringModel } from '../engine/extraction';
import type { ViewSettings } from '../state/types';
import { RAY_CLASSIFICATION_LABEL, RAY_CLASSIFICATIONS } from '../engine/types';
import type { RayClassification } from '../engine/types';
import type { ObjectSelection } from '../state/types';
import { Field, NumberInput, RangeField, Section, Segmented, SelectField, Toggle } from './controls';
import { CadBrepPanel } from './CadBrepPanel';
import { StepExchangePanel } from './StepExchangePanel';
import type { CadFaceInfo } from '../engine/cad/imported';

interface PropertyDrawerProps {
  project: ProjectFile;
  selection: ObjectSelection;
  update: (fn: (draft: ProjectFile) => void) => void;
  onClose: () => void;
  onSelect: (selection: ObjectSelection | null) => void;
  onMessage: (text: string) => void;
  /** CP4/CP5 — tessellated faces of the selected imported Part (CAD Worker). */
  cadFaces?: CadFaceInfo[];
  stepBusy?: boolean;
  onStepImport?: (file: File, mode: 'new-part' | 'replace', partId?: string) => void;
  onStepExport?: (partIds: string[] | null, mode: 'selected' | 'assembly') => void;
  exchangeNotes?: string[];
  /** R2.1 CP2 — viewport pattern visualisation mode. */
  view?: ViewSettings;
  setView?: (patch: Partial<ViewSettings>) => void;
}

const RAY_PRESETS = [
  { label: 'Interactive', value: 1000 },
  { label: 'Preview', value: 10000 },
  { label: 'Standard', value: 100000 },
  { label: 'Precision', value: 1000000 },
];

const KIND_OPTIONS = [
  { value: 'lambertian' as const, label: 'Lambertian' },
  { value: 'generalized-lambertian' as const, label: 'Generalized Lambertian' },
  { value: 'uniform' as const, label: 'Uniform' },
  { value: 'custom' as const, label: 'Custom (CSV)' },
];

const TITLES: Record<string, string> = {
  lgp: 'LGP · Geometry',
  material: 'LGP · Material',
  'led-geometry': 'LED Array · Geometry',
  'led-emission': 'LED Array · Emission',
  reflector: 'Reflector',
  shading: 'Shading Area',
  detectors: 'Detectors',
  detector: 'Detector',
  part: 'CAD Part',
  serration: 'Effective Serration',
  extraction: 'LGP · Bottom Surface · Extraction Pattern',
  solver: 'Solver',
  analysis: 'Analysis · ROI & Sampling',
};

/**
 * WO-R1-RC2 WP-02 §2.3 — the drawer shows the properties of the selected
 * object only, with the advanced block collapsed by default.
 */
export function PropertyDrawer({
  project,
  selection,
  update,
  onClose,
  onSelect,
  onMessage,
  cadFaces = [],
  stepBusy = false,
  onStepImport,
  onStepExport,
  exchangeNotes = [],
  view,
  setView,
}: PropertyDrawerProps) {
  const led = activeLed(project);
  const reflector = activeReflector(project);
  const lgp = project.geometry.lgp;
  const mat = project.materials.lgp;
  const detector: DetectorConfig | null =
    selection.kind === 'detector'
      ? project.detectors.find((d) => d.id === selection.detectorId) ?? null
      : null;
  const csvRef = useRef<HTMLInputElement>(null);
  const mapRef = useRef<HTMLInputElement>(null);
  const dist = led.distribution;
  const summary = summarizeDistribution(dist);

  const part: PartConfig | null =
    selection.kind === 'part' ? partById(project, selection.partId ?? '') ?? null : null;
  const serration = effectiveSerration(project);

  const editPart = (fn: (target: PartConfig) => void) => {
    if (!part) return;
    update((p) => {
      const target = p.parts.find((x) => x.id === part.id);
      if (target) fn(target);
    });
  };

  const editDetector = (fn: (d: DetectorConfig) => void) => {
    if (!detector) return;
    update((p) => {
      const target = p.detectors.find((d) => d.id === detector.id);
      if (target) fn(target);
    });
  };

  const axisLabel = (d: DetectorConfig): { u: string; v: string; position: string } => {
    switch (d.type) {
      case 'yz-plane':
      case 'entrance':
        return { u: 'Y', v: 'Z', position: 'X' };
      case 'xy-surface':
        return { u: 'X', v: 'Y', position: 'Z' };
      default:
        return { u: 'X', v: 'Z', position: 'Y' };
    }
  };
  const axis = detector ? axisLabel(detector) : { u: 'u', v: 'v', position: 'X' };

  const classFilter: Set<string> | 'all' =
    detector == null
      ? 'all'
      : detector.classificationFilter === 'all'
        ? 'all'
        : new Set(detector.classificationFilter);
  const toggleClassification = (key: RayClassification) => {
    editDetector((d) => {
      const set =
        d.classificationFilter === 'all'
          ? new Set<string>(RAY_CLASSIFICATIONS)
          : new Set<string>(d.classificationFilter);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      d.classificationFilter = set.size === RAY_CLASSIFICATIONS.length ? 'all' : [...set];
    });
  };
  const sourceFilter: Set<number> =
    detector == null ? new Set() : detector.sourceFilter === 'all' ? new Set() : new Set(detector.sourceFilter);
  const toggleSource = (index: number) => {
    editDetector((d) => {
      const set =
        d.sourceFilter === 'all'
          ? new Set(Array.from({ length: led.count }, (_, i) => i))
          : new Set<number>(d.sourceFilter);
      if (set.has(index)) set.delete(index);
      else set.add(index);
      d.sourceFilter = set.size === led.count ? 'all' : [...set].sort((a, b) => a - b);
    });
  };

  const body = (): JSX.Element => {
    switch (selection.kind) {
      case 'lgp':
        return (
          <>
            <Section title="Geometry">
              <Field label="Length" unit="mm" hint="입광면(X=0)에서 반대 단면까지의 길이입니다.">
                <NumberInput
                  value={lgp.length}
                  min={1}
                  max={2000}
                  digits={2}
                  onChange={(v) => update((p) => void (p.geometry.lgp.length = v))}
                  testId="lgp-length"
                />
              </Field>
              <Field label="Width" unit="mm" hint="LED 배열(Pitch) 방향의 폭입니다.">
                <NumberInput
                  value={lgp.width}
                  min={1}
                  max={2000}
                  digits={2}
                  onChange={(v) => update((p) => void (p.geometry.lgp.width = v))}
                />
              </Field>
              <Field label="Thickness" unit="mm" hint="LGP 두께입니다. TIR 임계각과 누설 특성을 결정합니다.">
                <NumberInput
                  value={lgp.thickness}
                  min={0.2}
                  max={50}
                  digits={2}
                  onChange={(v) => update((p) => void (p.geometry.lgp.thickness = v))}
                />
              </Field>
            </Section>
            <Section title="Advanced" defaultOpen={false}>
              <Field label="Tip angle" unit="deg" hint="측면 Tip 각도입니다 (R2 예정).">
                <NumberInput value={0} min={0} max={10} digits={1} onChange={() => undefined} disabled />
              </Field>
            </Section>
            <Section title="CAD B-Rep (Worker)" defaultOpen={false}>
              <CadBrepPanel project={project} />
            </Section>
            <Section title="STEP Exchange (LGP)" defaultOpen={false}>
              <StepExchangePanel
                project={project}
                part={partById(project, 'part-lgp') ?? null}
                faces={cadFaces}
                busy={stepBusy}
                hasSource={project.cadSources.some(
                  (source) => source.hash === partById(project, 'part-lgp')?.cad?.hash,
                )}
                onImport={(file, mode, partId) => onStepImport?.(file, mode, partId ?? 'part-lgp')}
                onExport={(partIds, mode) => onStepExport?.(partIds, mode)}
                update={update}
                onMessage={onMessage}
              />
              {exchangeNotes.length > 0 && (
                <ul className="note-list" data-testid="step-notes">
                  {exchangeNotes.map((note, i) => (
                    <li key={`${i}-${note}`} className="mini-note">
                      {note}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </>
        );
      case 'material':
        return (
          <Section title="Material">
            <SelectField
              label="Material"
              value={mat.id}
              options={[
                ...MATERIAL_PRESETS.map((m) => ({ value: m.id, label: m.name })),
                { value: 'custom', label: 'User-defined' },
              ]}
              onChange={(id) =>
                update((p) => {
                  const preset = MATERIAL_PRESETS.find((m) => m.id === id);
                  p.materials.lgp.id = id;
                  if (preset) {
                    p.materials.lgp.name = preset.name;
                    p.materials.lgp.refractiveIndex = preset.refractiveIndex;
                    p.materials.lgp.absorptionCoefficient = preset.absorptionCoefficient;
                  }
                })
              }
            />
            <Field label="Refractive index n" hint="PMMA 1.49 기준 임계각은 약 42.16°입니다.">
              <NumberInput
                value={mat.refractiveIndex}
                min={1}
                max={3}
                digits={3}
                onChange={(v) => update((p) => void (p.materials.lgp.refractiveIndex = v))}
                testId="refractive-index"
              />
            </Field>
            <Field label="Absorption α" unit="1/mm" hint="Beer–Lambert 흡수 계수입니다.">
              <NumberInput
                value={mat.absorptionCoefficient}
                min={0}
                max={1}
                digits={4}
                onChange={(v) => update((p) => void (p.materials.lgp.absorptionCoefficient = v))}
              />
            </Field>
            <div className="mini-note">
              임계각 {((Math.asin(1 / mat.refractiveIndex) * 180) / Math.PI).toFixed(2)}° · n ={' '}
              {mat.refractiveIndex.toFixed(3)}
            </div>
          </Section>
        );
      case 'led-geometry':
        return (
          <>
            <Section title="Geometry">
              <Field label="Count" hint="한 배열에 배치되는 LED 수입니다.">
                <NumberInput
                  value={led.count}
                  min={1}
                  max={64}
                  digits={0}
                  onChange={(v) => update((p) => void (p.lightSources[0].count = Math.round(v)))}
                  testId="led-count"
                />
              </Field>
              <Field label="Pitch" unit="mm" hint="LED 중심 간격(Y)입니다.">
                <NumberInput
                  value={led.pitch}
                  min={0.1}
                  max={200}
                  digits={2}
                  onChange={(v) => update((p) => void (p.lightSources[0].pitch = v))}
                />
              </Field>
              <div className="field-grid">
                <Field label="Emitting W" unit="mm">
                  <NumberInput
                    value={led.emittingWidth}
                    min={0.05}
                    max={50}
                    digits={2}
                    onChange={(v) => update((p) => void (p.lightSources[0].emittingWidth = v))}
                  />
                </Field>
                <Field label="Emitting H" unit="mm">
                  <NumberInput
                    value={led.emittingHeight}
                    min={0.05}
                    max={50}
                    digits={2}
                    onChange={(v) => update((p) => void (p.lightSources[0].emittingHeight = v))}
                  />
                </Field>
              </div>
            </Section>
            <Section title="Advanced" defaultOpen={false}>
              <Field label="Air gap" unit="mm" hint="발광면과 입광면 사이의 공기 간격입니다.">
                <NumberInput
                  value={led.gap}
                  min={0}
                  max={20}
                  digits={3}
                  onChange={(v) => update((p) => void (p.lightSources[0].gap = v))}
                />
              </Field>
              <div className="field-grid">
                <Field label="Offset Y" unit="mm">
                  <NumberInput
                    value={led.offsetY}
                    min={-500}
                    max={500}
                    digits={2}
                    onChange={(v) => update((p) => void (p.lightSources[0].offsetY = v))}
                  />
                </Field>
                <Field label="Offset Z" unit="mm">
                  <NumberInput
                    value={led.offsetZ}
                    min={-20}
                    max={20}
                    digits={2}
                    onChange={(v) => update((p) => void (p.lightSources[0].offsetZ = v))}
                  />
                </Field>
              </div>
              <div className="field-grid">
                <Field label="Tilt H" unit="deg">
                  <NumberInput
                    value={led.horizontalTiltDeg}
                    min={-45}
                    max={45}
                    digits={1}
                    onChange={(v) => update((p) => void (p.lightSources[0].horizontalTiltDeg = v))}
                  />
                </Field>
                <Field label="Tilt V" unit="deg">
                  <NumberInput
                    value={led.verticalTiltDeg}
                    min={-45}
                    max={45}
                    digits={1}
                    onChange={(v) => update((p) => void (p.lightSources[0].verticalTiltDeg = v))}
                  />
                </Field>
              </div>
            </Section>
          </>
        );
      case 'led-emission':
        return (
          <>
            <Section title="Emission">
              <SelectField
                label="Source type"
                value={led.sourceType}
                options={[
                  { value: 'rectangular', label: 'Rectangular area' },
                  { value: 'point', label: 'Point' },
                ]}
                onChange={(v) => update((p) => void (p.lightSources[0].sourceType = v))}
              />
              <Field label="Optical power / LED" unit="W" hint="총 입력 광속 = 개수 × 값입니다.">
                <NumberInput
                  value={led.powerPerLed}
                  min={0}
                  max={100}
                  digits={2}
                  onChange={(v) => update((p) => void (p.lightSources[0].powerPerLed = v))}
                />
              </Field>
              <SelectField
                label="Distribution model"
                value={dist.kind}
                options={KIND_OPTIONS}
                onChange={(v) => update((p) => void (p.lightSources[0].distribution.kind = v))}
                testId="distribution-kind"
              />
              {dist.kind !== 'uniform' && dist.kind !== 'custom' && (
                <div className="field-grid">
                  <Field label="Horizontal half-angle" unit="deg" hint="LED Pitch 축(θ) 반치각입니다.">
                    <NumberInput
                      value={dist.horizontalHalfAngleDeg ?? dist.halfIntensityAngleDeg}
                      min={1}
                      max={89}
                      digits={1}
                      onChange={(v) =>
                        update((p) => {
                          p.lightSources[0].distribution.horizontalHalfAngleDeg = v;
                        })
                      }
                      testId="half-angle-h"
                    />
                  </Field>
                  <Field label="Vertical half-angle" unit="deg" hint="두께 축(φ) 반치각입니다. H와 독립입니다.">
                    <NumberInput
                      value={dist.verticalHalfAngleDeg ?? dist.halfIntensityAngleDeg}
                      min={1}
                      max={89}
                      digits={1}
                      onChange={(v) =>
                        update((p) => {
                          p.lightSources[0].distribution.verticalHalfAngleDeg = v;
                        })
                      }
                      testId="half-angle-v"
                    />
                  </Field>
                </div>
              )}
              <div className="field-grid">
                <Field label="H cut-off" unit="deg" hint="수평 차단각입니다. 90°는 차단 없음입니다.">
                  <NumberInput
                    value={dist.horizontalCutoffDeg ?? dist.cutoffAngleDeg}
                    min={1}
                    max={90}
                    digits={1}
                    onChange={(v) => update((p) => void (p.lightSources[0].distribution.horizontalCutoffDeg = v))}
                  />
                </Field>
                <Field label="V cut-off" unit="deg" hint="수직 차단각입니다.">
                  <NumberInput
                    value={dist.verticalCutoffDeg ?? dist.cutoffAngleDeg}
                    min={1}
                    max={90}
                    digits={1}
                    onChange={(v) => update((p) => void (p.lightSources[0].distribution.verticalCutoffDeg = v))}
                  />
                </Field>
              </div>
              <div className="mini-note">
                비대칭 배광은 3D 입체각 기준으로 정규화됩니다. 총 입력 광속은 배광과 무관하게{' '}
                {(led.powerPerLed * led.count).toFixed(2)} W입니다.
              </div>
            </Section>
            <Section title="Custom distribution (CSV)" defaultOpen={false}>
              <div className="export-row">
                <button type="button" className="btn tiny" onClick={() => csvRef.current?.click()}>
                  CSV 불러오기
                </button>
                <span className="mini-note">
                  {dist.kind === 'custom'
                    ? `${dist.custom.length} rows · peak ${summary.normalizedPeak.toExponential(2)} W/sr`
                    : 'Custom 모델 선택 시 적용됩니다.'}
                </span>
              </div>
              <input
                ref={csvRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden-file"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const parsed = parseDistributionCsv(await file.text());
                    if (parsed.samples.length === 0) {
                      onMessage(parsed.validation.errors[0] ?? 'CSV에 유효한 행이 없습니다.');
                      return;
                    }
                    update((p) => {
                      p.lightSources[0].distribution.kind = 'custom';
                      p.lightSources[0].distribution.custom = parsed.samples;
                      p.lightSources[0].distribution.customName = file.name;
                    });
                    onMessage(
                      `${file.name} · ${parsed.samples.length} rows${parsed.validation.warnings.length ? ` · 경고 ${parsed.validation.warnings.length}건` : ''}`,
                    );
                  } catch (err) {
                    onMessage((err as Error).message);
                  }
                  e.target.value = '';
                }}
              />
            </Section>
          </>
        );
      case 'reflector':
        return (
          <>
            <Section title="Reflector">
              <Toggle
                label="Enable reflector"
                checked={reflector.enabled}
                onChange={(v) => update((p) => void (p.reflectors[0].enabled = v))}
              />
              <div className="field-grid">
                <Field label="Length" unit="mm">
                  <NumberInput
                    value={reflector.length}
                    min={1}
                    max={2000}
                    digits={2}
                    onChange={(v) => update((p) => void (p.reflectors[0].length = v))}
                  />
                </Field>
                <Field label="Width" unit="mm">
                  <NumberInput
                    value={reflector.width}
                    min={1}
                    max={2000}
                    digits={2}
                    onChange={(v) => update((p) => void (p.reflectors[0].width = v))}
                  />
                </Field>
              </div>
              <RangeField
                label="Reflectance"
                unit="%"
                min={0}
                max={100}
                step={0.5}
                digits={1}
                value={reflector.reflectance * 100}
                onChange={(v) => update((p) => void (p.reflectors[0].reflectance = v / 100))}
              />
            </Section>
            <Section title="Advanced" defaultOpen={false}>
              <Field label="Air gap" unit="mm">
                <NumberInput
                  value={reflector.airGap}
                  min={0}
                  max={10}
                  digits={3}
                  onChange={(v) => update((p) => void (p.reflectors[0].airGap = v))}
                />
              </Field>
              <Field label="Extension" unit="mm" hint="LED 방향(−X)으로 연장한 길이입니다.">
                <NumberInput
                  value={reflector.extension}
                  min={0}
                  max={100}
                  digits={2}
                  onChange={(v) => update((p) => void (p.reflectors[0].extension = v))}
                />
              </Field>
              <RangeField
                label="Specular ratio"
                unit="%"
                min={0}
                max={100}
                step={1}
                digits={0}
                value={reflector.specularRatio * 100}
                onChange={(v) => update((p) => void (p.reflectors[0].specularRatio = v / 100))}
              />
            </Section>
          </>
        );
      case 'shading':
        return (
          <>
            <Section title="Shading Area">
              <Field label="Shading length" unit="mm" hint="입광면에서 차폐·광혼합 영역까지의 길이입니다.">
                <NumberInput
                  value={project.shading.length}
                  min={0}
                  max={lgp.length}
                  digits={2}
                  onChange={(v) => update((p) => void (p.shading.length = v))}
                  testId="shading-length"
                />
              </Field>
              <Segmented
                value={project.shading.mode}
                ariaLabel="차폐 경계 모델"
                options={[
                  { value: 'reference' as const, label: 'Reference' },
                  { value: 'absorbing' as const, label: 'Absorbing' },
                  { value: 'reflecting' as const, label: 'Reflecting' },
                ]}
                onChange={(v) =>
                  update((p) => {
                    p.shading.mode = v;
                    if (v === 'reflecting' && p.shading.reflectance == null) p.shading.reflectance = 0.9;
                  })
                }
              />
              {project.shading.mode === 'absorbing' && (
                <RangeField
                  label="Absorptance"
                  min={0}
                  max={1}
                  step={0.01}
                  digits={2}
                  value={project.shading.absorptance}
                  onChange={(v) => update((p) => void (p.shading.absorptance = v))}
                  hint="불투명 경계: A만큼 흡수, (1−A)는 내부로 반사, 투과는 0입니다."
                />
              )}
              {project.shading.mode === 'reflecting' && (
                <RangeField
                  label="Reflectance"
                  min={0}
                  max={1}
                  step={0.01}
                  digits={2}
                  value={project.shading.reflectance ?? 0.9}
                  onChange={(v) => update((p) => void (p.shading.reflectance = v))}
                  hint="불투명 경계: R만큼 반사, (1−R)은 흡수, 투과는 0입니다."
                />
              )}
              <div className="mini-note">
                Reference는 평가 영역만 표시하고 광선에 영향을 주지 않습니다. 불투명 경계는 잔여 광량을
                임의 투과시키지 않으며 A + R = 1로 에너지를 보존합니다.
              </div>
            </Section>
          </>
        );
      case 'detectors':
        return (
          <Section title="Detectors">
            <div className="mini-note">
              비침투 관측면입니다. Detector는 광선 경로와 에너지 수지에 영향을 주지 않습니다.
            </div>
            {project.detectors.map((d) => (
              <button
                key={d.id}
                type="button"
                className="link-row"
                onClick={() => onSelect({ kind: 'detector', detectorId: d.id })}
              >
                <span>{d.name}</span>
                <em>
                  {d.type} · {d.enabled ? 'on' : 'off'}
                  {d.primary ? ' · primary' : ''}
                </em>
              </button>
            ))}
          </Section>
        );
      case 'detector':
        if (!detector) return <div className="empty-note">Detector를 선택하세요.</div>;
        return (
          <>
            <Section title="Observation">
              <div className="toggle-grid">
                <Toggle
                  label="Enabled"
                  checked={detector.enabled}
                  onChange={(v) => editDetector((d) => void (d.enabled = v))}
                />
                <Toggle
                  label="Primary"
                  checked={detector.primary}
                  onChange={(v) =>
                    update((p) => {
                      for (const d of p.detectors) d.primary = d.id === detector.id ? v : false;
                    })
                  }
                  hint="KPI 요약은 Primary Detector를 기준으로 계산됩니다."
                />
                <Toggle
                  label="Auto position"
                  checked={detector.autoPosition}
                  onChange={(v) => editDetector((d) => void (d.autoPosition = v))}
                />
              </div>
              <div className="field-grid">
                <Field
                  label="Position"
                  unit={`${axis.position} mm`}
                  hint="값을 수정하면 Auto position이 해제됩니다. 위치 변경 시 재해석이 필요합니다."
                >
                  <NumberInput
                    value={detector.position}
                    min={-1000}
                    max={1000}
                    digits={3}
                    onChange={(v) =>
                      editDetector((d) => {
                        d.position = v;
                        d.autoPosition = false;
                      })
                    }
                    testId="detector-position"
                  />
                </Field>
                <Field label="Grid" hint="u × v 누적 분해능 (2…256).">
                  <div className="inline-pair">
                    <NumberInput
                      value={detector.grid.nu}
                      min={2}
                      max={256}
                      digits={0}
                      onChange={(v) => editDetector((d) => void (d.grid.nu = Math.round(v)))}
                      ariaLabel="grid nu"
                    />
                    <NumberInput
                      value={detector.grid.nv}
                      min={2}
                      max={256}
                      digits={0}
                      onChange={(v) => editDetector((d) => void (d.grid.nv = Math.round(v)))}
                      ariaLabel="grid nv"
                    />
                  </div>
                </Field>
              </div>
              <div className="field-grid">
                <Field label={`Area ${axis.u}`} unit="mm">
                  <NumberInput
                    value={detector.area.u}
                    min={0.01}
                    max={2000}
                    digits={2}
                    onChange={(v) => editDetector((d) => void (d.area.u = v))}
                  />
                </Field>
                <Field label={`Area ${axis.v}`} unit="mm">
                  <NumberInput
                    value={detector.area.v}
                    min={0.01}
                    max={2000}
                    digits={2}
                    onChange={(v) => editDetector((d) => void (d.area.v = v))}
                  />
                </Field>
              </div>
              <SelectField
                label="Crossing direction"
                value={detector.crossings}
                options={[
                  { value: 'net', label: 'Net (forward − backward)' },
                  { value: 'forward', label: 'Forward only' },
                  { value: 'backward', label: 'Backward only' },
                ]}
                onChange={(v) => editDetector((d) => void (d.crossings = v))}
                hint="이 Detector만의 방향 필터입니다. 누적된 forward/backward에서 재계산됩니다."
              />
              <div className="mini-note">
                Detector 위치를 바꾸면 기존 결과는 Stale이 되며 재해석이 필요합니다.
              </div>
            </Section>
            <Section title="Filters" defaultOpen={false}>
              <div className="filter-block">
                <div className="filter-head">
                  <span className="field-label">Ray classification</span>
                  <button
                    type="button"
                    className="ghost-btn tiny"
                    onClick={() => editDetector((d) => void (d.classificationFilter = 'all'))}
                  >
                    All
                  </button>
                </div>
                <div className="chip-row">
                  {RAY_CLASSIFICATIONS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip ${classFilter === 'all' || classFilter.has(key) ? 'on' : ''}`}
                      onClick={() => toggleClassification(key)}
                      title="최종 광선 분류 기준 필터입니다."
                    >
                      {RAY_CLASSIFICATION_LABEL[key]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="filter-block">
                <div className="filter-head">
                  <span className="field-label">Source ID</span>
                  <button
                    type="button"
                    className="ghost-btn tiny"
                    onClick={() => editDetector((d) => void (d.sourceFilter = 'all'))}
                  >
                    All LEDs
                  </button>
                </div>
                <div className="chip-row">
                  {Array.from({ length: led.count }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`chip ${sourceFilter.size === 0 || sourceFilter.has(i) ? 'on' : ''}`}
                      onClick={() => toggleSource(i)}
                    >
                      LED {i + 1}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mini-note">
                필터는 Detector별로 독립 적용됩니다. 필터 변경 후에는 현재 결과가 Stale로 표시되므로
                재해석하세요.
              </div>
            </Section>
            <Section title="Color scale" defaultOpen={false}>
              <Toggle
                label="Fixed range"
                checked={detector.colorRange != null}
                onChange={(v) =>
                  editDetector((d) => {
                    d.colorRange = v ? { min: 0, max: d.colorRange?.max ?? 1e-4 } : null;
                  })
                }
              />
              {detector.colorRange && (
                <div className="field-grid">
                  <Field label="Min" unit="W/mm²">
                    <NumberInput
                      value={detector.colorRange.min}
                      min={0}
                      max={1e6}
                      digits={6}
                      onChange={(v) =>
                        editDetector((d) => {
                          if (d.colorRange) d.colorRange.min = v;
                        })
                      }
                    />
                  </Field>
                  <Field label="Max" unit="W/mm²">
                    <NumberInput
                      value={detector.colorRange.max}
                      min={0}
                      max={1e6}
                      digits={6}
                      onChange={(v) =>
                        editDetector((d) => {
                          if (d.colorRange) d.colorRange.max = v;
                        })
                      }
                    />
                  </Field>
                </div>
              )}
            </Section>
          </>
        );
      case 'analysis':
        return (
          <>
            <Section title="Evaluation ROI">
              <div className="field-grid">
                <Field label="ROI start" unit="mm">
                  <NumberInput
                    value={project.analysis.roiStartX}
                    min={0}
                    max={lgp.length}
                    digits={2}
                    onChange={(v) => update((p) => void (p.analysis.roiStartX = v))}
                  />
                </Field>
                <Field label="ROI end" unit="mm">
                  <NumberInput
                    value={project.analysis.roiEndX}
                    min={0}
                    max={lgp.length}
                    digits={2}
                    onChange={(v) => update((p) => void (p.analysis.roiEndX = v))}
                  />
                </Field>
              </div>
              <RangeField
                label="Uniformity threshold"
                min={0}
                max={1}
                step={0.01}
                digits={2}
                value={project.analysis.uniformityThreshold}
                onChange={(v) => update((p) => void (p.analysis.uniformityThreshold = v))}
                hint="Mixing Distance 판정에 사용하는 min/max 임계값입니다."
                testId="uniformity-threshold"
              />
              <div className="field-grid">
                <Field label="Consecutive" unit="stations">
                  <NumberInput
                    value={project.analysis.mixingConsecutive}
                    min={1}
                    max={20}
                    digits={0}
                    onChange={(v) => update((p) => void (p.analysis.mixingConsecutive = Math.round(v)))}
                  />
                </Field>
                <Field label="X stations">
                  <NumberInput
                    value={project.analysis.xScanStations}
                    min={4}
                    max={200}
                    digits={0}
                    onChange={(v) => update((p) => void (p.analysis.xScanStations = Math.round(v)))}
                  />
                </Field>
              </div>
            </Section>
            <Section title="Sampling confidence" defaultOpen={false}>
              <div className="field-grid">
                <Field label="Min effective samples" hint="(Σw)²/Σw² 기준입니다.">
                  <NumberInput
                    value={confidenceThresholds(project).minEffectiveSamples}
                    min={0}
                    max={10000}
                    digits={0}
                    onChange={(v) =>
                      update((p) => {
                        p.analysis.confidence = { ...confidenceThresholds(p), minEffectiveSamples: Math.round(v) };
                      })
                    }
                  />
                </Field>
                <Field label="Max zero-hit ratio">
                  <NumberInput
                    value={confidenceThresholds(project).maxZeroHitRatio}
                    min={0}
                    max={1}
                    digits={2}
                    onChange={(v) =>
                      update((p) => {
                        p.analysis.confidence = { ...confidenceThresholds(p), maxZeroHitRatio: v };
                      })
                    }
                  />
                </Field>
              </div>
              <Field label="Max relative noise">
                <NumberInput
                  value={confidenceThresholds(project).maxRelNoise}
                  min={0}
                  max={1}
                  digits={2}
                  onChange={(v) =>
                    update((p) => {
                      p.analysis.confidence = { ...confidenceThresholds(p), maxRelNoise: v };
                    })
                  }
                />
              </Field>
              <div className="mini-note">
                Zero-power Bin은 평가에서 제외하지 않습니다. Sampling 부족은 별도 Confidence로만 표시되며
                Mixing Distance 확정 PASS와 Sweep Best Case 선정에서 제외됩니다.
              </div>
            </Section>
          </>
        );
      case 'part': {
        if (!part) return <div className="empty-note">Part를 선택하세요.</div>;
        const size = part.native?.sizeMm ?? null;
        const props = part.opticalProperties;
        return (
          <>
            <Section title="Identity">
              <Field label="Part ID" hint="프로젝트와 STEP Assembly 매핑에 저장되는 안정 ID입니다.">
                <input className="text-input" value={part.id} readOnly data-testid="part-id" />
              </Field>
              <Field label="Name">
                <input
                  className="text-input"
                  value={part.name}
                  onChange={(e) => update((p) => renamePart(p, part.id, e.target.value))}
                  data-testid="part-name"
                />
              </Field>
              <div className="mini-note">
                {PART_LABEL[part.kind]} · {part.geometrySource === 'imported' ? 'Imported CAD' : 'Native'} ·
                Geometry Revision <strong>{part.geometryRevision}</strong>
                {part.instanceOf ? ` · instance of ${part.instanceOf}` : ''}
                {part.lightSourceId != null ? ` · Source ${part.lightSourceId + 1}` : ''}
              </div>
              <div className="toggle-grid">
                <Toggle
                  label="Enabled (optical)"
                  checked={part.enabled}
                  onChange={(v) => editPart((x) => void (x.enabled = v))}
                />
                <Toggle
                  label="Visible"
                  checked={part.visible}
                  onChange={(v) => editPart((x) => void (x.visible = v))}
                />
              </div>
            </Section>
            {!size && part.cad && (
              <Section title="Placement (STEP body)" defaultOpen>
                <div className="mini-note">
                  B-Rep은 STEP 원본 좌표를 안고 있고, 이 Part의 Position/Rotation이 배치를 정합니다. 회전하면 CAD
                  Worker가 메시를 다시 만듭니다 (Geometry Revision +1).
                </div>
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <Field key={`pos-${axis}`} label={`Position ${axis.toUpperCase()}`} unit="mm">
                    <NumberInput
                      value={part.transform.positionMm[axis]}
                      min={-2000}
                      max={2000}
                      digits={3}
                      onChange={(v) =>
                        editPart((x) => {
                          x.transform.positionMm = { ...x.transform.positionMm, [axis]: v };
                          bumpGeometry(x);
                        })
                      }
                    />
                  </Field>
                ))}
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <Field key={`rot-${axis}`} label={`Rotation ${axis.toUpperCase()}`} unit="deg">
                    <NumberInput
                      value={part.transform.rotationDeg[axis]}
                      min={-180}
                      max={180}
                      digits={1}
                      onChange={(v) =>
                        editPart((x) => {
                          x.transform.rotationDeg = { ...x.transform.rotationDeg, [axis]: v };
                          bumpGeometry(x);
                        })
                      }
                    />
                  </Field>
                ))}
              </Section>
            )}
            {size && (
              <Section title="Native geometry">
                <div className="field-grid">
                  <Field label="Size X" unit="mm">
                    <NumberInput
                      value={size.x}
                      min={0.001}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        if (!x.native) return;
                        x.native.sizeMm = { ...x.native.sizeMm, x: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                  <Field label="Size Y" unit="mm">
                    <NumberInput
                      value={size.y}
                      min={0.001}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        if (!x.native) return;
                        x.native.sizeMm = { ...x.native.sizeMm, y: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                </div>
                <div className="field-grid">
                  <Field label="Size Z" unit="mm">
                    <NumberInput
                      value={size.z}
                      min={0.001}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        if (!x.native) return;
                        x.native.sizeMm = { ...x.native.sizeMm, z: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                  <Field label="Inner surface">
                    <SelectField
                      label=""
                      value={part.native?.surface ?? 'planar'}
                      options={[
                        { value: 'planar', label: 'Planar' },
                        { value: 'serration', label: 'Physical serration' },
                        { value: 'lenticular', label: 'Lenticular' },
                      ]}
                      onChange={(v) =>
                        editPart((x) => {
                          if (x.native) x.native.surface = v;
                        })
                      }
                    />
                  </Field>
                </div>
                <div className="field-grid">
                  <Field label="Position X" unit="mm">
                    <NumberInput
                      value={part.transform.positionMm.x}
                      min={-2000}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        x.transform.positionMm = { ...x.transform.positionMm, x: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                  <Field label="Position Y" unit="mm">
                    <NumberInput
                      value={part.transform.positionMm.y}
                      min={-2000}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        x.transform.positionMm = { ...x.transform.positionMm, y: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                </div>
                <div className="field-grid">
                  <Field label="Position Z" unit="mm">
                    <NumberInput
                      value={part.transform.positionMm.z}
                      min={-2000}
                      max={2000}
                      digits={3}
                      onChange={(v) => editPart((x) => {
                        x.transform.positionMm = { ...x.transform.positionMm, z: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                  <Field label="Rotation Z" unit="deg">
                    <NumberInput
                      value={part.transform.rotationDeg.z}
                      min={-180}
                      max={180}
                      digits={1}
                      onChange={(v) => editPart((x) => {
                        x.transform.rotationDeg = { ...x.transform.rotationDeg, z: v };
                        bumpGeometry(x);
                      })}
                    />
                  </Field>
                </div>
              </Section>
            )}
            <Section title="Optical role & properties">
              <SelectField
                label="Optical role"
                value={part.opticalRole}
                options={(Object.keys(OPTICAL_ROLE_LABEL) as OpticalRole[]).map((role) => ({
                  value: role,
                  label: OPTICAL_ROLE_LABEL[role],
                }))}
                onChange={(v) => editPart((x) => void (x.opticalRole = v))}
              />
              {part.opticalRole === 'dielectric' && (
                <div className="field-grid">
                  <Field label="Refractive index n">
                    <NumberInput
                      value={props.refractiveIndex ?? 1.49}
                      min={1}
                      max={3}
                      digits={3}
                      onChange={(v) => editPart((x) => void (x.opticalProperties.refractiveIndex = v))}
                    />
                  </Field>
                  <Field label="Absorption" unit="1/mm">
                    <NumberInput
                      value={props.absorptionCoefficient ?? 0}
                      min={0}
                      max={1}
                      digits={5}
                      onChange={(v) => editPart((x) => void (x.opticalProperties.absorptionCoefficient = v))}
                    />
                  </Field>
                </div>
              )}
              {(part.opticalRole === 'guard' || part.opticalRole === 'reflector') && (
                <>
                  <RangeField
                    label="Reflectance"
                    unit="%"
                    min={0}
                    max={100}
                    step={0.5}
                    digits={1}
                    value={(props.reflectance ?? 0) * 100}
                    onChange={(v) => editPart((x) => void (x.opticalProperties.reflectance = v / 100))}
                  />
                  <RangeField
                    label="Diffuse share"
                    unit="%"
                    min={0}
                    max={100}
                    step={1}
                    digits={0}
                    value={(props.diffuseRatio ?? 0) * 100}
                    onChange={(v) => editPart((x) => void (x.opticalProperties.diffuseRatio = v / 100))}
                  />
                  <div className="mini-note">
                    나머지 {(100 - Math.round((props.reflectance ?? 0) * 100))}% 는 흡수됩니다. Guard ON/OFF와
                    Reflectance는 Ray Tracing 광유출 KPI에 직접 반영됩니다.
                  </div>
                </>
              )}
            </Section>
            <Section title="CAD B-Rep (Worker)" defaultOpen={false}>
              <CadBrepPanel project={project} />
            </Section>
            <Section title="STEP Exchange">
              <StepExchangePanel
                project={project}
                part={part}
                faces={cadFaces}
                busy={stepBusy}
                hasSource={project.cadSources.some((source) => source.hash === part.cad?.hash)}
                onImport={(file, mode, partId) => onStepImport?.(file, mode, partId ?? part.id)}
                onExport={(partIds, mode) => onStepExport?.(partIds, mode)}
                update={update}
                onMessage={onMessage}
              />
            </Section>
            <Section title="Part operations">
              <div className="export-row">
                <button
                  type="button"
                  className="btn tiny"
                  onClick={() => {
                    const copy = duplicatePart(project, part.id);
                    if (copy) onSelect({ kind: 'part', partId: copy.id });
                  }}
                  data-testid="duplicate-part"
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="btn tiny danger"
                  disabled={part.kind === 'lgp'}
                  onClick={() => {
                    update((p) => void deletePart(p, part.id));
                    onSelect(null);
                    onMessage(`${part.name} 삭제됨`);
                  }}
                  data-testid="delete-part"
                >
                  Delete
                </button>
              </div>
              <div className="mini-note">
                Imported Part는 Position·Rotation과 Optical Role/Property를 편집할 수 있습니다. STEP 교체 시 Face
                Mapping이 보존되지 않으면 Face별 역할을 다시 지정해야 합니다.
              </div>
            </Section>
          </>
        );
      }
      case 'serration':
        return (
          <Section title="Effective Serration">
            <Toggle
              label="Enable equivalent serration"
              checked={project.serration.enabled}
              onChange={(v) => update((p) => void (p.serration.enabled = v))}
              testId="serration-toggle"
            />
            <div className="field-grid">
              <Field label="Reference full angle" unit="deg">
                <NumberInput
                  value={project.serration.referenceFullAngleDeg}
                  min={10}
                  max={179}
                  digits={1}
                  onChange={(v) => update((p) => void (p.serration.referenceFullAngleDeg = v))}
                />
              </Field>
              <Field label="Horizontal expansion" unit="×">
                <NumberInput
                  value={project.serration.horizontalExpansion}
                  min={1}
                  max={4}
                  digits={2}
                  onChange={(v) => update((p) => void (p.serration.horizontalExpansion = v))}
                  testId="serration-expansion"
                />
              </Field>
            </div>
            <Field label="Target full angle" unit="deg" hint="Reference × expansion. 60° × 2 = 120°.">
              <NumberInput
                value={project.serration.referenceFullAngleDeg * project.serration.horizontalExpansion}
                min={10}
                max={180}
                digits={1}
                onChange={(v) => update((p) => void (p.serration.targetFullAngleDeg = v))}
              />
            </Field>
            <div className="toggle-grid">
              <Toggle
                label="Preserve vertical angle"
                checked={project.serration.preserveVertical}
                onChange={(v) => update((p) => void (p.serration.preserveVertical = v))}
              />
              <Toggle
                label="Preserve optical power"
                checked={project.serration.preservePower}
                onChange={(v) => update((p) => void (p.serration.preservePower = v))}
              />
            </div>
            <div className="mini-note">
              상태: {serration.active ? '적용 중' : '미적용'} · H ×{project.serration.horizontalExpansion} ·{' '}
              {project.serration.referenceFullAngleDeg}° → {project.serration.targetFullAngleDeg}°
              {serration.reason ? ` · ${serration.reason}` : ''}
            </div>
            <div className="mini-note">
              Physical serration CAD Surface가 LGP 입광면에 지정되면 등가 모델은 자동으로 꺼집니다(광확산 이중
              계산 금지). 미세구조 해석 정확도는 Tessellation과 Ray Sampling 해상도에 의존합니다.
            </div>
          </Section>
        );
      case 'extraction': {
        const cfg = project.extraction;
        const validation = validateExtraction(cfg, project);
        const preview = patternPreviewRaster(project, cfg, 32, 8);
        const lgpLength = project.geometry.lgp.length;
        const setCfg = (fn: (c: typeof cfg) => void) => update((p) => fn(p.extraction));
        return (
          <>
            <Section title="Extraction Pattern">
              <Toggle
                label="Extraction ON/OFF"
                checked={cfg.enabled && cfg.mode !== 'none'}
                onChange={(v) =>
                  setCfg((c) => {
                    c.enabled = v;
                    c.mode = v ? 'effective' : 'none';
                    // Switching Extraction ON with no pattern yet picks the demo
                    // gradient instead of silently staying inert.
                    if (v && c.patternType === 'none') c.patternType = 'linear';
                  })
                }
                testId="extraction-toggle"
              />
              <SelectField
                label="Pattern type"
                hint="None / Uniform / Linear / Nonlinear (γ) / Segmented / Custom Map."
                value={cfg.patternType}
                onChange={(v) => setCfg((c) => void (c.patternType = v as ExtractionPatternType))}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'uniform', label: 'Uniform' },
                  { value: 'linear', label: 'Linear Gradient' },
                  { value: 'nonlinear', label: 'Nonlinear Gradient (γ)' },
                  { value: 'segmented', label: 'Segmented' },
                  { value: 'custom', label: 'Custom Map (CSV)' },
                ]}
                testId="extraction-type"
              />
              {(cfg.patternType === 'linear' || cfg.patternType === 'nonlinear') && (
                <div className="field-grid">
                  <Field label="Start probability" unit="%">
                    <NumberInput
                      value={cfg.startProbability * 100}
                      min={0}
                      max={100}
                      digits={1}
                      onChange={(v) => setCfg((c) => void (c.startProbability = v / 100))}
                      testId="extraction-start"
                    />
                  </Field>
                  <Field label="End probability" unit="%">
                    <NumberInput
                      value={cfg.endProbability * 100}
                      min={0}
                      max={100}
                      digits={1}
                      onChange={(v) => setCfg((c) => void (c.endProbability = v / 100))}
                      testId="extraction-end"
                    />
                  </Field>
                </div>
              )}
              {cfg.patternType === 'uniform' && (
                <Field label="Extraction probability" unit="%">
                  <NumberInput
                    value={cfg.uniformProbability * 100}
                    min={0}
                    max={100}
                    digits={1}
                    onChange={(v) => setCfg((c) => void (c.uniformProbability = v / 100))}
                    testId="extraction-uniform"
                  />
                </Field>
              )}
              <div className="field-grid">
                <Field label="Pattern Start X" unit="mm" hint="Shading Length 자동 연동.">
                  <NumberInput
                    value={cfg.autoStart ? project.shading.length : cfg.startX}
                    min={0}
                    max={lgpLength}
                    digits={2}
                    onChange={(v) => setCfg((c) => { c.autoStart = false; c.startX = v; })}
                  />
                </Field>
                <Field label="Pattern End X" unit="mm">
                  <NumberInput
                    value={cfg.endX}
                    min={0.1}
                    max={lgpLength}
                    digits={2}
                    onChange={(v) => setCfg((c) => void (c.endX = v))}
                  />
                </Field>
              </div>
              <Toggle
                label="Pattern Start follows Shading Length"
                checked={cfg.autoStart}
                onChange={(v) => setCfg((c) => void (c.autoStart = v))}
              />
              <div className="pattern-preview" data-testid="pattern-preview" title="P_ext 미리보기 (진할수록 추출 확률 높음, 최대값 기준 정규화 표시)">
                {Array.from(preview.values).map((p, i) => (
                  <span
                    key={i}
                    style={{
                      background: `rgba(124, 77, 255, ${(
                        0.05 +
                        0.9 * (preview.max > 0 ? p / preview.max : 0)
                      ).toFixed(3)})`,
                    }}
                  />
                ))}
              </div>
              <div className="mini-note">
                P_ext {preview.min.toFixed(2)}…{preview.max.toFixed(2)} · 평균 {(preview.mean * 100).toFixed(1)} % · LGP Local Coordinate (X 입광 방향)
              </div>
            </Section>

            <Section title="Presets" defaultOpen>
              <div className="preset-row">
                {EXTRACTION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="preset"
                    title={preset.description}
                    onClick={() =>
                      update((p) => {
                        const notes = applyExtractionPreset(p, preset.id);
                        onMessage(notes[0] ?? preset.name);
                      })
                    }
                    data-testid={`extraction-preset-${preset.id}`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              <div className="mini-note">
                모든 Preset은 동일 LED 입력 Power·Ray Count·Seed를 유지합니다 (WP-08).
              </div>
            </Section>

            <Section title="Pattern Visualization" defaultOpen>
              <Segmented
                value={view?.patternVisualization ?? 'none'}
                ariaLabel="Pattern visualisation"
                options={[
                  { value: 'none' as const, label: 'None' },
                  { value: 'dots' as const, label: 'Dot Preview' },
                  { value: 'heatmap' as const, label: 'Heatmap' },
                ]}
                onChange={(v) => setView?.({ patternVisualization: v })}
              />
              <div className="mini-note">
                시각화 전용입니다. Dot Mesh는 광학 Intersection Solver에 포함되지 않습니다.
              </div>
            </Section>

            <Section title="Advanced" defaultOpen={false}>
              <SelectField
                label="Pattern Mode"
                hint="Physical CAD Surface에는 Effective Extraction을 중복 적용하지 않습니다."
                value={cfg.mode}
                onChange={(v) => setCfg((c) => void (c.mode = v as typeof c.mode))}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'effective', label: 'Effective Extraction' },
                  { value: 'physical-cad', label: 'Physical CAD' },
                ]}
              />
              <Field label="Gradient exponent γ" hint="γ = 1 Linear · γ > 1 후단 집중 · 0 < γ < 1 전단 집중">
                <NumberInput
                  value={cfg.gamma}
                  min={0.05}
                  max={10}
                  digits={2}
                  onChange={(v) => setCfg((c) => void (c.gamma = v))}
                />
              </Field>
              <SelectField
                label="Scattering model"
                value={cfg.scattering}
                onChange={(v) => setCfg((c) => void (c.scattering = v as ExtractionScatteringModel))}
                options={[
                  { value: 'lambertian', label: 'Lambertian (default)' },
                  { value: 'directional', label: 'Directional' },
                  { value: 'mixed', label: 'Mixed' },
                ]}
              />
              <div className="field-grid">
                <Field label="Directional angle" unit="deg">
                  <NumberInput
                    value={cfg.directionalAngleDeg}
                    min={0}
                    max={89}
                    digits={1}
                    onChange={(v) => setCfg((c) => void (c.directionalAngleDeg = v))}
                  />
                </Field>
                <Field label="Directional azimuth" unit="deg">
                  <NumberInput
                    value={cfg.directionalAzimuthDeg}
                    min={-180}
                    max={180}
                    digits={1}
                    onChange={(v) => setCfg((c) => void (c.directionalAzimuthDeg = v))}
                  />
                </Field>
              </div>
              <Field label="Mixed diffuse ratio">
                <NumberInput
                  value={cfg.mixedDiffuseRatio}
                  min={0}
                  max={1}
                  digits={2}
                  onChange={(v) => setCfg((c) => void (c.mixedDiffuseRatio = v))}
                />
              </Field>
              <Field label="Pattern absorptance" unit="%" hint="기본 0 % — Pattern은 광량을 생성하지 않습니다.">
                <NumberInput
                  value={cfg.absorptance * 100}
                  min={0}
                  max={100}
                  digits={1}
                  onChange={(v) => setCfg((c) => void (c.absorptance = v / 100))}
                />
              </Field>
              <Toggle
                label="Exclude LED shading area (X < Shading Length ⇒ P = 0)"
                checked={cfg.excludeShading}
                onChange={(v) => setCfg((c) => void (c.excludeShading = v))}
              />

              {cfg.patternType === 'segmented' && (
                <div className="segments" data-testid="extraction-segments">
                  {cfg.segments.map((seg, index) => (
                    <div className="segment-row" key={seg.id}>
                      <NumberInput
                        value={seg.x0}
                        min={0}
                        max={lgpLength}
                        digits={2}
                        onChange={(v) => setCfg((c) => void (c.segments[index].x0 = v))}
                      />
                      <NumberInput
                        value={seg.x1}
                        min={0}
                        max={lgpLength}
                        digits={2}
                        onChange={(v) => setCfg((c) => void (c.segments[index].x1 = v))}
                      />
                      <NumberInput
                        value={seg.probability * 100}
                        min={0}
                        max={100}
                        digits={1}
                        onChange={(v) => setCfg((c) => void (c.segments[index].probability = v / 100))}
                      />
                      <button
                        type="button"
                        className="ghost-btn tiny"
                        title="구간 삭제"
                        onClick={() => setCfg((c) => void (c.segments = c.segments.filter((s) => s.id !== seg.id)))}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="ghost-btn tiny"
                    data-testid="extraction-add-segment"
                    onClick={() =>
                      setCfg((c) => {
                        const last = c.segments[c.segments.length - 1];
                        const x0 = last ? last.x1 : project.shading.length;
                        c.segments = [
                          ...c.segments,
                          {
                            id: `seg-${Date.now().toString(36)}`,
                            x0,
                            x1: Math.min(lgpLength, x0 + 5),
                            probability: 0.1,
                          },
                        ];
                      })
                    }
                  >
                    + 구간 추가
                  </button>
                  <div className="mini-note">X0 · X1 (mm) · P (%) — 중복 구간과 잘못된 범위는 저장 전에 검증됩니다.</div>
                </div>
              )}

              {cfg.patternType === 'custom' && (
                <div className="custom-map" data-testid="extraction-map">
                  <button
                    type="button"
                    className="btn tiny"
                    onClick={() => mapRef.current?.click()}
                  >
                    CSV 2D Map 불러오기
                  </button>
                  <input
                    ref={mapRef}
                    type="file"
                    accept=".csv,text/csv"
                    style={{ display: 'none' }}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      const text = await file.text();
                      const result = parseExtractionMapCsv(text, {
                        name: file.name,
                        xMin: 0,
                        xMax: project.geometry.lgp.length,
                        yMin: -project.geometry.lgp.width / 2,
                        yMax: project.geometry.lgp.width / 2,
                        normalize: true,
                      });
                      if (!result.map) {
                        onMessage(result.errors[0] ?? 'CSV Map을 읽지 못했습니다.');
                        return;
                      }
                      setCfg((c) => void (c.map = result.map));
                      onMessage(
                        `${file.name} · ${result.map.columns} × ${result.map.rows} · raw max ${result.map.rawMax.toFixed(3)}${
                          result.map.normalized ? ' (normalized)' : ''
                        }`,
                      );
                    }}
                  />
                  {cfg.map ? (
                    <div className="mini-note">
                      {cfg.map.name} · {cfg.map.columns} × {cfg.map.rows} · X {cfg.map.xMin}…{cfg.map.xMax} mm ·
                      Y {cfg.map.yMin}…{cfg.map.yMax} mm · 단위: 0 = 추출 없음, 1 = 모든 Hit에서 추출
                    </div>
                  ) : (
                    <div className="mini-note">CSV 격자 (값 0…1)를 불러오면 Bilinear Interpolation으로 적용됩니다.</div>
                  )}
                </div>
              )}

              {validation.errors.length > 0 && (
                <div className="mini-note bad">
                  {validation.errors.map((e) => (
                    <div key={e}>⚠ {e}</div>
                  ))}
                </div>
              )}
              {validation.warnings.length > 0 && (
                <div className="mini-note">
                  {validation.warnings.map((w) => (
                    <div key={w}>· {w}</div>
                  ))}
                </div>
              )}
              <div className="mini-note">
                Extraction Pattern은 CAD Geometry를 변경하지 않습니다. STEP Export에는 기본 LGP 형상만 포함되고 Probability Map은 프로젝트 JSON / .luminea.zip에 저장됩니다.
              </div>
            </Section>
          </>
        );
      }
      case 'solver':
      default:
        return (
          <>
            <Section title="Solver">
              <div className="preset-row">
                {RAY_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={`preset ${project.simulation.rayCount === p.value ? 'active' : ''}`}
                    onClick={() => update((d) => void (d.simulation.rayCount = p.value))}
                    title={`${p.value.toLocaleString()} rays`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <Field label="Ray count" hint="연산 광선 수입니다. 렌더링 광선은 별도로 제한됩니다.">
                <NumberInput
                  value={project.simulation.rayCount}
                  min={1}
                  max={1000000}
                  digits={0}
                  onChange={(v) => update((p) => void (p.simulation.rayCount = Math.round(v)))}
                  testId="ray-count"
                />
              </Field>
              <Field label="Random seed" hint="동일 Seed와 입력에서 항상 같은 결과를 재현합니다.">
                <NumberInput
                  value={project.simulation.randomSeed}
                  min={0}
                  max={2147483647}
                  digits={0}
                  onChange={(v) => update((p) => void (p.simulation.randomSeed = Math.round(v)))}
                />
              </Field>
              <Toggle
                label="Bulk absorption (Beer–Lambert)"
                checked={project.simulation.bulkAbsorption}
                onChange={(v) => update((p) => void (p.simulation.bulkAbsorption = v))}
              />
              <Field
                label="Solver"
                hint="Deterministic: 모든 Fresnel 분기 추적(기준/검증). Fast: 확률 Fresnel + Russian Roulette(대규모 Distribution). Auto: Guard가 있거나 2,000 rays 이상이면 Fast."
              >
                <Segmented
                  value={project.simulation.solverMode ?? 'auto'}
                  ariaLabel="Solver mode"
                  options={[
                    { value: 'auto' as const, label: 'Auto' },
                    { value: 'deterministic' as const, label: 'Det.' },
                    { value: 'fast' as const, label: 'Fast' },
                  ]}
                  onChange={(v) => update((p) => void (p.simulation.solverMode = v))}
                />
              </Field>
            </Section>
            <Section title="Tessellation Quality" defaultOpen>
              <div className="preset-row">
                {(Object.keys(TESSELATION_PRESETS) as Array<'fast' | 'standard' | 'fine'>).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`preset ${(project.tessellation?.preset ?? 'standard') === key ? 'active' : ''}`}
                    onClick={() => update((p) => void (p.tessellation = { ...(p.tessellation ?? { preset: 'standard' }), preset: key }))}
                    data-testid={`tessellation-${key}`}
                  >
                    {TESSELATION_PRESETS[key].label} {TESSELATION_PRESETS[key].linearDeflectionMm}
                  </button>
                ))}
              </div>
              <div className="mini-note">
                Rendering Mesh와 Optical Mesh는 같은 Geometry Revision·Tessellation Quality를 사용합니다. 재질/광학 속성
                변경은 재텍셀레이션을 유발하지 않습니다.
              </div>
            </Section>
            <Section title="Advanced" defaultOpen={false}>
              <Field label="Max bounces">
                <NumberInput
                  value={project.simulation.maxBounces}
                  min={1}
                  max={2048}
                  digits={0}
                  onChange={(v) => update((p) => void (p.simulation.maxBounces = Math.round(v)))}
                />
              </Field>
              <Field label="Min power fraction">
                <NumberInput
                  value={project.simulation.minPowerFraction}
                  min={1e-12}
                  max={1}
                  digits={9}
                  onChange={(v) => update((p) => void (p.simulation.minPowerFraction = v))}
                />
              </Field>
              <Field label="Linear deflection" unit="mm">
                <NumberInput
                  value={tessellationQuality(project).linearDeflectionMm}
                  min={0.001}
                  max={2}
                  digits={3}
                  onChange={(v) =>
                    update((p) => void (p.tessellation = { ...(p.tessellation ?? { preset: 'standard' }), linearDeflectionMm: v }))
                  }
                />
              </Field>
              <Field label="Angular deflection" unit="rad">
                <NumberInput
                  value={tessellationQuality(project).angularDeflectionRad}
                  min={0.01}
                  max={1.2}
                  digits={3}
                  onChange={(v) =>
                    update((p) => void (p.tessellation = { ...(p.tessellation ?? { preset: 'standard' }), angularDeflectionRad: v }))
                  }
                />
              </Field>
              <div className="mini-note">
                Triangle count · BVH build time · Mesh memory는 Part Drawer의 CAD B-Rep (Worker) 패널에서 확인합니다.
              </div>
            </Section>
          </>
        );
    }
  };

  return (
    <aside className="drawer" data-testid="property-drawer" aria-label="Property drawer">
      <div className="drawer-head">
        <div>
          <span className="drawer-kicker">Properties</span>
          <strong>{TITLES[selection.kind] ?? 'Properties'}</strong>
        </div>
        <button type="button" className="ghost-btn" onClick={onClose} title="선택 해제 (Esc)">
          ✕
        </button>
      </div>
      <div className="drawer-body">{body()}</div>
    </aside>
  );
}
