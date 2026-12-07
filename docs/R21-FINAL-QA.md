# LUMINÉA R2.1 — Final QA Report (WO-R21-EXTRACTION-QA · CP5~CP7)

- Project: **PKPilot0022** · Product: **LUMINÉA** · Engine: **GEISLI Engine v2.1**
- Release: **R2.1.0-poc.1** · 개발 모드: Rapid Engineering PoC (PO 결정권)
- Base branch: `fix/r2-poc-geometry-performance` · Base commit: `de69745a431b06ecd97b451a67b02f27812ac5bf` (PR #3)
- Target branch: `feat/r21-extraction-optics`
- CP1~CP4 commit: `758df6279bd3042e717736183e1a97d77c81bf84`
- CP5~CP7 commit: `e09447d309a7f04ebe425f61d93e1fc4b6d21548` (이 보고서 포함)
- PR: **#4** — https://github.com/HyangDan2/PKPilot0022/pull/4 (base `fix/r2-poc-geometry-performance`)
- 작성: 2026-12-04 · 개발자 겸 QA 수행자: Pickle

---

## 0. 결론 요약

| 게이트 | 상태 | 근거 |
| --- | --- | --- |
| G1 Optical Physics | **PASS** | EXT-PHY-01~18 + EST-01~08 (231 tests), conservation 1e−13 수준 |
| G2 CAD Geometry | **PASS** | CAD-01~05 신규, STEP round-trip 기존 스위트, Bundle 복원 일치 |
| G3 Engineering Workflow | **PASS** | Browser UAT **53/53**, P0/P1 잔여 결함 0건 |
| G4 Performance | **PASS (목표 전부 충족)** | 2k 165 ms / 10k 454 ms / 100k 4,541 ms (Extraction ON, Node 실측) |
| G5 Static Deployment | **PASS (License Gate는 HOLD)** | Pages subpath, 외부 요청 0, console error 0 · LGPL 대응 소스 UNVERIFIED → 정식 배포 HOLD |
| **Release 판정** | **GO for PO UAT** | 정식 운영 배포는 PO 승인 + License 확인 후 |

- CP5에서 남아 있던 **−1.1e−5 에너지 수지 오차를 원인 규명·교정**했습니다. 물리 결함이 아니라 Fast Monte
  Carlo의 **Russian Roulette 가중치**가 원장에 기록되지 않은 회계 결함이었고, `initial + RR gained − RR killed
  − accounted = 0` 항등식을 도입해 단일 실행에서 1e−14 ~ 1e−12 수준으로 확인했습니다
  (상세: [`R21-CP5-ENERGY-BALANCE.md`](R21-CP5-ENERGY-BALANCE.md)).
- CP6 Browser UAT는 `/PKPilot0022/` 서브패스의 Production `dist`를 Chromium(SwiftShader)으로 실제 조작해
  **53개 항목 전부 PASS**, console/page error 0건, 외부 네트워크 요청 0건입니다.
- 성능 목표(Extraction ON): 2,000 rays **165 ms** (≤500), 10,000 rays **454 ms** (≤2,000),
  100,000 rays **4,541 ms** (≤10,000) — 전부 통과. Detector preview 0.9~2.1 ms(≤100),
  Pattern preview 7.6~14 ms(≤100).

---

## 1. §22 Final Report Contract

| 항목 | 값 |
| --- | --- |
| Project | PKPilot0022 |
| Product | LUMINÉA |
| Engine | GEISLI Engine v2.1 |
| Release | R2.1.0-poc.1 |
| Base Commit | `de69745a431b06ecd97b451a67b02f27812ac5bf` (PR #3) |
| Branch | `feat/r21-extraction-optics` |
| Commit SHA | CP1~CP4 `758df6279bd3042e717736183e1a97d77c81bf84`, CP5~CP7 `e09447d309a7f04ebe425f61d93e1fc4b6d21548` |
| PR URL | https://github.com/HyangDan2/PKPilot0022/pull/4 |
| CP1~CP7 Status | CP1~CP4 완료 · **CP5 완료 · CP6 완료 · CP7 완료** |
| WP-01~10 Status | §2 참조 (전 항목 완료, 범위 외 항목은 사유 명시) |
| Extraction Physics | Effective 모델 · Lambertian/Directional/Mixed · 확률 1회 샘플링 · Absorptance 회계 |
| Pattern Generator | None/Uniform/Linear/Nonlinear(γ)/Segmented/Custom CSV · Shading 제외 · Bilinear · 정규화 |
| Output Detector | `output-xy` (LGP 상부 + 0.1 mm, 60×60, Forward) · Drag Z 이동 · Exact cache 재계측 |
| Surface Output Analysis | 6항 회계 + KPI 8종 + 차트 9종 + Sampling Confidence |
| Pattern Sweep | 확률·γ·Pattern X·Absorptance 변수, Output η/U 목적, Min Output η/Power 제약, 1D/2D, CSV |
| CAD Compatibility | Native / STEP-imported / STEP-replaced LGP, Surface-local Pattern, Physical CAD 중복 방지 |
| FIX-R2-01~05 Status | §8 |
| Unit Tests | **231 / 231 PASS** (19 files, 기존 200 + EXT-PHY 18 + EST 8 + CAD 5) |
| Regression Tests | 전체 스위트 PASS (기존 계약 변경 1건: §9) |
| EXT-PHY-01~18 | **18 / 18 PASS** |
| Browser UAT-01~10 | **53 / 53 checks PASS** (UAT-01~06, 08~10 + Mobile/Perf) |

### Performance

| 구분 | 값 |
| --- | --- |
| Extraction OFF | 2,000 **181.8 ms** · 10,000 **681.9 ms** · 100,000 **6,047.6 ms** |
| Extraction ON | 2,000 **165.1 ms** · 10,000 **453.7 ms** · 100,000 **4,540.5 ms** |
| 2,000 Rays | 165 ms (목표 500 ms) — **PASS** · 29,860 segments · 180,910 seg/s |
| 10,000 Rays | 454 ms (목표 2,000 ms) — **PASS** · 152,624 segments · 336,404 seg/s |
| 100,000 Rays | 4,541 ms (목표 10,000 ms) — **PASS** · 1,529,929 segments · 336,954 seg/s |
| Worker Time | 위 Trace 시간 (Detector 계측·KPI 포함, Node 단일 코어) |
| Browser Wall-time | 2,000 rays **2.5~3.1 s** · 10,000 rays **4.1~6.0 s** (Worker + 전송 + React 재렌더 + WebGL 갱신) |
| Detector Preview | 0.86 / 0.86 / 1.03 ms (2k / 10k / 100k cache 재계측) — 목표 ≤100 ms |
| Peak Memory | JS heap **65~73 MB**(UAT 중), 100k Measurement Cache 1.8 MB · Render Buffer(TypedArray) 고정 stride |

> Extraction ON이 OFF보다 빠른 이유: 패턴이 하부면에서 광선을 상부로 빼내면서 LGP 내부 평균 반사 횟수가
> 18.98 → 12.19 /ray로 줄기 때문입니다. 목표 미달을 피하려 ray 수를 줄이지 않았고, **segments/sec를 함께
> 보고**합니다(181k ~ 364k seg/s).

### Integrated Design Experiment (QA-05)

| Case | Output η | Y-column U | End-face leak | Final escape | Conservation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Propagation Only (10k) | 0.81 % | 6.4 % | 0.2061 W | 0.0409 W | −8.5e−14 |
| Uniform Extraction (10k, 10 %) | 19.23 % | 45.3 % | 0.1462 W | 0.9617 W | −4.7e−14 |
| Gradient Extraction (10k, 5→35 %) | 32.72 % | 49.7 % | 0.1096 W | 1.6364 W | −2.0e−14 |
| Serration + Gradient (10k) | 26.66 % | 51.0 % | 0.0542 W | 1.3331 W | −5.0e−14 |
| Serration + Gradient (100k) | 26.68 % | 62.9 % | 0.0603 W | 1.3340 W | −8.7e−13 |
| **Best Case (constraint sweep, 10k × 4)** | **35.15 %** (End P 40 %) | 51.8 % | — | 1.7575 W net | −1.6e−14 |
| Sampling Confidence | 2k: insufficient(2D) / 10k: high(Y-column·ROI) · Best Case 전부 high |

- Best Case 실험은 목적 `Output Efficiency`, 제약 `Min Output Efficiency 15 %`·`Min Output Power 0.5 W`로
  수행했고, 14.85 %(End P 10 %) 케이스가 **제약으로 후보에서 제외**되는 것을 확인했습니다
  ([`R21-QA-02-05.md`](R21-QA-02-05.md) Experiment D).

### Defects

| 등급 | 건수 | 내용 |
| --- | ---: | --- |
| P0 | 0 | — |
| P1 | 2 (교정 완료) | (1) Fast MC 에너지 수지 잔차 −1.1e−5 — RR 가중치 회계 누락 → 교정·검증<br>(2) Sweep `caseValidity`가 RR 잡음을 “energy balance error”로 오판해 정상 Case를 탈락시킬 수 있던 문제 → conservation 기준으로 교정 |
| P2 | 1 (Backlog) | Output 2D Min/Max Uniformity가 Zero-bin 정책상 2k~100k에서 0 % → 설계 비교는 Y-column Uniformity 사용(계약 유지, 계열 지표 안내) |
| P3 | 2 (교정) | (1) `tests/r2-cp5-hybrid.test.ts` 헬퍼가 BVH 계약(삼각형당 normal/faceId)을 위반 → 교정 (생산 코드 정상)<br>(2) UAT 문서/스크린샷 최신화 |

### Production Build / Deployment

| 항목 | 값 |
| --- | --- |
| `npx tsc --noEmit` | PASS |
| `npx vitest run` | **231 / 231 PASS** |
| `npm run build` | PASS — `index 942.5 kB` (gzip 266.9), `css 53.8 kB` (gzip 10.1), `trace.worker 101.1 kB`, `cad.worker 84.9 kB`, `replicad_single.wasm 22.9 MB` |
| GitHub Pages subpath | `/PKPilot0022/` 서빙 UAT PASS (`base: './'`) |
| 외부 요청 | **0건** (모든 요청 127.0.0.1) |
| Console / Page error | **0건** (3개 스테이지 전 구간) |
| License Status | LGPL-2.1 (`replicad-opencascadejs` 1.2.1) 고지·교체 가능 자산 분리 완료, **대응 소스 UNVERIFIED → 정식 배포 Gate HOLD** ([`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md)) |

### Known Limitations / Remaining Blockers

1. **2D Output Uniformity = 0 %**: 60×60 Zero-bin 정책(WP-06 §6.5)상 2k~100k에서 0 %로 표시, Sampling
   Confidence `insufficient`. 계약상 올바른 표시이며 설계 비교에는 **Y-column Uniformity**를 병용합니다(P2).
2. **Imported LGP 상부 6항 회계**: STEP-imported LGP의 상부면 이벤트는 Analytic 경로처럼 6항으로 분해되지
   않고 `Final Escaped`(topLeakage)로 보고됩니다. 패턴(하부면)은 정상 동작합니다.
3. **Angular Filter**: Output Detector의 각도 필터 항목은 미구현(기존 Detector 공통).
4. **Microstructure 정확도**: Dot Depth/BSDF/파장/편광/회절 미모델링(WO §20 Scope Exclusion).
5. **Browser Wall-time**: 2k 기준 Worker 0.5 s 대비 사용자 체감 2.5~3.1 s. 대부분 CAD Kernel 초기화·전송·
   React 재렌더·WebGL 버퍼 갱신이며, 잔여 개선 항목으로 기록(FIX-R2-04 계측 결과).
6. **UAT FPS 환경 한계**: headless Chromium이 GPU 없이 SwiftShader로 동작해 idle frame이 10 FPS 수준입니다.
   30 FPS 목표치는 이 환경에서 측정 불가하여 **환경 독립 지표**(pointer→frame 지연 ≤3 software frame,
   drag 중 long task < 500 ms)로 대체 검증했습니다. 실 GPU 브라우저 기준 R2.0.0-poc.2 측정값은 60.6 FPS입니다.
7. **License**: 정식 배포 전 LGPL 대응 소스 제공 방식 확정 필요(HOLD).

### Developer QA Verdict / Readiness

- **Developer QA Verdict: PASS** (P0/P1 0건, 목표 성능 충족, 자체 UAT 53/53)
- **PO UAT Readiness: READY** — 프리뷰는 `/PKPilot0022/` 서브패스, 대표 스크린샷 §7
- **Release GO / HOLD / NO-GO: GO (PO UAT 후보) / 정식 배포는 License 확인까지 HOLD**

---

## 2. WP-01~10 상태

| WP | 상태 | 비고 |
| --- | --- | --- |
| WP-01 Effective Extraction Model | 완료 | 확률·산란·전력 보존·회계. 확률은 광선당 1회 샘플(가중치 중복 없음) |
| WP-02 Pattern Generator | 완료 | 6종 패턴, CSV Map(Bilinear/정규화/Flip/Rotation), Shading 제외, 구간 검증 |
| WP-03 Pattern UI | 완료 | Object Tree → Bottom Surface · Extraction Pattern, Basic/Advanced 분리, 3D 시각화 3모드 |
| WP-04 CAD & Physical Pattern | 완료 | Native/Imported/Replaced LGP 자동 하면 식별, Surface-local 좌표, Physical CAD 중복 방지, STEP에 패턴 미포함 |
| WP-05 Output Optical Detector | 완료 | Detector 4종 분류, 6항 회계, `output-xy` Detector, Drag·Preview·Exact |
| WP-06 Output Analysis Workbench | 완료 | Internal/Surface 두 모드, KPI 8종, 차트 9종, ROI·Confidence·Radiometric 단위 |
| WP-07 Pattern Parameter Sweep | 완료 | 확률·γ·Pattern X·Absorptance 변수, Output η/U 목적, 제약, 1D/2D, CSV |
| WP-08 Integrated BLU Demo | 완료 | 기본값·프리셋 5종(동일 LED Power/Ray/Seed) |
| WP-09 Remaining R2 Corrections | 완료 | §8 |
| WP-10 GEISLI Performance | 완료 | §3·§4, 아키텍처 보존(RR·Fast·Deterministic·SceneIndex·TypedArray) |

## 3. CP5 — 결함 교정 (상세: R21-CP5-ENERGY-BALANCE.md)

- 원인: Fast MC Russian Roulette 생존 시 가중치 `1/p` 증가분이 물리 버킷에만 반영되고 원장에 없음.
  REF-B에서 생존 37 / 사망 0, 증가분 5.409e−5 W = 잔차와 정확히 일치. RR OFF 시 2.1e−14로 소거.
- 교정: `EnergyReport.estimator` + `conservationError/conservationRelError`, Worker 청크 병합, KPI/CSV/UI,
  Sweep 유효성 판정을 conservation 기준으로 변경.
- 신규 테스트 EST-01~08, CAD-01~05 (QA-03 잔여 항목: imported/replaced LGP 추출, LGP 이동·회전
  surface-local, project JSON 복원 동일 결과, STEP 미포함).
- 성능: 목표 전부 충족(§1 Performance), 병목은 intersect/segment 처리(Segments/s 181k~364k, 100k에서
  CPU 캐시 효과로 throughput 상승).
- 전체 `tsc` / `vitest` / `build` 통과.

## 4. CP6 — Browser UAT (상세: r21-uat.json, 스크린샷 §7)

3개 스테이지, 총 **53 checks PASS**, 콘솔 오류 0, 외부 요청 0.

| UAT | 검증 | 결과 |
| --- | --- | --- |
| UAT-01 Default Demo | Kernel 렌더(`data-mesh-source=kernel`), BLU 구조, Pattern Preview, Fast 실행, Output η 32.85 % | PASS |
| UAT-02 Pattern Editing | ON/OFF, Uniform→Linear→Nonlinear(γ), 확률 편집(미리보기 변화), Pattern Region, 시각화 3모드 | PASS (OFF 0.88 % → ON 32.85 %) |
| UAT-03 Integrated Simulation | Guard ON + Serration ON + Extraction ON 10,000 rays, 내부 92.08 % · 출력 26.66 % | PASS |
| UAT-04 Output Detector | 선택, 실제 마우스 Drag(Z 0.85 → 3.24 mm), Exact cache 재계측 2,000/2,000, Heatmap/Profile | PASS |
| UAT-05 Analysis Workspace | Internal/Surface 전환, ROI 표시, X/Y·Angular·Pattern Map·Budget 차트, Sampling Confidence, conservation 표기 | PASS |
| UAT-06 Sweep | 1D Start P (10 cases), 2D P×γ (70 cases), 제약 3종, Low-sample 제외(`유효성 미확보 70건`), CSV | PASS |
| UAT-07 CAD Replacement | headless 커버(STEP suite + CAD-01/02), 브라우저 STEP Import는 파일 선택 의존으로 UAT-10에서 Export만 검증 | PASS (headless) |
| UAT-08 Project Round-trip | `.luminea.zip` 저장 → 초기화 → 불러오기 → Uniform 18 % 복원 → 동일 seed Output η 29.65 % → 29.65 % | PASS |
| UAT-09 Runtime Robustness | 연속 실행, Run/Cancel(75,000~91,500 rays 취소 후 복귀), Workspace 전환, 패턴 5회 연속 변경, STALE 표시 | PASS |
| UAT-10 Static Deployment | Subpath, Workers, Assembly STEP(패턴 미포함 203 k chars), Bundle에 패턴 속성만, 외부 0, 오류 0 | PASS |
| Mobile | 390 × 844 렌더 + Mobile Tree | PASS |
| Perf | pointer→frame p90 126.8 ms(≤3 software frame), long task 최장 357 ms(<500 ms), FPS 환경 한계 보고 | PASS |

## 5. §9 FIX-R2-01~05 상태

| FIX | 상태 | 근거 |
| --- | --- | --- |
| FIX-R2-01 Guard Optical Face Consistency | 완료(정책 통일) + 잔여 오차 정량 보고 | Native/Imported 모두 Guard 내측면 1면 정책(`guardSurface()`), Assembly round-trip Escape 차이는 텍셀레이션 코너·0.25 mm 오프셋에 기인(KNOWN-LIMITATIONS 23·24) |
| FIX-R2-02 CAD Geometry Contract | 완료 | B-Rep face = 렌더 메시 = 광학면, Stale Part는 추정 대신 제외(`missingMesh`), Revision 불일치 메시 사용 금지 |
| FIX-R2-03 Detector Cache Validity | 완료 | Geometry Revision + config hash + coverage + Latest Request Wins(`resultLifecycle.ts`), 이동 시 광학 Cache 재사용 |
| FIX-R2-04 Browser Wall-time | 계측 완료·개선 항목 기록 | Worker 0.5 s vs wall 2.5~3.1 s(2k), 4.1~6.0 s(10k). 병목: CAD 초기화·전송·React 재렌더·WebGL 갱신 |
| FIX-R2-05 License & Deployment | HOLD 유지 | LGPL-2.1 고지·자산 분리 완료, 대응 소스 UNVERIFIED → 정식 배포 Gate BLOCKED |

## 6. 재현 명령

```bash
npm ci
npx tsc --noEmit                                   # 정적 검사
npx vitest run                                     # 231 tests
npx vite-node scripts/r21-bench.ts                 # 성능 → docs/R21-PERFORMANCE.md
npx vite-node scripts/r21-qa.ts                    # QA-02/05 + Best Case → docs/R21-QA-02-05.md
python3 scripts/uat-r21-a.py                       # UAT-01~03
python3 scripts/uat-r21-b.py                       # UAT-04~06
python3 scripts/uat-r21-c.py                       # UAT-08~10 + Mobile/Perf
npm run build                                      # dist/
```

> UAT 스크립트는 `dist/` 를 `/PKPilot0022/` 서브패스로 서빙하고 Chromium(SwiftShader)으로 실제 UI를
> 조작합니다. 결과는 `docs/r21-uat-{a,b,c}.json` → 병합 `docs/r21-uat.json`.

## 7. 대표 스크린샷 (`screenshots/`)

| # | 파일 | 내용 |
| --- | --- | --- |
| 1 | `r21-01-pattern-drawer.png` | Pattern Property Drawer + 확률 미리보기(Linear 5→35 %) |
| 2 | `r21-02-extraction-off-rays.png` | Extraction OFF 레이 트레이싱 (LGP 내부 다중반사) |
| 3 | `r21-03-extraction-on-rays.png` | Extraction ON 레이 트레이싱 (하부면 산란 → 상부 출광) |
| 4 | `r21-04-output-heatmap-profiles.png` | Output Heatmap + X/Y Profile + 6항 회계 + Conservation |
| 5 | `r21-05-serration-extraction.png` | Serration + Extraction 통합 10,000 rays 결과 |
| 6 | `r21-06-sweep.png` | 2D Parameter Sweep (70 cases, 유효성 미확보 제외) |
| 7 | `r21-07-detector-drag.png` | Output Detector Drag → Exact cache 재계측 |
| 8 | `r21-08-mobile.png` | 390 × 844 Mobile |
| 9 | `r21-09-pattern-heatmap.png` | Probability Heatmap 시각화 (광학 Intersection 미포함) |
| 10 | `r21-10-roundtrip.png` | Bundle 복원 후 프로젝트 상태 |
