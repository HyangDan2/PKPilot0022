# Known Limitations — LUMINÉA R1.0.0-rc.1 (P0–P2)

## 물리·해석 범위

1. **R1은 이상적인 평면 LGP를 해석합니다.** 광추출 패턴(Dot Pattern), Diffuser, Prism Sheet, LED
   패키지 Lens/Housing이 없으므로, 입광면으로 결합된 광은 전반사로 갇혀 상·하면 누설이 거의 0이고
   대부분이 단면으로 빠져나갑니다. 이 결과를 실제 BLU 출광면 휘도 균일도로 해석해서는 안 됩니다.
2. **편광 해석 없음** — Fresnel은 비편광 평균(R = (R_s + R_p)/2)입니다.
3. **파장 의존성 없음** — 단일 굴절률·단일 흡수 계수(550 nm 기준)를 사용합니다. 분광 해석과
   분산(n(λ))은 R1 제외 범위입니다.
4. **회절·간섭·Wave Optics 없음.**
5. **표면 거칠기·산란(BSDF) 없음** — 반사판은 이상 정반사 + 이상 Lambertian의 혼합으로만 모델링합니다.
6. **LGP 단면(X = L)** 은 연마면으로 처리되어 Fresnel 투과/반사합니다. 단면 반사판이나 흡수 마감은
   모델링되어 있지 않습니다.
7. **Physical Shading**은 상면(입광 영역) 흡수 마스크로 구현되어 있습니다. 측면 차폐·프레임 형상은
   포함하지 않습니다.
8. **광선 분기**는 Fresnel R/T를 결정론적으로 모두 추적합니다(확률적 선택 아님). 임계 파워 미만
   branch는 잔여 광속으로 집계됩니다.

## 기능 범위 (Phase)

| 항목 | 상태 |
| --- | --- |
| P0 Foundation | 완료 |
| P1 WO-01~02 | 완료 |
| P2 WO-03 + 3D Viewer | 완료 |
| WO-04 Detector | **P3 예정** (스키마 슬롯만 존재) |
| WO-05 Optical Analysis Workbench(KPI·Heatmap·Mixing Distance) | P3 예정 |
| WO-06 Parameter Sweep | P4 예정 |
| WO-07 UI/UX 전체(섹션 뷰·클리핑·스크린샷 고급) | P5 예정 |
| WO-08 Performance(1M ray 튜닝·메모리 프로파일) | P5 예정 |
| WO-09 Persistence(IndexedDB·프로젝트 라이브러리) | P5 예정 |
| WO-10 최종 Verification | P6 예정 |

## 성능

- 10,000 rays ≈ 0.5 s (Node 1 core) / 브라우저 Worker 유사. 100,000 rays ≈ 5 s, 1,000,000 rays는
  수십 초가 걸릴 수 있으며 프리셋은 목표치입니다(벤치마크로 확정 예정).
- 1,000,000-ray 모드에서는 **렌더 버퍼를 1/100로 샘플링**합니다(연산·에너지 회계는 전체 수행).
- 렌더링 광선 수(`표시`)는 기본 60이며, 최대 10,000까지 올릴 수 있습니다. 브라우저 GPU에 따라
  프레임률이 저하될 수 있습니다.

## UI

- PC(≥ 1280 px) 기준으로 설계되었습니다. 1080 px 이하에서는 패널 폭이 줄어들지만, 모바일 전용
  레이아웃은 R1 범위가 아닙니다.
- 광선 픽킹은 **화면에 표시 중인 광선**만 대상입니다(연산 광선 전체가 아님).
- Ray Inspector의 Segment 목록은 선택한 광선의 모든 branch를 시간순으로 나열합니다. branch는
  `Segment` 표의 순서로 구분되며, 화면에서는 선택 경로 전체가 하이라이트됩니다.

## 검증 환경

- 스크린샷·E2E는 Chromium(SwiftShader)에서 수행했습니다. 실제 GPU, Safari, Firefox, iOS 실기기
  검증은 아직 수행하지 않았습니다.
- 자동 E2E(Playwright) 스크립트는 스크린샷 캡처용이며 CI에 연결되어 있지 않습니다.
