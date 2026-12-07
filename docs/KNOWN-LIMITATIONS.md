# Known Limitations — LUMINÉA R2.0.0-poc.2 (WO-R2-POC-CORRECTION)

## R2.0.0-poc.2 추가

1. **Fast Monte Carlo는 통계적 추정입니다.** 500 rays에서 KPI 변동이 남고, 결정론 대비 차이는
   잔여 분기 바닥(0.1 %)에서 Escape 2.9 %, 0.02 %에서 1.1 %였습니다. Qualification은 10k 이상 권장.
2. **Russian Roulette**는 100k 실행에서도 드물게만 발동합니다(생존 367 / 종료 5). 광량이 극히 낮은
   꼬리 경로에서는 분산이 커질 수 있으며, 결정론 에너지 보존 허용오차를 강제하지 않습니다.
3. **Guard는 Part당 1개의 광학 내측면**만 장면에 등록합니다. Guard를 STEP으로 교체해 Imported Body가
   되면 6면 전체가 참여하므로 광학 결과가 소폭(≈2.6 % Escape) 이동합니다.
4. **결정론 솔버의 branch floor(0.1 %)** 는 분기 폭발을 막기 위한 절단 정책이며, 절단 광량은
   Residual로 기록됩니다(에너지 수지는 유지).
5. **LGPL 대응 소스 제공·배포 적합성은 UNVERIFIED**입니다(`docs/THIRD-PARTY-LICENSES.md`). 법률 검토 미수행.
6. **Tessellation Quality**는 렌더/광학 메시에 동일 Revision·Quality를 사용하지만, Fine(0.01 mm)은
   삼각형 수·메모리가 크게 증가합니다(평면 형상은 차이가 작음).
7. **UI FPS**는 소프트웨어 GL(SwiftShader) 60.6 FPS 측정치이며, 실제 GPU·대형 버퍼에서는 별도 확인 필요.

---

# Known Limitations — LUMINÉA R1.0.0-rc.2 + R2 CAD PoC (CP1~CP6)

## 물리·해석 범위

1. **R1은 이상적인 평면 LGP를 해석합니다.** 광추출 패턴(Dot Pattern), Diffuser, Prism Sheet, LED
   패키지 Lens/Housing이 없으므로, 입광면으로 결합된 광은 전반사로 갇혀 상·하면 누설이 거의 0이고
   대부분이 단면으로 빠져나갑니다. 이 결과를 실제 BLU 출광면 휘도 균일도로 해석해서는 안 됩니다.
2. **편광 해석 없음** — Fresnel은 비편광 평균(R = (R_s + R_p)/2)입니다.
3. **파장 의존성 없음** — 단일 굴절률·단일 흡수 계수(550 nm 기준)를 사용합니다.
4. **회절·간섭·Wave Optics 없음.**
5. **표면 거칠기·산란(BSDF) 없음** — 반사판은 이상 정반사 + 이상 Lambertian의 혼합입니다.
6. **LGP 단면(X = L)** 은 연마면으로 처리되어 Fresnel 투과/반사합니다.
7. **Shading 경계**는 상면(입광 영역)의 `absorbing`/`reflecting` 마스크입니다. 측면 차폐·프레임 형상은
   없으며, RC1의 `physical` 모드는 `absorbing`으로 마이그레이션됩니다.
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
12. **Mixing Distance는 Ray Count에 민감합니다.** 10k에서는 half-run 대비 5.7 pp 차이로 Confidence가
    `insufficient`가 되어 PASS가 확정되지 않고, 100k에서 18.28 mm로 수렴합니다(ROI-end Uniformity
    71 % → 90 %). Confidence는 유효표본수 · zero-hit 비율 · 상대 Noise · half-run 수렴성으로 판정합니다.
    **잔차 한계**: 아주 낮은 확률의 꼬리 bin(예: LGP 외곽 ±15 mm 가장자리)은 표본 수에 따라 늦게
    밝아지므로, 표시된 Confidence가 `high`여도 KPI가 소수 % 움직일 수 있습니다. Qualification에는
    Standard(100k) 이상을 권장합니다.
