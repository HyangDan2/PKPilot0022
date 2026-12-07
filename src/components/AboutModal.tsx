import { useEffect } from 'react';

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

const PHYSICS = [
  'Non-sequential 3D ray tracing with analytical plane intersection',
  'Snell의 법칙 · 비편광 Fresnel 반사/투과 · 임계각 (PMMA n=1.49 → 42.16°)',
  'Total Internal Reflection · Specular / Lambertian reflection',
  'Beer–Lambert 체적 흡수 · 에너지 보존 회계 (종료·잔여 광속 포함)',
  'Non-invasive Virtual Detector 4종 · Optical Analysis Workbench · 1D/2D Parameter Sweep',
  'R2 — CAD B-Rep 단일 기하 · Hybrid Mesh/BVH · Fast Monte Carlo (Russian Roulette) · Interactive Detector',
];

export function AboutModal({ open, onClose }: AboutModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="LUMINÉA 정보" onClick={onClose}>
      <div className="about-modal" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="닫기">
          ✕
        </button>
        <div className="about-head">
          <span className="mark large" aria-hidden>
            <span />
            <span />
          </span>
          <div>
            <div className="about-title">LUMINÉA</div>
            <div className="about-sub">3D Optical Simulation Workbench</div>
          </div>
        </div>

        <div className="about-badges">
          <span className="badge-engine">GEISLI Engine v2.0</span>
          <span className="badge-plain">R2.0.0-poc.2 · WO-R2-POC-CORRECTION</span>
          <span className="badge-plain">Static · Zero Backend</span>
        </div>

        <p className="about-copy">
          LUMINÉA는 Edge-lit BLU의 협소한 LED 차폐영역(Shading Area)에서 발생하는 입광과 광혼합을
          정량적으로 해석하기 위한 3D 기하광학 시뮬레이션 워크벤치입니다. 광선 시각화에 그치지 않고,
          설계 변수와 광학 성능 사이의 상관관계를 물리 기반으로 계산합니다.
        </p>

        <div className="about-grid">
          <div>
            <h4>물리 모델</h4>
            <ul>
              {PHYSICS.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4>좌표계</h4>
            <ul>
              <li>X — 입광 방향 (입광면 X = 0, LED는 X &lt; 0)</li>
              <li>Y — LED Array / Pitch 방향</li>
              <li>Z — LGP 두께 방향</li>
              <li>길이 mm · 엔진 내부 각도 rad · UI deg</li>
              <li>dx = cosφ·cosθ, dy = cosφ·sinθ, dz = sinφ</li>
            </ul>
          </div>
        </div>

        <div className="about-note">
          <strong>Third-party License</strong> — OpenCascade WASM: replicad-opencascadejs 1.2.1
          (LGPL-2.1-only, 별도 정적 자산으로 배포·교체 가능) · three 0.169.0 (MIT) · React 18.3.1 (MIT).
          대응 소스 제공 및 재배포 조건은 <code>docs/THIRD-PARTY-LICENSES.md</code>에 정리되어 있으며, 대응 소스
          호스팅은 아직 확인되지 않았습니다(UNVERIFIED).
        </div>

        <div className="about-note">
          R1은 이상적인 평면 LGP를 해석합니다. 광추출 패턴(Dot Pattern)과 Diffuser/Prism Sheet는 R1
          범위에서 제외되므로, 평면 LGP에서는 결합된 광이 전반사로 갇혀 Top/Bottom 누설이 거의
          발생하지 않는 것이 정상입니다. 본 해석을 실제 BLU 출광면 휘도 균일도로 과대 해석해서는 안
          됩니다.
        </div>

        <div className="about-foot">
          <div>
            <strong>Where Light Finds Its Path.</strong>
            <span>Beyond Dimensions</span>
          </div>
          <span className="about-org">HD2Lab · © 2026</span>
        </div>
      </div>
    </div>
  );
}
