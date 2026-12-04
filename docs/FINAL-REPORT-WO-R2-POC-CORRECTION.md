# WORK ORDER — WO-R2-POC-CORRECTION 최종 보고 (R2.0.0-poc.2)

> GEISLI Engine v2.0 · LUMINÉA · `HyangDan2/PKPilot0022`
> Base `feat/r2-poc-cad` @ `0a4eab29e5f1224208831ca69073b8481de7b9e2`
> Branch `fix/r2-poc-geometry-performance`

---

## 0. Executive Result

| 핵심 원칙 | 상태 |
| --- | --- |
| **One Geometry** — CAD B-Rep이 렌더링·광학의 단일 소스 | ✅ LGP·Reflector·Guard 광학면을 Part B-Rep face에서 유도, 물리 부품은 CAD Kernel 텍셀레이션 메시로 렌더 (`data-mesh-source=kernel`) |
| **Fast Simulation** — Guard ON 500 rays ≤ 1 s | ✅ **107.6 ms** (기존 19.259 s 대비 ≈ **179×**, 동일 장비의 결정론 843.1 ms 대비 **7.8×**) |
| **Interactive Engineering** — Drag 종료 후 자동 정확 갱신 | ✅ Preview(≤60 ms throttle) → Commit → Exact cache 재계측 / Cache 불완전 시 Full-resolution 자동 (Auto Update 기본 ON) |

- FIX-01 ~ FIX-09: **8건 완료, 1건 부분(라이선스 적합성 UNVERIFIED)**
- 테스트: **200/200 통과** (기존 186 + 신규 14), `tsc --noEmit` 통과, `npm run build` 통과
- 브라우저 UAT: **23/23 PASS** (Pages subpath `/PKPilot0022/`, 실 마우스 Drag 포함)
- 외부 CDN/API/네트워크 요청: **0건**

---

## 1. §14 Final Report Contract