13. **RC2 Uniformity는 Zero-power Bin을 포함합니다.** 따라서 광원이 덮지 않는 가장자리가 있는 설계는
    Uniformity가 0 %로 보고될 수 있습니다(의도된 동작). 광원 범위를 넓히거나 ROI를 조정해 평가하세요.
14. **Sampling Confidence는 평가 ROI 단위**입니다. Detector Grid 전체(2D)의 통계적 충분성은
    `uniformityStats()`의 Confidence로 별도 확인해야 합니다.
15. **Ray Classification Filter**는 광선 종료 시점의 최종 분류를 기준으로 합니다. 경로 중간의
    상호작용 단위 필터가 아닙니다. 필터 변경은 누적 시점에 적용되므로 결과가 `STALE`이 되고 재해석이
    필요합니다(Crossing Direction만 저장된 forward/backward에서 재계산).
16. **Detector Plane은 무한 평면이 아니라 지정 사각형**입니다. 면적 밖을 지나는 광선은 집계되지
    않습니다.

## Parameter Sweep

17. **각 Case의 Ray Count는 동일**하며, Case 수 × Ray Count가 총 연산량입니다. 2D Sweep은 최대
    400 Case로 제한됩니다.
18. **θ/φ Sweep은 단일 광선 빔 방향 Sweep**으로, 해당 각도로 고정하고 수직 방향을 팬으로 펼칩니다.
    LED 배광 반치각 Sweep(halfH/halfV)과는 다른 해석입니다.
19. **Best Case는 사용자가 선택한 목적함수·제약조건에 대한 상대 순위**이며, Sampling Confidence가
    `insufficient`이거나 물리적으로 무효인 Case는 Ranking에서 제외됩니다. 절대적 최적 설계를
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

## RC2 UI 범위

20. **PC 중심 Engineering Tool**입니다. 좁은 화면에서는 Viewport 중심 + Drawer/Bottom sheet로
    전환되며, Desktop UI를 축소하지 않습니다. 900 px 이하에서 Model Tree·Property는 오버레이로 열립니다.
21. **About/Engine Version**은 Product 메뉴 안과 Status Bar에 표시됩니다.
22. **물리 결과는 Run 시점의 Project Configuration에 귀속**됩니다. Geometry/Property/Detector 필터를
    바꾸면 결과가 `STALE`로 표시되며, Stale 값을 유효한 해석으로 표시하지 않습니다.


## R2 CAD (CP1~CP3)

- **Optical Guard 연산 비용**: Guard ON이면 닫힌 캐비티에서 광선이 수백 Segment까지 왕복한다. 2,000 rays ≈ 4–5 s,
  10,000 rays는 수십 초. Guard는 기본 OFF이며, 다중반사 전용 종료 조건/Importance Sampling은 PoC 이후 과제다.
- **Entrance Detector Cache Preview**: Fresnel 투과 파워가 Cache에 없어 Preview에서는 입사 파워로 근사한다.
  전체 Run 결과가 정본이다.
- **Detector Drag 포인터 자동화**: Cache 재계측·Snap·성능은 단위 테스트로 검증했으나 실제 마우스 Drag는
  브라우저 자동화에 포함되지 않았다.
- **STEP Import/Export/Replace · Assembly 분해 · Optical Role 매핑 · Hybrid Mesh/BVH**는 CP4/CP5 범위다.
  `STEPCAFControl_Reader`가 없는 빌드라 명명 어셈블리를 다시 읽는 경로는 아직 없다(CP0 §4).
- **Physical Serration CAD Surface**는 차단 규칙(`native.surface`)만 구현했다. 실제 미세구조 Normal 기반
  굴절/반사 해석은 Tessellation·Ray Sampling 해상도에 의존하며 CP4 이후다.

