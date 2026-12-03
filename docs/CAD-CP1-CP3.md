# WO-R2-POC-CAD / CP1~CP3 — Part B-Rep · Optical Guard · Interactive Detector / Effective Serration

**판정: PASS** — `npx tsc --noEmit` · `npx vitest run` **168/168** · `npm run build` · Chromium 서브패스 스모크 **13/13**.
브랜치 `feat/r2-poc-cad` (base CP0 `9e06d05`).

| 항목 | 결과 |
| --- | --- |
| 스키마 | **1.2.0** (`parts`, `serration` 추가, 1.0.0/1.1.0 자동 마이그레이션) |
| Part 수 | 14 (LGP 1 · LED Array 1 · LED 인스턴스 5 · Reflector 1 · Guard 6) |
| CAD B-Rep | Worker에서 지연 로드, 커널 로드 **474 ms**, 14 Part 동기화 **27 ms**, 이후 변경분만 rebuild, **STEP write 0** |
| Guard ON/OFF (2,000 rays) | 총 광유출 **4.919 → 2.659 W (−45.9 %)**, Guard 흡수 1.625 W, 에너지 수지 1.6e-12 % |
| Serration ON/OFF (300 rays) | 입광 수평각 p50 **17.1° → 34.0°**, p75 **26.5° → 53.0°** (정확히 ×2), 입광 투과 파워 동일, 수직각 유지 |
| Serration Mixing (3,000 rays, U ≥ 0.5) | Mixing distance **22.03 → 4.22 mm**, ROI-end uniformity **0.611 → 0.680** |
| Detector Cache | 동일 위치 Cache 재계측 = Live(net 4.08999 W), 100개 Drag 위치 **4.9 ms/위치**, 재추적 0회 |
| 앱 번들 | 851 kB (WASM 22.9 MB는 `assets/replicad_single-*.wasm` 별도, 첫 화면 무영향) |

## 1. CP1 — Native Part B-Rep와 Single Geometry Source of Truth

### Part 모델 (`src/engine/parts.ts`)

`ProjectFile.parts[]`가 정본이다. 각 Part는 `Part ID`, `Name`, `Geometry Source`, `CAD Shape Reference`,
`Transform`, `Geometry Revision`, `Material`, `Optical Role`, `Optical Properties`, `Enabled`, `Visibility`를 갖는다.

- **LGP / LED Array / 개별 LED / Reflector / 6 Guards / Imported CAD Part**가 독립 Part.
- LED는 `instanceOf: 'part-led-array'` + 고유 `lightSourceId`로 광원 ID를 독립 관리한다.
- Guard는 LGP 치수를 따라가며(`reconcileParts`) LGP 길이를 바꾸면 Guard 배치·치수와 revision이 함께 갱신된다.
- R1 화면/저장 파일과의 호환: `geometry.lgp` · `lightSources[0]` · `reflectors[0]`는 Part 모델의 **mirror**로 남기고,
  앱의 단일 mutation 경계(`update()` → `reconcileParts(prev)`)에서 양방향 동기화한다. 한 번의 편집은 한 방향으로만 흐른다.

### Geometry Revision 규칙

- 치수·Transform·Import 형상 변경 → 해당 Part의 `geometryRevision` +1.
- **Material/Optical Property 변경 → revision 불변, Tessellation 없음** (§13).
- `partGeometryRecord()`는 한 Part에 대해 `brep` · `mesh` · `intersection` 세 뷰를 같은 revision으로 돌려준다.
  `buildScene()`의 광학 Surface도 `geometryRevision`/`partId`를 들고 있어 렌더러·광학 해석이 같은 revision을 참조한다.
- `PartGeometryStore`는 revision이 바뀐 Part만 rebuild하고 나머지는 reuse한다.
- `PartBrepCache`(Worker)는 실제 OpenCascade `TopoDS_Shape`를 revision과 함께 보관한다.
  Native 모델링 중 STEP을 생성·재파싱하지 않는다(`stepWrites = 0`).

실측(브라우저 Worker): 커널 로드 474 ms → 14 Part build 27 ms → 재동기화 시 rebuild 0 / reuse 14.

### Part CRUD