```
Project:            PKPilot0022
Product:            LUMINÉA
Engine:             GEISLI Engine v2.0
Release:            R2.0.0-poc.2
Base Commit:        0a4eab29e5f1224208831ca69073b8481de7b9e2
Branch:             fix/r2-poc-geometry-performance
Commit SHA:         9e1b553 / 9216dbb / e96433a / 1950809 (엔진 → UI → 문서 → 스크린샷)
PR URL:             https://github.com/HyangDan2/PKPilot0022/pull/3 (base: feat/r2-poc-cad)

FIX-01~09 Status:
  FIX-01 Native CAD ↔ Rendering Geometry 불일치          DONE
  FIX-02 CAD ↔ Analytical Optical Surface 불일치         DONE
  FIX-03 Optical Guard 기본 배치 부적절                  DONE
  FIX-04 Guard ON Ray Tracing 성능 저하                  DONE
  FIX-05 Detector Drag 후 Full Resolution 갱신 미완료    DONE
  FIX-06 Part Visibility / Optical Enable 독립성         DONE
  FIX-07 Tessellation Quality 제어 부족                  DONE
  FIX-08 전체 Assembly 광학 Round-trip 검증 부족         DONE (PoC 범위, 잔여 오차 보고)
  FIX-09 PR 제출 및 Pages 배포 검증                      DONE (PR 제출 / Pages 빌드·subpath 검증 완료, main 머지는 PO 승인 대기)

Geometry Unification:
  LGP / Reflector / Upper·Lower·Rear·End·Left·Right Guard의 광학면을 Part B-Rep face
  (origin · normal · u/v axis · extent · Geometry Revision)에서 유도.
  렌더는 CAD Worker(BRepMesh_IncrementalMesh) 텍셀레이션 메시, 물리 부품의
  BoxGeometry/PlaneGeometry 경로 제거(Virtual Detector · Gizmo · Shading Reference만 유지).
  Guard transform.positionMm = Solid Centre, 광학 내측면 = 중심 − 두께/2 (FIX-01의 0.25 mm 오차 제거).

Guard Geometry:
  Air Gap = LGP 경계면 → Guard 내측면 거리로 정의. 두께 변경이 Gap을 바꾸지 않음(테스트 고정).
  회전 시 법선·축·면 위치가 함께 회전(Transform Contract).
  프리셋: Open LGP(R1/R2 회귀) / Entrance Shielded BLU(Demo 기본) / Edge Wrapped BLU.
  Entrance Shielded: Upper Guard LED rear → Shading edge, Rear/End/Left/Right ON,
  Lower Guard OFF(Reflector가 유일한 하부 광회수면 → 중복 광학면 없음).

Analytical Fast Path:
  SceneIndex: 평면당 object 할당 0, LGP 6면을 1회 slab test, 나머지 평면 선형 검사,
  Scene당 1회 캐시, Part AABB·Geometry Revision 기반 무효화. 393 ns/call (300k 호출 측정).
  단순 형상은 B-Rep face 기반 해석적 교차, 복잡 형상은 기존 Mesh/BVH.

Fast Monte Carlo:
  Fresnel R/T를 확률 샘플링(R+T=1), 선택된 경로는 가중치 유지(비편향),
  Reflector/Guard는 단일 반사 방향 샘플링, 분기 폭증 제거(branch split 0).
  결정론 솔버는 Single/Fan/Inspector/Reference 용도로 그대로 유지.

Russian Roulette:
  survival p = max(0.1, w / (0.05·w0)), 생존 시 w /= p, 종료 시 광량 미집계(비편향 추정).
  seed 기반 재현성, 종료/생존 카운터를 profile에 기록. 100k 실행에서 생존 367 / 종료 5회.
  RR 적용 결과에 결정론 에너지 보존 허용오차를 강제하지 않음(§5.4).

Performance (Before / After):   [동일 장비, Entrance Shielded BLU, Guard 5개 ON]
  500 Rays:      19.259 s (WO 기준) → 107.6 ms   (동일 장비 결정론 843.1 ms 대비 7.8×)
  2,000 Rays:    —                  → 179.0 ms   (목표 3 s)
  10,000 Rays:   —                  → 711.3 ms   (목표 10 s)
  100,000 Rays:  —                  → 5.441 s    (목표 60 s)
  Detector Preview: 1.4 / 2.7 / 4.1 / 5.8 ms (500 / 2k / 10k / 100k cache, 목표 100 ms)
  UI Interaction: 60.6 FPS (idle render, Chromium/SwiftShader, 목표 30 FPS)

Optical Accuracy Comparison:  [100,000 rays, 동일 조건, Fast vs Deterministic]
  Coupling Efficiency  −0.041 %
  Guided Power         −0.015 %
  Final Escape         +1.116 %
  Absorbed             +0.140 %
  Guard Absorbed       +0.599 %
  (결정론 기준 실행은 잔여 분기 바닥 0.02 % 적용. 기본 0.1 % 바닥에서는 Escape 차이 2.9 %로,
   차이는 물리가 아니라 결정론 솔버의 Residual 절단 정책에서 발생 — §5 Known Limitations)

Detector Drag:
  실제 브라우저 마우스 Drag로 검증(UAT-05). Pointer Down → Preview(60 ms throttle, Cached
  Heatmap/Profile) → Pointer Up → 위치 Commit → Cache 100 %면 Exact 재계측,
  Cache가 subsample이면 Auto Update ON 시 Full-resolution Worker 재해석(Latest Request Wins,
  이전 요청 취소). Auto Update OFF 옵션 제공. Entrance Detector는 자유 이동 제외.

Full-resolution Update:
  자동(Auto Update) 기본 ON. 상태 표시: Cache Coverage(rays/total), Result(Current / Exact /
  Preview / Stale), Detector Position, Project Revision.

STEP Part Export:
  개별 Part / Assembly AP242 Export, PRODUCT 이름 유지, LED instance template 제외.
  STEP 원본은 cadSources로 프로젝트(.luminea.zip)에 보존.

STEP Assembly Round-trip:
  LGP + LED Array + Reflector + 6 Guards 전체 Assembly Export → Re-import → 광학 역할 복원.
  Guard 내측면 위치 오차 < 0.001 mm, 단일 광선 Impact 위치 오차 < 0.001 mm.
  광학 결과: Coupling 0.2 % 이내, Final Escape 2.6 %(Guard 6면 텍셀레이션 코너 효과).

Third-party License:
  replicad-opencascadejs 1.2.1 (LGPL-2.1-only, 별도 WASM 자산) · three 0.169.0 (MIT) ·
  React 18.3.1 (MIT). 고지·버전·교체 조건 정리: docs/THIRD-PARTY-LICENSES.md.
  대응 소스 호스팅 및 배포 적합성: **UNVERIFIED** (법률 검토 미수행, PO 결정 필요).

Unit Tests:
  200 / 200 PASS (16 files). 신규: tests/r2poc2-geometry-solver.test.ts (14)
   · 기존 2건의 기대값은 계약 변경에 맞춰 갱신(Guard 내측면 0.85 mm, Top face world extent).

Representative UAT:
  scripts/uat-r2poc.py — 23/23 PASS (Pages subpath, 실 마우스 Drag)
  UAT-01 kernel mesh / UAT-02 Guard ON·OFF KPI / UAT-03 500·2k ray 시간 /
  UAT-04 Serration / UAT-05 실 Drag / UAT-08 Integrated workflow + .luminea.zip
  UAT-06·07은 실제 OpenCascade 커널 헤드리스 테스트로 대체 검증.

Production Build:
  `tsc --noEmit` OK · `vite build` OK (dist ≈ 904 kB JS + 22.9 MB WASM + 52.8 kB CSS)

GitHub Pages:
  `/PKPilot0022/` subpath 부팅·Worker·WASM 로드 PASS, 외부 요청 0건.
  main 머지 및 정식 배포는 PO 승인 후.

Known Limitations:
  아래 §5 참조.

Remaining Blockers:
  1) PO 승인 후 main 머지/배포.
  2) LGPL 대응 소스 제공 방식 확정(법률/정책 검토) — 현재 UNVERIFIED.
  3) STEPCAFControl_Reader 부재로 Assembly 계층·Metadata 복원 제약(기존 R2 제약 유지).

PO UAT Readiness:
  READY — subpath 빌드에서 Demo(Entrance Shielded BLU)로 즉시 실행 가능.
```

