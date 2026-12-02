import { MATERIAL_PRESETS } from '../engine/constants';
import type { DetectorConfig, ProjectFile } from '../engine/project';
import { activeLed, activeReflector } from '../engine/project';
import { RAY_CLASSIFICATION_LABEL, RAY_CLASSIFICATIONS } from '../engine/types';
import type { RayClassification } from '../engine/types';
import { Field, NumberInput, RangeField, Section, Segmented, SelectField, Toggle } from './controls';

interface LeftPanelProps {
  project: ProjectFile;
  update: (fn: (draft: ProjectFile) => void) => void;
  disabled: boolean;
  onCollapse: () => void;
  selectedDetectorId: string;
  onSelectDetector: (id: string) => void;
}

const KIND_OPTIONS = [
  { value: 'lambertian' as const, label: 'Lambertian' },
  { value: 'generalized-lambertian' as const, label: 'Generalized Lambertian' },
  { value: 'uniform' as const, label: 'Uniform' },
  { value: 'custom' as const, label: 'Custom (CSV)' },
];

// Measured on the reference Chromium build (docs/PERFORMANCE.md).
const RAY_PRESETS = [
  { label: 'Interactive', value: 1000, note: '100–1,000 rays · <0.2 s' },
  { label: 'Preview', value: 10000, note: '10,000 rays · 1.3 s' },
  { label: 'Standard', value: 100000, note: '100,000 rays · 8.0 s' },
  { label: 'Precision', value: 1000000, note: '1,000,000 rays · 65 s' },
];