Object Tree의 `+ Part`, Drawer의 `Duplicate` / `Delete`, 이름·치수·Position·Rotation·Optical Role/Property 편집.
LGP는 구조 Part라 삭제할 수 없다. STEP Import/Export/Replace는 CP4에서 연결하며, Imported Part도
Position·Rotation·Optical Property 편집 경로는 이미 갖는다(`replacePartGeometryWithCad`).

## 2. CP2 — Optical Guard & Impact Position Clipping

### Guard 모델

- 6개 Guard(Upper/Lower/Rear/End/Left/Right)는 불투명 하우징 벽: 입사광을 `R`만큼 반사, `1−R`을 흡수.
- 반사는 specular/diffuse 비율을 가진 거친 면이다. 닫힌 캐비티에서 specular/diffuse 브랜치를 매 hit마다
  이분하면 지수 폭발하므로, **hit마다 lobe를 1회 샘플링**한다(파워는 그대로 유지 → 에너지 수지 정확).
- Guard에 부딪힌 광선은 종료되지 않고 계속 추적된다(재입사 가능).
- Guard는 기본 **OFF**로 생성되어 R1 기준 결과(REF-01~05, RC2 128 테스트)를 바꾸지 않는다. Tree 스위치로 ON/OFF.

### 실측 (10,000 rays preset이 아니라 2,000 rays — §4 제약 참조)

| | Guard OFF | Guard ON (R 85 %, diffuse 90 %) |
| --- | ---: | ---: |
| Top leakage | 0.01430 W | 0.03193 W |
| Bottom leakage | 0.00000 W | 0.00520 W |
| Side leakage | 4.90436 W | 2.62090 W |
| **총 광유출** | **4.91866 W** | **2.65803 W (−45.9 %)** |
| Guided (primary net) | 4.09479 W | 2.65122 W |
| Absorbed | 0.08027 W | 2.12811 W |
| Guard incident / reflected / absorbed | — | 10.831 / 9.207 / 1.625 W |
| Energy balance | 1.4e-12 % | 1.6e-12 % |

Guard R=0(완전 흡수): Guard reflected 0.00000 W, absorbed 3.98641 W, 총 광유출 0.00002 W, 수지 1.8e-12 %.
Top leakage가 증가하는 것은 Guard가 측면 유출을 상부 채널로 재분배하기 때문이며, **총 유출은 절반**이 된다.

### Impact Position Clipping (§11)

- 렌더 Segment는 실제 Impact 지점에서 끝난다. 탈출 광선의 무한 연장은 기본 미표시(`escapeRenderMode: 'impact'`).
- 충돌이 전혀 없는 광선만 Scene Bounding Box까지의 유한 구간 1개로 그린다(Impact가 존재하지 않음).
- Detector 관측과 계측 Cache는 탈출 경로까지 물리적으로 유지한다 → **렌더 클리핑과 물리 종료 분리**.
- 실측: 기본 모드 FREE_SPACE 106개(전부 "Impact 없는 광선"의 단일 구간), `'bounds'` 진단 모드 8,320개.
- 물리 결과는 두 모드에서 동일(top/side leakage, X-scan 합 1e-9 이내).

## 3. CP3 — Interactive Detector & Effective Serration

### Interactive Detector (§9)

- Detector는 CAD 형상과 무관한 Non-invasive Measurement Plane(기존 Detector 모델 유지).
- Viewport에서 Detector 면 또는 화살표 Gizmo를 잡고 Drag → 면의 법선축으로 이동, **Snap**(LGP 입광/출구, Shading edge, Guard 면, 0.4 mm).
- Drag 중에는 Cache Preview: `remeasureDetector()`가 저장된 Segment 경로를 새 평면과 교차시켜 Heatmap/Line Profile을 갱신한다.
  전체 Ray Tracing은 재실행하지 않는다. Drag 종료 시 Detector `position`/`autoPosition=false`가 프로젝트에 커밋되고,
  이후 Run이 전체 해석을 수행한다.
- 실측: 3,000 rays 기준 Primary net Live 4.08999 W = Cache 4.08999 W, 100개 위치 재계측 485 ms(4.9 ms/위치).

제약: Entrance Detector의 Fresnel 투과 파워는 Cache에 없어 Preview에서는 입사 파워로 근사한다(전체 Run이 정본).