---

## 2. 수정 내역 (파일 기준)

### CP1 — Geometry Unification (§2, §3)

| 파일 | 변경 |
| --- | --- |
| `src/engine/parts.ts` | `partFaces()` (B-Rep face를 world space로), `rotUnit()`, `guardSurface()` = Solid Centre + 내측면 계약, `guardLayout()/placeGuard()` (Air Gap·auto-follow), `partIntersection()` 회전 반영, `TESSELATION_PRESETS` |
| `src/engine/geometry.ts` | LGP 6면·Reflector 상면·Guard 내측면을 Part B-Rep에서 유도, Stale Part는 추정하지 않고 선언 형상으로 fallback, Guard AABB를 Part mesh에서 계산, `intersectScene()`을 SceneIndex 기반으로 |
| `src/viewport/Workbench.ts` | `setNativeMeshes()`, `buildKernelBodies()` — LGP/LED/Reflector/Guard/추가 Part를 CAD Kernel 메시로 렌더, Box/Plane 경로는 분석적 fallback. `data-mesh-source`로 출처 노출 |
| `src/App.tsx` | CAD Worker `part-sync` + `part-mesh`로 native 텍셀레이션 수집·캐시(Revision·Quality 키) |
| `src/engine/cad/partBrep.ts`, `cadWorkerClient.ts`, `worker/cad.worker.ts` | `mesh(partId, linear, angular)` 파라미터화 |