## R2 CAD PoC (CP4~CP6)

21. **STEP 이름/조립 구조**: 이 빌드에는 `STEPCAFControl_Reader`가 없습니다. PRODUCT 이름은 교환문의
    PRODUCT 순서로 매핑하고, NEXT_ASSEMBLY_USAGE_OCCURRENCE/ITEM_DEFINED_TRANSFORMATION은 이름·hierarchy
    보고용 best-effort입니다. 중첩 조립 STEP은 검증하지 않았습니다. 자체 Export(flat, transformed B-Rep)의
    왕복은 정확합니다.
22. **Face Mapping**: 다른 STEP identity로 Part를 교체하면 Face별 Optical Role/발광 Face를 자동
    승계하지 않습니다(의도). 같은 hash+bodyId 재교체만 유지합니다.
23. **Imported Guard의 0.25 mm 오프셋**: CP2 Guard Part의 B-Rep는 광학 평면에 중심을 둔 0.5 mm 벽이라
    STEP 왕복 시 내면이 0.25 mm 캐비티 쪽으로 이동합니다. Guard ON 수치는 그 기하 기준입니다.
24. **BVH는 Tessellation 근사**: 곡면은 BRepMesh deflection(0.2 mm)에 의존하고, 삼각형 경계의
    self-intersection epsilon(1e-7 mm)은 native 해석 평면과 미세하게 다릅니다(30×30 LGP 2,000 rays에서
    누설 Δ1e-5 W).
25. **Nested dielectric**: 한 유전체 안에서 다른 유전체 경계를 만나면 모호한 경계로 보고 흡수 처리합니다
    (임의 normal 추정 금지).
26. **Imported LED Emitter**: 발광 면적은 등가 사각 patch 근사이며, 방향은 자유 벡터로 지정합니다.
27. **프로젝트 크기**: `project.json`에 STEP 원문이 포함되고 `.luminea.zip`은 STORE(무압축)입니다.
    대형 STEP은 압축 저장이 필요합니다.
28. **Guard 다중반사 비용**: Imported Guard 6면 500 rays 19.2 s(1.2 M segments). PoC 이후 최적화 과제.

## R2.1 Extraction Optics (CP1~CP4)

29. **Output 2D Uniformity vs Zero-bin**: 2-D Min/Max는 계약상 Zero-power Bin을 제외하지 않으므로 PoC
    Ray 수(2k~100k)에서 0 %로 표시되고 Sampling Confidence가 `insufficient`가 될 수 있습니다. 설계
    비교에는 ROI X 적분 Y-column Uniformity를 함께 사용합니다.
30. **Imported LGP 상부 Output Accounting**: STEP-imported LGP의 상부면 이벤트는 6항 회계에 포함되지
    않고 `Final Escaped`(topLeakage)로 보고됩니다. Pattern 적용(하부면)은 자동 식별로 동작합니다.
31. **Angular Filter**: Output Detector의 각도 필터 항목은 미구현입니다(기존 Detector 공통).
32. ~~**Effective Serration + Fast MC 잔여 수지**: 5 W 입력에서 상대 −1.1e−5 (2,000 rays)~~ — **CP5에서
    해결**. Russian Roulette 가중치(생존 시 1/p)가 물리 버킷에만 반영되던 회계 누락이 원인이었고,
    `EnergyReport.estimator` + `conservationError`로 원장을 완결해 단일 실행에서 1e−14~1e−12 수준의
    보존을 확인했습니다([`R21-CP5-ENERGY-BALANCE.md`](R21-CP5-ENERGY-BALANCE.md)). Fast MC의 원장 차이는
    이제 “추정량 가중치”로 분리 표기됩니다.
33. **Custom Map 좌표**: Map은 LGP Local Coordinate(X 0…L, Y −W/2…W/2) 기준이며, PNG/Grayscale Import는
    구현하지 않았습니다(CSV 필수 지원만).
