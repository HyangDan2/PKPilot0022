# Release Notes — LUMINÉA R1.0.0-rc.1

**Release date**: 2026-12-02
**Branch**: `feat/r1-optical-workbench`
**Scope**: P0 (Foundation) · P1 (WO-01–02) · P2 (WO-03 + 3D Viewer)
**Engine**: GEISLI Engine v1.0

---

## Highlights

- 브라우저에서 실제 광선 전파를 즉시 확인할 수 있는 **3D Engineering Workbench**.
- **GEISLI Engine v1.0** — React/Three.js 비의존 순수 TypeScript 광학 엔진.
- **10,000 rays / 504,299 segments**를 약 0.5초에 해석(Worker), 에너지 수지 오차 1e-14 수준.
- Single · Fan · Distribution 세 가지 해석 모드와 Ray Inspector.

---

## P0 — Foundation

### Added
- Vite 5 + React 18 + TypeScript 5.6 + Three.js r169 + Vitest 2.1 프로젝트 구성.
- `npm run build`(tsc --noEmit + vite build), `npm test`(66 tests), `npm run bench` 스크립트.
- **Versioned Project JSON Schema 1.0.0** + `validateProject()`/`parseProject()`.
- §16 Default Demo Project 값 반영: LGP 30×30×1.5 mm, n = 1.49, LED 5 @ 5 mm, 발광 2×1 mm,
  Gap 0.2 mm, Shading 2 mm, Reflector Gap 0.05 mm / R 98 %, 10,000 rays, Lambertian.
- HD2Lab LUMINÉA 브랜딩: About 모달(`GEISLI Engine v1.0`, `Where Light Finds Its Path.`,
  `Beyond Dimensions`), Soft Iris 라이트 / Navy & Lavender 다크 토큰, 순수 투명 파비콘
  (SVG + 16/32/48/64 PNG, apple-touch-icon), `og-image.png` 1200×630.
- 정적 배포: `base: './'`, 외부 CDN/API/COOP·COEP 의존 없음.

## P1 — Geometry Kernel & Physics Core

### Added
- LGP 직육면체 + 6개 고유 Surface ID, Reflector, Physical Shading Absorber.
- LED Array: Point / Rectangular area source, Pitch · Offset X/Y/Z · Tilt H/V · Power.
- Reflector: Length · Width · Air Gap · LED 방향 Extension · Reflectance · Specular/Diffuse 비율.
- Shading Area: Reference(광선 무영향) / Physical(이상 흡수 경계).
- Non-sequential 3D Ray Tracing + Analytical plane intersection solver.
- Snell, 비편광 Fresnel, TIR, Specular/Lambertian 반사, Beer–Lambert, 에너지 보존 회계.
- Branch 단위 결정론적 시드, Max bounce, Min power threshold, 잔여 광속 집계.
- Ray Classification 9종 + 경로 태그(Direct / Reflector-assisted / Internal / TIR).

### Fixed (개발 중 발견)
- **TIR 경계 고착**: 상호작용 후 오프셋을 입사 방향으로 적용해 같은 면을 무한 재충돌하던 문제를
  branch별 진행 방향 오프셋으로 수정(길이 0 세그먼트 128개 → 정상 전파).
- **에너지 누수**: branch가 여러 개일 때 대표 branch만 회계되어 7–13 %가 유실되던 문제를
  branch 단위 에너지 집계로 수정(오차 1e-14).
- **렌더 버퍼 카운터**: segment를 기록해도 count가 증가하지 않아 뷰포트가 비어 보이던 문제 수정.

## P2 — Interactive Angular Ray Tracing & Viewer

### Added
- **Single Ray Mode**: LED · θ · φ 지정, 구간 클릭 시 Start/End · Surface ID · 매질 · 입사/굴절/반사각 ·
  Fresnel R/T · 입사/반사/투과/흡수 파워 · 상호작용 표시.
- **Fan Ray Mode**: Horizontal / Vertical / Combined 3D Fan, 각도별 색상 구분.
- **LED Distribution Mode**: Lambertian · Generalized Lambertian(반치각 vs Cut-off 분리) · Uniform ·
  Custom CSV. 입체각 가중치·중복·누락·범위 검증, 총 입력 광속 정규화.
- **3D Viewer**: Perspective/Ortho, Top/Side/Front, Orbit·Pan·Zoom, LGP 투명도, Reflector/Ray 가시성,
  Grid/Axes, 6가지 광선 색상 모드, 화면공간 광선 픽킹, 선택 경로 하이라이트.
- **Web Worker**: 진행률, 취소, 청크 실행(취소 지연 < 1 chunk), 1M ray를 위한 렌더 버퍼 분리.
- **UI**: 좌측 설계 파라미터(접기), 우측 KPI · 에너지 수지 바 · 광선 분류 · Ray Inspector,
  하단 모드 패널(높이 조절), 상단 메뉴(프로젝트/보기/실행/내보내기), 테마 토글, About.
- **내보내기**: 프로젝트 JSON, 3D Viewport PNG, KPI·분류 CSV.

### Fixed (P2 마무리)
- **Ray count 이중 상태**: 좌측 Solver 프리셋과 하단 배광 패널의 Ray count가 서로 다른 값을 갖고
  실행은 하단 값만 사용하던 문제를 프로젝트(`simulation.rayCount`) 단일 정본으로 통합. Standard
  (100,000) 프리셋이 실제로 100,000 rays를 연산합니다.

---

## Known Limitations

[docs/KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) 참조. 요약:

- 광추출 패턴·Diffuser·Prism Sheet 없음(R1 제외) → 평면 LGP의 Top/Bottom 누설 ≈ 0.
- Detector · Analysis Workbench · Parameter Sweep · Persistence는 P3–P5 범위.
- 1,000,000-ray Precision 프리셋은 렌더 버퍼를 1/100로 샘플링합니다(연산은 전체 수행).

## Upgrade Notes

- 최초 릴리스이므로 마이그레이션 없음. 스키마 `1.0.0`만 지원합니다.

## Verification

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` | 통과 |
| `npm test` | 66 / 66 통과 |
| `npm run build` | 성공 (gzip ~200 kB JS + 27 kB worker) |
| 10,000-ray 에너지 수지 | 상대 오차 −1.155e-14 |
| 데스크톱 1440×900 스크린샷 | Light / Dark / Single / Segment / Fan / Classification / About / Ray pick 8종 |
| GitHub Pages 하위 경로 | `/PKPilot0022/` 로드 성공, 외부 호스트 요청 0건, 오류 0건 |