**발견·수정한 실제 결함**: ① Guard 렌더 박스 중심 = 광학면 → 0.25 mm 불일치. ② Guard 회전 시 광학면 미회전. ③ 결정론 솔버가 분기 `enteredLgp` 플래그를 메인 분기 값으로 상속해 반사 후 첫 입사를 re-entry로 오분류 → Coupling 약 4 % 과소 계상(수정 후 두 솔버 Coupling 4.6026 vs 4.6032 W 일치).

### CP2 — Realistic BLU Guard (§4)

| 파일 | 변경 |
| --- | --- |
| `src/engine/presets.ts` (신규) | `BLU_PRESETS`(3종), `applyBluPreset()`, `createDemoProject()` |
| `src/engine/geometry.ts` | Guard는 내측면 1면(광학)만 장면에 등록, AABB는 Part mesh |
| `src/engine/types.ts`, `tracer.ts`, `worker/trace.worker.ts` | `EnergyReport.optical` 7항목(Guard Incident/Reflected/Absorbed, Re-entry, Guided, Final Escape, Residual) |
| `src/components/ObjectTree.tsx` | 구조 프리셋 선택, Visibility(V) / Optical Enable 분리 토글 |
| `src/workspaces/AnalysisWorkspace.tsx` | Optical Accounting 패널 |

### CP3 — Profiling & Acceleration (§5)

| 파일 | 변경 |
| --- | --- |
| `src/engine/sceneIndex.ts` (신규) | SceneIndex(평면 typed-array, LGP slab fast path, Scene 캐시, shading 마스크 통합) |
| `src/engine/tracer.ts` | `solver: deterministic/fast/auto`, 확률 Fresnel, RR, `TraceProfile` 카운터, 인덱스 기반 무할당 교차, 샘플링된 입광 회계, `branchFloorShare` 옵션 |
| `src/engine/project.ts` | `simulation.solverMode`, `tessellation`, `blueprint` |
| `scripts/profile-r2poc.ts`, `scripts/preview-bench.ts` (신규) | 프로파일/성능/정확도 리포트 |

**프로파일링 우선 수행 결과(수정 전)**: Guard ON 500 rays에서 ray당 segment 1,300~2,500(분기 폭증)이 병목, 100k에서 2.2 M segments. Branch split(7,989회/500 rays)과 그에 따른 Fresnel 평가·교차 호출이 지배적. 이후 ① 분기 제거(Fast) ② 무할당 교차 ③ LGP slab ④ 잔여 광량 RR 순으로 개선.

### CP4 — Interactive Detector (§6)

`App.tsx` — Drag lifecycle(60 ms throttle → commit → exact/auto full run, Latest Request Wins). `AnalysisWorkspace.tsx` — Cache Coverage / Result(Exact·Preview·Stale) / Position / Revision, Auto Update 토글. `Workbench.ts` — `detectorScreenPoint()`(UAT hook). Entrance Detector는 드래그 제외.

### CP5 — Part Management / Tessellation / STEP (§7–§9)

Object Tree에서 Visibility·Optical Enable 분리, Rename/Duplicate/Delete/Replace STEP/Export Part는 기존 Drawer 유지, 4개 Workspace 유지. Tessellation Quality(0.2/0.05/0.01 mm) + Advanced(linear/angular deflection) UI와 CAD Worker 파라미터 연결. Mandatory Assembly Round-trip은 헤드리스 테스트로 검증.

### CP6 — Static / License / UAT (§10, §12)

`docs/THIRD-PARTY-LICENSES.md`(신규), About 모달 라이선스 고지, `scripts/uat-r2poc.py`(신규), 엔진 표기 v2.0, package version `2.0.0-poc.2`.

---

## 3. 검증 증거

