import { activeLed } from '../engine/project';
import type { ProjectFile } from '../engine/project';
import type { FanRayConfig, RayMode, SingleRayConfig } from '../state/types';
import { Field, NumberInput, Segmented, SelectField } from './controls';

interface TraceSetupPanelProps {
  project: ProjectFile;
  mode: RayMode;
  setMode: (mode: RayMode) => void;
  single: SingleRayConfig;
  setSingle: (patch: Partial<SingleRayConfig>) => void;
  fan: FanRayConfig;
  setFan: (patch: Partial<FanRayConfig>) => void;
  update: (fn: (draft: ProjectFile) => void) => void;
}

/**
 * WO-R1-RC2 WP-03 §3.2 — only the controls of the active Ray Mode are shown.
 * Single and Distribution settings are never visible at the same time.
 */
export function TraceSetupPanel({
  project,
  mode,
  setMode,
  single,
  setSingle,
  fan,
  setFan,
  update,
}: TraceSetupPanelProps) {
  const led = activeLed(project);
  const ledOptions = Array.from({ length: led.count }, (_, i) => ({
    value: String(i),
    label: `LED ${i + 1}`,
  }));

  return (
    <div className="trace-setup" data-testid="trace-setup">
      <div className="tree-head">
        <span>Ray Setup</span>
        <span className="tree-note">deg</span>
      </div>

      <div className="setup-mode">
        <Segmented
          value={mode}
          ariaLabel="Ray mode"
          options={[
            { value: 'single' as const, label: 'Single', testId: 'mode-single' },
            { value: 'fan' as const, label: 'Fan', testId: 'mode-fan' },
            { value: 'distribution' as const, label: 'Distribution', testId: 'mode-distribution' },
          ]}
          onChange={setMode}
        />
      </div>

      <div className="setup-body">
        {mode === 'single' && (
          <>
            <SelectField
              label="Source"
              value={String(single.ledIndex)}
              options={ledOptions}
              onChange={(v) => setSingle({ ledIndex: Number(v) })}
              testId="single-led"
            />
            <div className="field-grid">
              <Field label="θ (horizontal)" unit="deg" hint="LED 발광면 법선(+X) 기준 수평 발사각입니다.">
                <NumberInput
                  value={single.thetaDeg}
                  min={-89}
                  max={89}
                  digits={1}
                  onChange={(v) => setSingle({ thetaDeg: v })}
                  testId="single-theta"
                />
              </Field>
              <Field label="φ (vertical)" unit="deg" hint="두께 방향 발사각입니다.">
                <NumberInput
                  value={single.phiDeg}
                  min={-89}
                  max={89}
                  digits={1}
                  onChange={(v) => setSingle({ phiDeg: v })}
                  testId="single-phi"
                />
              </Field>
            </div>
            <div className="mini-note">
              선택한 광선은 Viewport에서 Segment 단위로 선택할 수 있습니다. Ray Inspector는 광선을
              선택했을 때만 열립니다.
            </div>
          </>
        )}

        {mode === 'fan' && (
          <>
            <SelectField
              label="Source"
              value={String(fan.ledIndex)}
              options={ledOptions}
              onChange={(v) => setFan({ ledIndex: Number(v) })}
              testId="fan-led"
            />
            <Segmented
              value={fan.axis === 'combined' ? 'horizontal' : fan.axis}
              ariaLabel="Fan axis"
              options={[
                { value: 'horizontal' as const, label: 'H axis' },
                { value: 'vertical' as const, label: 'V axis' },
              ]}
              onChange={(v) => setFan({ axis: v })}
            />
            <div className="field-grid">
              <Field label="Start" unit="deg">
                <NumberInput
                  value={fan.axis === 'vertical' ? fan.phiStartDeg : fan.startDeg}
                  min={-89}
                  max={89}
                  digits={1}
                  onChange={(v) =>
                    setFan(fan.axis === 'vertical' ? { phiStartDeg: v } : { startDeg: v })
                  }
                  testId="fan-start"
                />
              </Field>
              <Field label="End" unit="deg">
                <NumberInput
                  value={fan.axis === 'vertical' ? fan.phiEndDeg : fan.endDeg}
                  min={-89}
                  max={89}
                  digits={1}
                  onChange={(v) => setFan(fan.axis === 'vertical' ? { phiEndDeg: v } : { endDeg: v })}
                  testId="fan-end"
                />
              </Field>
            </div>
            <Field label="Step" unit="deg" hint="Fan 광선 간격입니다.">
              <NumberInput
                value={fan.axis === 'vertical' ? fan.phiStepDeg : fan.stepDeg}
                min={0.1}
                max={45}
                digits={1}
                onChange={(v) => setFan(fan.axis === 'vertical' ? { phiStepDeg: v } : { stepDeg: v })}
                testId="fan-step"
              />
            </Field>
          </>
        )}

        {mode === 'distribution' && (
          <>
            <Field label="Ray count" hint="Distribution 시뮬레이션의 연산 광선 수입니다.">
              <NumberInput
                value={project.simulation.rayCount}
                min={1}
                max={1000000}
                digits={0}
                onChange={(v) => update((p) => void (p.simulation.rayCount = Math.round(v)))}
                testId="distribution-rays"
              />
            </Field>
            <Field label="Seed" hint="동일 Seed는 동일 결과를 재현합니다.">
              <NumberInput
                value={project.simulation.randomSeed}
                min={0}
                max={2147483647}
                digits={0}
                onChange={(v) => update((p) => void (p.simulation.randomSeed = Math.round(v)))}
                testId="distribution-seed"
              />
            </Field>
            <div className="mini-note">
              배광 모델은 Design → LED Array → Emission에서 설정합니다. 총 입력 광속{' '}
              {(led.powerPerLed * led.count).toFixed(2)} W.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
