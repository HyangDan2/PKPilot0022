# Known Limitations — LUMINÉA R1.0.0-rc.1

## 물리·해석 범위

1. **R1은 이상적인 평면 LGP를 해석합니다.** 광추출 패턴(Dot Pattern), Diffuser, Prism Sheet, LED
   패키지 Lens/Housing이 없으므로, 입광면으로 결합된 광은 전반사로 갇혀 상·하면 누설이 거의 0이고
   대부분이 단면으로 빠져나갑니다. 이 결과를 실제 BLU 출광면 휘도 균일도로 해석해서는 안 됩니다.
2. **편광 해석 없음** — Fresnel은 비편광 평균(R = (R_s + R_p)/2)입니다.
3. **파장 의존성 없음** — 단일 굴절률·단일 흡수 계수(550 nm 기준)를 사용합니다.
4. **회절·간섭·Wave Optics 없음.**
5. **표면 거칠기·산란(BSDF) 없음** — 반사판은 이상 정반사 + 이상 Lambertian의 혼합입니다.
6. **LGP 단면(X = L)** 은 연마면으로 처리되어 Fresnel 투과/반사합니다.
7. **Physical Shading**은 상면(입광 영역) 흡수 마스크입니다. 측면 차폐·프레임 형상은 없습니다.
8. **광선 분기**는 Fresnel R/T를 결정론적으로 모두 추적합니다. 임계 파워 미만 branch는 잔여 광속으로
   집계됩니다.

## Detector · Analysis

9. **Detector는 비침투 관측면입니다.** 실제 흡수/반사 구조가 아니며, 통과 광량은 최종 에너지 수지에
   합산되지 않습니다(의도된 동작).
10. **Primary Detector 위치**는 WO-04 §8.3에 따라 `X = Shading Length`입니다. 이 지점은 광혼합이
    진행 중인 위치이므로 Detector 자체의 Min/Max Uniformity는 낮게 나옵니다. Headline Uniformity는
    **ROI 끝단 X 단면의 Y 프로파일**로 별도 평가합니다.
11. **Uniformity는 평가면에 의존합니다.** 본 릴리스는 ROI 끝단의 Y 방향 Min/Max를 사용합니다.
    Z(두께) 방향 분포나 면 전체 2D 균일도가 필요한 경우 Detector Grid 통계(`detectorUniformity`)를
    참고해야 하며, 두 값은 서로 다릅니다.
12. **Mixing Distance는 Ray Count에 민감합니다.** 10k에서 23.9 mm, 50k에서 약 21 mm로 수렴합니다.
    UI는 station별 통계적 Noise(1/√rays)를 표시하지만, 1,000 ray 이하에서는 판정이 불안정합니다.
13. **Ray Classification Filter**는 광선 종료 시점의 최종 분류를 기준으로 합니다. 경로 중간의
    상호작용 단위 필터가 아닙니다.
14. **Detector Plane은 무한 평면이 아니라 지정 사각형**입니다. 면적 밖을 지나는 광선은 집계되지
    않습니다.

## Parameter Sweep

15. **각 Case의 Ray Count는 동일**하며, Case 수 × Ray Count가 총 연산량입니다. 2D Sweep은 최대
    400 Case로 제한됩니다.
16. **θ/φ Sweep은 단일 광선 빔 방향 Sweep**으로, 해당 각도로 고정하고 수직 방향을 팬으로 펼칩니다.
    LED 배광 반치각 Sweep(halfH/halfV)과는 다른 해석입니다.
17. **Best Case는 사용자가 선택한 목적함수·제약조건에 대한 상대 순위**입니다. 절대적 최적 설계를
    보장하지 않으며, 광효율/균일도 Trade-off를 함께 봐야 합니다.
18. **Sweep 결과는 KPI와 60-bin Y 프로파일만 저장**합니다. 전체 광선 경로는 보관하지 않습니다.

## 성능·자원

19. **Precision 1,000,000 rays는 CPU에서 약 65초**가 걸립니다(진행률·취소 지원). 2M 이상은 검증하지
    않았습니다.
20. **렌더 버퍼는 연산 광선과 분리**되어 최대 10,000 ray 분량만 그립니다. 화면의 광선 수와 KPI 연산
    광선 수는 다릅니다.
21. **브라우저 메모리**: 1M 실행 시 Heap 약 332 MB. 저사양 모바일 브라우저에서는 Standard 이상을
    권장하지 않습니다.
22. **LocalStorage 용량**은 브라우저별 5–10 MB입니다. Snapshot은 최대 12개로 제한되며, 큰 프로젝트는
    JSON 파일 Export를 권장합니다. IndexedDB는 R1에서 사용하지 않습니다.

## UI / 검증 환경

23. **PC(≥ 1280 px) 기준**으로 설계되었습니다. 모바일 전용 레이아웃은 R1 범위가 아닙니다.
24. **광선 픽킹은 화면에 표시 중인 광선**만 대상입니다.
25. **3D Section/Clipping은 X 평면 전역 클리핑**입니다. 임의 평면·다중 단면은 지원하지 않습니다.
26. **스크린샷·E2E는 Chromium(SwiftShader)** 에서 수행했습니다. 실제 GPU, Safari, Firefox, iOS
    실기기 검증은 RC 이후 과제입니다.
27. **E2E는 로컬 정적 서버의 `/PKPilot0022/` subpath**로 GitHub Pages 환경을 재현합니다. 실제
    `github.io` 도메인 배포는 PO 승인 후 수행합니다.