| 증거 | 위치 / 방법 |
| --- | --- |
| 단위 테스트 200 | `npx vitest run` |
| 성능·정확도 원자료 | `npx vite-node scripts/profile-r2poc.ts` 출력 |
| Detector Preview 시간 | `npx vite-node scripts/preview-bench.ts` |
| 브라우저 UAT 23항목 | `python3 scripts/uat-r2poc.py` (Pages subpath) — 2회 연속 23/23 PASS |
| 스크린샷 (대표 3장) | `screenshots/r2poc-01-design-guards.png`, `r2poc-02-detector-drag.png`, `r2poc-03-analysis-accounting.png` |
| STEP Round-trip | `tests/r2poc2-geometry-solver.test.ts` (실 OpenCascade WASM) |

---

## 4. §12 UAT 상태

| UAT | 상태 | 근거 |
| --- | --- | --- |
| UAT-01 Geometry Consistency | PASS | Guard 두께·회전 테스트 + `data-mesh-source=kernel` + B-Rep round-trip < 0.001 mm |
| UAT-02 BLU Guard | PASS | 프리셋 기본값·커버리지 테스트, Guard ON/OFF KPI 비교(브라우저: 92.00 % → 87.32 %) |
| UAT-03 Simulation Acceleration | PASS | 500 107.6 ms / 2k 179 ms / 10k 711 ms / 100k 5.44 s (브라우저 500 rays worker 122 ms) |
| UAT-04 Serration | PASS | 기존 테스트 유지 + 브라우저 토글·재해석 |
| UAT-05 Interactive Detector | PASS | 실제 마우스 Drag: 위치 2.000 → 0.850 mm Commit, Cache 100 % Exact 배너, Auto Update 경로 코드 검증 |
| UAT-06 STEP Replacement | PASS (headless) | `tests/r2-cp4-step.test.ts` Replace Part 경로 + Project 교체 후 KPI 재해석 |
| UAT-07 Full Assembly Round-trip | PASS (PoC) | Coupling 0.2 %, Escape 2.6 % — 텍셀레이션 코너 효과로 잔여 오차 보고 |
| UAT-08 Integrated Workflow | PASS | LED 배광각 → Guard Gap → Serration → Quick Sim → Detector Drag → Heatmap/Profile → Project Bundle Export |

---

## 5. Known Limitations / Remaining Blockers

1. **Fast Monte Carlo는 통계적 추정**이다. 500 rays에서 KPI 변동(1/√N)이 남으며, 결정론 대비 차이는 잔여 분기 바닥(0.1 %)에서 Escape 2.9 %, 0.02 %에서 1.1 %였다. Qualification에는 10k 이상을 권장한다.
2. **Russian Roulette**는 100k 실행에서도 드물게 발동한다(생존 367 / 종료 5). 광량이 극히 낮은 꼬리 경로에서 분산이 커질 수 있다.
3. **Guard는 Part당 1개의 광학 내측면**만 장면에 등록한다. 가드의 6면 전체가 참여하는 것은 STEP으로 교체해 Imported Body가 된 경우뿐이며, 이때 광학 결과가 2.6 % 이동한다(코너/외면 상호작용).
4. **결정론 솔버의 branch floor(0.1 %)** 는 성능을 위해 분기 폭발을 절단하는 정책이며, 절단된 광량은 Residual로 기록된다(에너지 수지는 유지).
5. **STEPCAFControl_Reader 부재**로 Assembly 계층·Metadata 복원에 제약이 있다(기존 R2 제약). 모든 외부 CAD Assembly 호환성을 주장하지 않는다.
6. **LGPL 대응 소스 제공·배포 적합성은 UNVERIFIED** — 법률 검토를 수행하지 않았다.
7. **UI FPS**는 SwiftShader(소프트웨어 GL) 60.6 FPS로 측정했으며, 실제 GPU·대형 광선 버퍼에서는 별도 확인이 필요하다.
8. 브라우저 실행 wall time(예: 2,000 rays 2.0~2.7 s)은 Worker 해석 시간(122~179 ms)과 다르다. 차이는 결과 전송·React 재렌더·WebGL 광선 버퍼 갱신 시간이다.
9. **UI 전면 재설계 없음** — 기존 4 Workspace 구조 유지, 신규 CAD Workspace 추가 없음.