### Effective Serration (§10)

- `serration` 블록: `enabled`, `referenceFullAngleDeg 60`, `targetFullAngleDeg 120`, `horizontalExpansion 2`,
  `preserveVertical`, `preservePower`.
- 적용 지점은 **평면 입광면의 투과 광선**: 수평각(θ, LED pitch 축)만 ×2, 수직각(φ) 유지, 투과 파워 불변 → 광파워 보존.
- 실측 단일 광선 θ=20°: OFF 13.27° → ON 26.54° (정확히 ×2). 수직 30°는 OFF/ON 동일.
- 300 rays 분포: 수평 |θ| p25 8.4→16.8°, p50 17.1→34.0°, p75 26.5→53.0°, p90 34.3→68.2°.
- 입광 투과 파워 OFF/ON 동일(4.36648 W), 에너지 수지 1.6e-12 % — 광파워 보존 확인.
- Mixing 변화(3,000 rays, 기본 배광 H/V 60°, U ≥ 0.5): Mixing distance **22.03 mm → 4.22 mm**,
  ROI-end uniformity **0.611 → 0.680** (U ≥ 0.6: 24.84 mm → 7.97 mm). 광확산 확장으로 혼합이 빨라진다.
- LGP 입광면이 `serration`/`lenticular` Physical CAD Surface이면 등가 모델은 자동 OFF(이중 계산 금지, UI에 사유 표시).

## 4. 검증

```
npx tsc --noEmit
npx vitest run            # 12 files, 168 tests (기존 133 + CP1~CP3 35)
npm run build             # dist 851 kB + cad.worker + 22.9 MB WASM 별도 자산
python3 scripts/r2-cp1-3-smoke.py   # Chromium /PKPilot0022/ 서브패스 13/13
npx vite-node scripts/r2-cp2-cp3-report.ts   # 위 실측 수치 재현
```

추가 테스트:

| 파일 | 보호하는 것 |
| --- | --- |
| `tests/r2-cp1-parts.test.ts` | Part 속성/인스턴스, 1.1.0 마이그레이션, Revision 동기화, CRUD, legacy mirror |
| `tests/r2-cp1-brep.test.ts` | 실제 WASM에서 build 1회/reuse, 변경 Part만 rebuild, mesh bbox, STEP write 0 |
| `tests/r2-cp2-guards-clipping.test.ts` | Guard 유출/흡수/R=0, 계속 추적, Impact 클리핑, 렌더/물리 분리 |
| `tests/r2-cp3-detector-serration.test.ts` | ×2 수평 확장·수직 유지·파워 보존, Physical surface 차단, Cache 재계측 일치, Snap |

## 5. 확인된 제약 / 미해결

1. **Guard ON의 연산 비용**: 닫힌 6면 캐비티라 광선이 수백 Segment까지 왕복한다. 2,000 rays ≈ 4–5 s,
   10,000 rays에서는 수십 초가 걸린다(메모리도 커짐). Guard 기본 OFF·`bufferStride` 렌더 상한으로 완화했지만,
   PoC 이후에는 Guard 다중반사 전용 종료 조건(예: Guard hit 상한) 또는 Importance Sampling이 필요하다.
2. **Entrance Detector Cache Preview 근사**(위 CP3).
3. **Physical Serration CAD Surface**: 등가 모델 차단 규칙과 `surface` 속성만 구현. 실제 Serration STEP의
   Normal 기반 굴절/반사는 CP4 Import 이후 과제다. Tessellation/Ray Sampling 해상도 의존성은 변하지 않는다.
4. **STEP Import/Export/Replace, Assembly 분해, Optical Role 매핑, Hybrid Mesh/BVH**는 CP4·CP5 (이번 범위 밖).
   `STEPCAFControl_Reader` 부재(CP0 §4)도 그대로다.
5. **Detector Drag의 포인터 자동화 검증은 없음**: Cache 재계측·Snap·성능은 단위 테스트로, Drag 핸들러 배선은
   코드 경로로 확인했으나 실제 마우스 Drag는 브라우저 자동화에 포함하지 않았다.
6. Guard의 `Guard incident`는 hit마다 누적되는 진단값으로 에너지 버킷이 아니다(에너지 수지는 absorbed/leakage로 닫힌다).
