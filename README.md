# LUMINÉA — 3D Optical Simulation Workbench

**Where Light Finds Its Path.** · Beyond Dimensions · HD2Lab

LUMINÉA는 GitHub Pages에서 독립 실행되는 3D 기하광학 시뮬레이션 워크벤치입니다. Edge-lit BLU의
협소한 LED 차폐영역(Shading Area)에서 발생하는 입광과 광혼합을 정량적으로 해석하기 위해
**GEISLI Engine v1.0**을 사용합니다.

| Item | Value |
| --- | --- |
| Project ID | PKPilot0022 |
| Engine | GEISLI Engine v1.0 |
| Release (this branch) | R1.0.0-rc.1 — **P0 · P1 · P2 구현 완료** |
| Branch | `feat/r1-optical-workbench` |
| Stack | React 18 · TypeScript · Vite 5 · Three.js r169 · Web Worker · Vitest |
| Deployment | Static-only (GitHub Pages subpath 대응, `base: './'`) |

---

## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 64 physics/geometry/schema tests
npm run build     # tsc --noEmit + vite build  →  dist/
npm run preview   # 정적 빌드 미리보기
npm run bench     # 헤드리스 10,000-ray 벤치마크 (vite-node)
```

`npm run build` 산출물은 서버 없이 동작합니다. 외부 CDN·외부 API·COOP/COEP 헤더에 의존하지 않으며,
모든 라이브러리가 번들에 포함됩니다.

---

## 구현 범위 (P0 – P2)

### P0 — Foundation
- Vite + React + TypeScript + Three.js + Vitest 구성, `npm run build` / `npm test` 동작.
- Versioned Project JSON Schema (`schemaVersion` 1.0.0) — **§16 Default Demo Project** 값 그대로 반영
  (LGP 30×30×1.5 mm, n = 1.49, LED 5개, Pitch 5 mm, 발광 2×1 mm, Gap 0.2 mm, Shading 2 mm,
  Reflector Gap 0.05 mm, Reflectance 98 %, 10,000 rays, Lambertian).
- HD2Lab LUMINÉA 브랜딩: About 모달(`GEISLI Engine v1.0` · `Where Light Finds Its Path.` ·
  `Beyond Dimensions`), Soft Iris 라이트 / Navy & Lavender 다크 토큰, 순수 투명 파비콘 SVG/PNG,
  `og-image.png` 1200×630.

### P1 — WO-01 · WO-02
- **Geometry Kernel**: 직육면체 LGP(6개 고유 Surface ID) · LED Array(Point / Rectangular Area,
  Pitch · Offset · Tilt · Power) · Reflector(Length/Width/AirGap/Extension/Reflectance/Specular+Diffuse)
  · Shading Area(Reference / Physical).
- **Physics Core**: Non-sequential 3D ray tracing, Analytical plane intersection, Snell, 비편광 Fresnel,
  TIR(PMMA 42.16°), Specular/Lambertian reflection, Beer–Lambert, 결정론적 에너지 회계.
- **수치 안정성**: Self-intersection ε, 경계 고착(boundary sticking) 방지, Max Bounce,
  Min Power Threshold, 잔여 광속 집계, NaN/음수 파워 차단.
- **Ray Classification 9종** + 경로 태그(Direct / Reflector-assisted / Internal / TIR).

### P2 — WO-03 + 실행 가능한 3D Viewer
- **Single Ray Mode**: LED·θ·φ 선택 → 광선 경로, 구간 선택 시 Start/End · Surface ID ·
  입사/굴절/반사각 · Fresnel R/T · 입사/반사/투과/흡수 파워 · 상호작용 표시.
- **Fan Ray Mode**: Horizontal / Vertical / Combined 3D Fan, 각도별 색상.
- **LED Distribution Mode**: Lambertian · Generalized Lambertian(반치각·Cut-off 분리) · Uniform ·
  Custom CSV(`theta_deg,phi_deg,relative_intensity`) 임포트, 입체각 가중치·검증, 총 입력 광속 정규화.
- **3D Engineering Workbench Viewer**: Perspective/Orthographic, Top/Side/Front, Orbit·Pan·Zoom,
  LGP 투명도, Reflector·Ray 가시성, 6가지 광선 색상 모드, 광선 클릭 픽킹, 카메라 이동이 해석 결과에
  영향을 주지 않는 구조.

---

## Architecture

```
src/
├── engine/            # GEISLI Engine v1.0 — React/Three.js 비의존 순수 TS
│   ├── types.ts       # Ray / Segment / Energy / TraceBuffer 계약
│   ├── vec3.ts        # 벡터·각도 유틸 (deg ↔ rad)
│   ├── constants.ts   # Surface ID, 재질, 수치 한계
│   ├── optics.ts      # Snell · Fresnel · TIR · Beer–Lambert · Lambertian
│   ├── geometry.ts    # Scene 빌더 + Analytical intersection
│   ├── project.ts     # Versioned Project JSON + 검증 + 기본 데모
│   ├── distribution.ts# 배광 모델 · 정규화 · CSV
│   ├── emission.ts    # 결정론적 방출 계획 · 팬 · PRNG
│   └── tracer.ts      # Non-sequential branching tracer + 에너지 회계
├── worker/            # trace.worker.ts — 대규모 연산/진행률/취소
├── viewport/          # Workbench(Three.js) + React 래퍼
├── render/colors.ts   # 광선 색상 모드 · 범례
├── components/        # Header · LeftPanel · RightPanel · BottomPanel · About
├── state/             # 뷰/모드 상태 · Worker 클라이언트
└── styles/            # HD2Lab 토큰 · 워크벤치 레이아웃
```

**의존성 규칙**: `src/engine/*`는 React · Three.js · DOM API를 import하지 않습니다(Vitest/Node에서 그대로
실행). 시각화 Geometry와 물리 Geometry는 동일한 `buildScene(project)` 결과를 공유합니다.

---

## Physics verification (요약)

`npm test` — 64 tests / 5 files. 상세 수치는 [docs/PHYSICS-VERIFICATION.md](docs/PHYSICS-VERIFICATION.md).

| Test | Result |
| --- | --- |
| PHY-01 Ray–Plane | 해석해 대비 오차 < 1e-12 |
| PHY-02 Ray–Box | 입광면 t = 0.2 mm, 최근접면 선택 확인 |
| PHY-03 Normal incidence | R = ((1−1.49)/(1+1.49))² = 0.038725 |
| PHY-04 Snell | 45° → 28.13° (asin(sin45/1.49)) 일치 |
| PHY-05 Fresnel split | R + T = 1 (0–89° 전 구간, 1e-14) |
| PHY-06 Critical angle | 42.15518° |
| PHY-07 TIR | 45° 내부 입사 → R = 1, T = 0 |
| PHY-08 Specular | 반사각 = 입사각 |
| PHY-09 Lambertian | E[cosθ] = 0.6667 ± (N=200k) |
| PHY-10 Beer–Lambert | exp(−αL) 일치 |
| PHY-11 Multi-bounce | |dz| 보존, 2t/|dz| 경로 일치 |
| PHY-13 Energy | 결정론 1e-12, 10k rays 1.2e-12 (요구 0.1 %) |
| PHY-14 Distribution | ∫I dΩ 정규화 = 1, 배광 무관 총 광속 5.000 W |
| PHY-15 Reproducibility | 동일 Seed → 바이트 단위 동일 버퍼 |

**성능**: 10,000 rays / 504,299 segments / 약 0.5 s (Node, 1 core) — 18,000–21,000 rays/s.

**정적 배포 검증**: `dist/`를 `/PKPilot0022/` 하위 경로에 두고 Chromium으로 로드 —
캔버스·Worker·파비콘·KPI 정상, **외부 호스트 요청 0건**, 페이지 오류 0건
(`scripts/subpath-check.py`, 결과 `screenshots/09-subpath-check.png`).

---

## Deployment

`vite.config.ts`의 `base: './'`로 GitHub Pages 하위 경로(`/<repo>/`)에서 그대로 동작합니다.
워크플로는 `docs/ci.yml.example`에 보관합니다. (조직 권한상 `.github/workflows/`는 저장소 생성 직후
푸시하지 않고, Pages 활성화 후 사용자가 등록합니다.)

---

## License / Credit

© 2026 HD2Lab. LUMINÉA / GEISLI Engine v1.0. Synthetic demo geometry는 개발 검증용이며 실제 제품
사양이 아닙니다.