export function LeftPanel({
  project,
  update,
  disabled,
  onCollapse,
  selectedDetectorId,
  onSelectDetector,
}: LeftPanelProps) {
  const led = activeLed(project);
  const reflector = activeReflector(project);
  const lgp = project.geometry.lgp;
  const mat = project.materials.lgp;
  const detector =
    project.detectors.find((d) => d.id === selectedDetectorId) ?? project.detectors[0] ?? null;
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
      case 'xz-section':
      default:
        return { u: 'X', v: 'Z', position: 'Y' };
    }
  };
  const axis = detector ? axisLabel(detector) : { u: 'u', v: 'v', position: 'X' };
  const classFilter: Set<string> | 'all' = detector
    ? detector.classificationFilter === 'all'
      ? 'all'
      : new Set(detector.classificationFilter)
    : new Set<string>();
  const toggleClassification = (key: RayClassification) => {
    editDetector((d) => {
      const set =
        d.classificationFilter === 'all'
          ? new Set<string>(RAY_CLASSIFICATIONS)
          : new Set<string>(d.classificationFilter);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      d.classificationFilter =
        set.size === RAY_CLASSIFICATIONS.length ? 'all' : [...set];
    });
  };
  const sourceFilter: Set<number> = detector
    ? detector.sourceFilter === 'all'
      ? new Set()
      : new Set(detector.sourceFilter)
    : new Set();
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

  return (
    <div className={`panel panel-left ${disabled ? 'is-disabled' : ''}`}>
      <div className="panel-head">
        <span className="panel-title">설계 파라미터</span>
        <span className="panel-note">mm · deg</span>
        <button type="button" className="collapse-btn" onClick={onCollapse} title="패널 접기">
          ⟨
        </button>
      </div>

      <div className="panel-scroll">
        <Section title="형상" subtitle="LGP">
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
          <Field label="Thickness" unit="mm" hint="LGP 두께입니다. TIR 임계각과 함께 누설 특성을 결정합니다.">
            <NumberInput
              value={lgp.thickness}
              min={0.2}
              max={50}
              digits={2}
              onChange={(v) => update((p) => void (p.geometry.lgp.thickness = v))}
            />
          </Field>
        </Section>

        <Section title="재질" subtitle="LGP Material">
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
          <Field label="Absorption α" unit="1/mm" hint="Beer–Lambert 흡수 계수입니다. 0이면 무손실입니다.">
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

        <Section title="LED 배열" subtitle="Source">
          <Field label="LED Count" hint="한 배열에 배치되는 LED 수입니다.">
            <NumberInput
              value={led.count}
              min={1}
              max={64}
              digits={0}
              onChange={(v) => update((p) => void (p.lightSources[0].count = Math.round(v)))}
              testId="led-count"
            />
          </Field>
          <Field label="Pitch" unit="mm" hint="LED 중심 간격입니다. Y축 방향입니다.">
            <NumberInput
              value={led.pitch}
              min={0.1}
              max={200}
              digits={2}
              onChange={(v) => update((p) => void (p.lightSources[0].pitch = v))}
            />
          </Field>
          <Field label="Emitting width" unit="mm" hint="발광면의 Y 방향 폭입니다.">
            <NumberInput
              value={led.emittingWidth}
              min={0.05}
              max={50}
              digits={2}
              onChange={(v) => update((p) => void (p.lightSources[0].emittingWidth = v))}
            />
          </Field>
          <Field label="Emitting height" unit="mm" hint="발광면의 Z 방향 높이입니다.">
            <NumberInput
              value={led.emittingHeight}
              min={0.05}
              max={50}
              digits={2}
              onChange={(v) => update((p) => void (p.lightSources[0].emittingHeight = v))}
            />
          </Field>
          <Field label="LED–LGP gap" unit="mm" hint="발광면과 입광면 사이의 공기 간격입니다.">
            <NumberInput
              value={led.gap}
              min={0}
              max={20}
              digits={3}
              onChange={(v) => update((p) => void (p.lightSources[0].gap = v))}
            />
          </Field>
          <div className="field-grid">
            <Field label="Offset Y" unit="mm" hint="LED 배열 전체를 Y축으로 이동합니다.">
              <NumberInput
                value={led.offsetY}
                min={-500}
                max={500}
                digits={2}
                onChange={(v) => update((p) => void (p.lightSources[0].offsetY = v))}
              />
            </Field>
            <Field label="Offset Z" unit="mm" hint="LED 배열 전체를 두께 방향으로 이동합니다.">
              <NumberInput
                value={led.offsetZ}
                min={-20}
                max={20}
                digits={2}
                onChange={(v) => update((p) => void (p.lightSources[0].offsetZ = v))}
                testId="led-offset-z"
              />
            </Field>
          </div>
          <div className="field-grid">
            <Field label="Tilt H" unit="deg" hint="수평 방향(Z축) 틸트입니다.">
              <NumberInput
                value={led.horizontalTiltDeg}
                min={-45}
                max={45}
                digits={1}
                onChange={(v) => update((p) => void (p.lightSources[0].horizontalTiltDeg = v))}
              />
            </Field>
            <Field label="Tilt V" unit="deg" hint="수직 방향(Y축) 틸트입니다.">
              <NumberInput
                value={led.verticalTiltDeg}
                min={-45}
                max={45}
                digits={1}
                onChange={(v) => update((p) => void (p.lightSources[0].verticalTiltDeg = v))}
              />
            </Field>
          </div>
          <Field label="Power / LED" unit="W" hint="LED 1개당 상대 광학 파워입니다. 총 입력 광속은 개수 × 값입니다.">
            <NumberInput
              value={led.powerPerLed}
              min={0}
              max={100}
              digits={2}
              onChange={(v) => update((p) => void (p.lightSources[0].powerPerLed = v))}
            />
          </Field>
          <SelectField
            label="Source type"
            value={led.sourceType}
            options={[
              { value: 'rectangular', label: 'Rectangular area source' },
              { value: 'point', label: 'Point source' },
            ]}
            onChange={(v) => update((p) => void (p.lightSources[0].sourceType = v))}
          />
        </Section>

        <Section title="배광 모델" subtitle="Distribution">
          <SelectField
            label="Model"
            value={led.distribution.kind}
            options={KIND_OPTIONS}
            onChange={(v) => update((p) => void (p.lightSources[0].distribution.kind = v))}
            testId="distribution-kind"
          />
          {led.distribution.kind === 'generalized-lambertian' && (
            <Field label="Half-intensity" unit="deg" hint="광도가 최대값의 50%가 되는 각도입니다.">
              <NumberInput
                value={led.distribution.halfIntensityAngleDeg}
                min={1}
                max={89}
                digits={1}
                onChange={(v) => update((p) => void (p.lightSources[0].distribution.halfIntensityAngleDeg = v))}
                testId="half-angle"
              />
            </Field>
          )}
          <Field label="Cut-off" unit="deg" hint="이 각도 밖으로는 광을 방출하지 않습니다. 90°는 차단 없음입니다.">
            <NumberInput
              value={led.distribution.cutoffAngleDeg}
              min={1}
              max={90}
              digits={1}
              onChange={(v) => update((p) => void (p.lightSources[0].distribution.cutoffAngleDeg = v))}
            />
          </Field>
          <Segmented
            value={led.distribution.axis}
            ariaLabel="배광 축"
            options={[
              { value: 'both' as const, label: 'Both' },
              { value: 'horizontal' as const, label: 'H' },
              { value: 'vertical' as const, label: 'V' },
            ]}
            onChange={(v) => update((p) => void (p.lightSources[0].distribution.axis = v))}
          />
          <div className="mini-note">
            총 입력 광속은 배광과 무관하게 {(led.powerPerLed * led.count).toFixed(2)} W로 정규화됩니다.
          </div>
        </Section>

        <Section title="반사판" subtitle="Reflector">
          <Toggle
            label="Enable reflector"
            checked={reflector.enabled}
            onChange={(v) => update((p) => void (p.reflectors[0].enabled = v))}
          />
          <div className="field-grid">
            <Field label="Length" unit="mm" hint="X 방향 길이입니다.">
              <NumberInput
                value={reflector.length}
                min={1}
                max={2000}
                digits={2}
                onChange={(v) => update((p) => void (p.reflectors[0].length = v))}
              />
            </Field>
            <Field label="Width" unit="mm" hint="Y 방향 폭입니다.">
              <NumberInput
                value={reflector.width}
                min={1}
                max={2000}
                digits={2}
                onChange={(v) => update((p) => void (p.reflectors[0].width = v))}
              />
            </Field>
          </div>
          <Field label="Air gap" unit="mm" hint="LGP 하부면과 반사판 사이의 공기 간격입니다.">
            <NumberInput
              value={reflector.airGap}
              min={0}
              max={10}
              digits={3}
              onChange={(v) => update((p) => void (p.reflectors[0].airGap = v))}
            />
          </Field>
          <Field label="Extension" unit="mm" hint="LED 방향(−X)으로 반사판을 연장한 길이입니다.">
            <NumberInput
              value={reflector.extension}
              min={0}
              max={100}
              digits={2}
              onChange={(v) => update((p) => void (p.reflectors[0].extension = v))}
            />
          </Field>
          <RangeField
            label="Reflectance"
            unit="%"
            min={0}
            max={100}
            step={0.5}
            digits={1}
            value={reflector.reflectance * 100}
            onChange={(v) => update((p) => void (p.reflectors[0].reflectance = v / 100))}
            hint="반사판의 총 반사율입니다."
          />
          <RangeField
            label="Specular ratio"
            unit="%"
            min={0}
            max={100}
            step={1}
            digits={0}
            value={reflector.specularRatio * 100}
            onChange={(v) => update((p) => void (p.reflectors[0].specularRatio = v / 100))}
            hint="반사 성분 중 정반사 비율입니다. 나머지는 Lambertian 확산 반사입니다."
          />
        </Section>

        <Section title="차폐 영역" subtitle="Shading">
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
            ariaLabel="차폐 모드"
            options={[
              { value: 'reference' as const, label: 'Reference' },
              { value: 'physical' as const, label: 'Physical' },
            ]}
            onChange={(v) => update((p) => void (p.shading.mode = v))}
          />
          <div className="mini-note">
            Reference는 평가 영역만 표시하고 광선에 영향을 주지 않습니다. Physical은 이상 흡수 경계로
            광선을 차단합니다.
          </div>
        </Section>

        <Section title="Detector" subtitle="WO-04 · 비침투 관측면">
          {project.detectors.length === 0 ? (
            <div className="empty-note">프로젝트에 Detector가 없습니다.</div>
          ) : (
            <>
              <SelectField
                label="Active detector"
                value={detector?.id ?? ''}
                options={project.detectors.map((d) => ({ value: d.id, label: d.name }))}
                onChange={onSelectDetector}
                testId="detector-select"
              />
              {detector && (
                <>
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
                      hint={
                        detector.type === 'yz-plane'
                          ? 'X = Shading Length로 자동 연동됩니다 (WO-04 §8.3).'
                          : detector.type === 'xy-surface'
                            ? '상부면 Z = T/2에 자동 배치되고 면적이 LGP를 따릅니다.'
                            : detector.type === 'entrance'
                              ? 'X = 0 입광면에 고정됩니다.'
                              : 'LGP 중심 Y = 0 단면에 자동 배치됩니다.'
                      }
                    />
                  </div>
                  <div className="field-grid">
                    <Field
                      label="Position"
                      unit={`${axis.position} mm`}
                      hint={`${axis.position}축 위치입니다. 값을 수정하면 Auto position이 해제됩니다.`}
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
                    <Field label="Grid" hint="u × v 누적 분해능입니다 (2…256).">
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
                    <Field label={`Area ${axis.u}`} unit="mm" hint={`Detector의 ${axis.u} 방향 크기입니다.`}>
                      <NumberInput
                        value={detector.area.u}
                        min={0.01}
                        max={2000}
                        digits={2}
                        onChange={(v) => editDetector((d) => void (d.area.u = v))}
                      />
                    </Field>
                    <Field label={`Area ${axis.v}`} unit="mm" hint={`Detector의 ${axis.v} 방향 크기입니다.`}>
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
                      { value: 'net', label: 'Net flux (forward − backward)' },
                      { value: 'forward', label: 'Forward crossing only' },
                      { value: 'backward', label: 'Backward crossing only' },
                    ]}
                    onChange={(v) => editDetector((d) => void (d.crossings = v))}
                    hint="Detector를 통과하는 광선의 순방향/역방향/순유량 집계 정책입니다."
                  />
                  <div className="filter-block">
                    <div className="filter-head">
                      <span className="field-label">Ray classification filter</span>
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
                      <span className="field-label">Source ID filter</span>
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
                    Non-invasive: Detector는 광선 경로나 에너지 수지에 영향을 주지 않으며, 관측 유량은 최종
                    에너지 수지에 합산되지 않습니다.
                  </div>
                </>
              )}
            </>
          )}
        </Section>

        <Section title="Analysis" subtitle="Uniformity · Mixing">
          <div className="field-grid">
            <Field label="ROI start" unit="mm" hint="Uniformity 평가 영역의 시작 X입니다.">
              <NumberInput
                value={project.analysis.roiStartX}
                min={0}
                max={lgp.length}
                digits={2}
                onChange={(v) => update((p) => void (p.analysis.roiStartX = v))}
              />
            </Field>
            <Field label="ROI end" unit="mm" hint="Uniformity 평가 영역의 끝 X입니다.">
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
            hint="Mixing Distance 판정에 사용하는 min/max 균일도 임계값입니다."
            testId="uniformity-threshold"
          />
          <div className="field-grid">
            <Field label="Consecutive" unit="stations" hint="임계값을 연속으로 만족해야 하는 X-station 수입니다.">
              <NumberInput
                value={project.analysis.mixingConsecutive}
                min={1}
                max={20}
                digits={0}
                onChange={(v) => update((p) => void (p.analysis.mixingConsecutive = Math.round(v)))}
              />
            </Field>
            <Field label="Min cells rays" hint="Uniformity 계산에 포함할 최소 Cell 당 광선 수입니다.">
              <NumberInput
                value={project.analysis.minCellRays}
                min={1}
                max={1000}
                digits={0}
                onChange={(v) => update((p) => void (p.analysis.minCellRays = Math.round(v)))}
              />
            </Field>
          </div>
          <div className="field-grid">
            <Field label="X-scan stations" hint="Mixing Distance와 X-profile용 가상 단면 수입니다.">
              <NumberInput
                value={project.analysis.xScanStations}
                min={4}
                max={200}
                digits={0}
                onChange={(v) => update((p) => void (p.analysis.xScanStations = Math.round(v)))}
              />
            </Field>
            <Field label="X-scan bins" hint="X 단면의 Y 분해능입니다.">
              <NumberInput
                value={project.analysis.xScanBins}
                min={4}
                max={128}
                digits={0}
                onChange={(v) => update((p) => void (p.analysis.xScanBins = Math.round(v)))}
              />
            </Field>
          </div>
          <div className="mini-note">
            Uniformity = min/max (ROI · Grid · Ray Count와 함께 기록). Mixing Distance는 지정 Threshold를
            연속 구간으로 만족하는 최초 X이며, 광선 수 부족에 따른 통계적 Noise를 함께 표시합니다.
          </div>
        </Section>

        <Section title="시뮬레이션" subtitle="Solver">
          <div className="preset-row">
            {RAY_PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                className={`preset ${project.simulation.rayCount === p.value ? 'active' : ''}`}
                onClick={() => update((d) => void (d.simulation.rayCount = p.value))}
                title={`${p.value.toLocaleString()} rays — ${p.note}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="mini-note">
            실측 지원 범위: Interactive 1k → Precision 1M (약 8k–15k rays/s, 진행률·취소 가능).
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
          <Field label="Random seed" hint="동일한 Seed와 입력에서 항상 같은 결과를 재현합니다.">
            <NumberInput
              value={project.simulation.randomSeed}
              min={0}
              max={2147483647}
              digits={0}
              onChange={(v) => update((p) => void (p.simulation.randomSeed = Math.round(v)))}
            />
          </Field>
          <Field label="Max bounces" hint="광선이 상호작용할 수 있는 최대 횟수입니다.">
            <NumberInput
              value={project.simulation.maxBounces}
              min={1}
              max={2048}
              digits={0}
              onChange={(v) => update((p) => void (p.simulation.maxBounces = Math.round(v)))}
            />
          </Field>
          <Toggle
            label="Bulk absorption (Beer–Lambert)"
            checked={project.simulation.bulkAbsorption}
            onChange={(v) => update((p) => void (p.simulation.bulkAbsorption = v))}
          />
        </Section>
      </div>
    </div>
  );
}
