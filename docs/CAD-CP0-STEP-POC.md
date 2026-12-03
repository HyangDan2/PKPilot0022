# WO-R2-POC-CAD / CP0 — CAD Kernel STEP Read/Write PoC

**판정: PASS** — Node(Vitest) 11/11 체크, Chromium(Worker + `/PKPilot0022/` 서브패스) 8/8 체크(내부 CP0 11항목 포함) 통과.
브랜치 `feat/r2-poc-cad` (base `main` @ `284956e`).

| 항목 | 결과 |
| --- | --- |
| 채택 커널 | `replicad-opencascadejs@1.2.1` (Opencascade.js custom build, OCCT 8.0 — STEP 헤더 `Open CASCADE STEP processor 8.0`로 확인) |
| 라이선스 | **LGPL-2.1-only** (OCCT/래퍼 동일) |
| WASM | `replicad_single.wasm` **22,942,327 B (21.9 MiB)**, SHA-256 `a9335919fa64bfeaee3e241d3139ad134022682429c6688e20d8ca12093d33d9` |
| JS glue | `replicad_single.js` 60,483 B (single-threaded build) |
| STEP 쓰기 | **AP242** (`AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF`), 실패 시 AP214 폴백 코드 경로 포함 |
| Round-trip | solids 3 → 3, faces 18 → 18, Bounding Box 최대 편차 **0 mm** (허용 1e-4 mm) |
| `npm run build` | 성공 (`tsc --noEmit` + `vite build`, 기존 앱 번들 814 kB 그대로 — 커널은 앱 번들에 미포함) |
| 전체 테스트 | 133/133 통과 (기존 128 + CP0 5) |

## 1. 후보 비교 (§1)

| 패키지 | 버전 | WASM 크기 | STEP Reader/Writer | 판정 |
| --- | --- | ---: | --- | --- |
| `replicad-opencascadejs` | 1.2.1 | 22,942,327 B (single) / 22,475,349 B (multi) | 둘 다 있음 (+ XCAF Writer) | **채택** |
| `opencascade.js` | 1.1.1 | 65,864,037 B | 둘 다 있음 (전체 바인딩) | 탈락: 3배 페이로드, ESM 에셋 import 없음(수동 `locateFile`), v1 API |
| `opencascade.js` | 2.0.0-beta.b5ff984 | 50,305,130 B | 둘 다 있음 (+ XCAF Reader) | 탈락: beta, 채택안 대비 +27 MB |
| `occt-import-js` | 0.0.23 | unpacked 11.6 MB | **import-only** | CP0 요구 위반으로 단독 채택 불가 |

채택 근거: 필요한 바인딩(B-Rep 생성/변형, 메시, STEP R/W)이 모두 있고, 페이로드가 후보 중 최소이며,
`import wasm from '.../wasm?url'` 형태로 Vite가 에셋 URL을 그대로 넘겨주는 ESM 구조라
`Zero Backend · Zero CDN · 서브패스 배포`에 그대로 맞는다.

멀티스레드 빌드(`replicad_multi.wasm`)는 `SharedArrayBuffer` → COOP/COEP 헤더가 필요한데
GitHub Pages는 응답 헤더를 지정할 수 없으므로 **single-threaded 빌드를 사용**한다.

OCCT 버전은 패키지 메타데이터에 없고, 산출 STEP 헤더의 `Open CASCADE STEP processor 8.0`으로 확인했다
(빌드 툴체인 `ghcr.io/taucad/opencascade.js:3.1.0`).

## 2. PoC 시나리오와 실측 (§2, §14)

시나리오(mm): ① 박스 30×20×10 ② 12×8 사각 프로파일 wire → face → `MakePrism` dz 6 ③ +40 mm X 이동,
+Z 30° 회전 ④ 세 솔리드 Compound ⑤ 메시 ⑥ AP242 STEP 쓰기 ⑦ 다시 읽기.

| 단계 | Node (vite-node) | Chromium Worker |
| --- | ---: | ---: |
| 커널 로드 (`initOpenCascade`) | 249 ms | 268 ms (로컬 HTTP) |
| B-Rep 생성·변형·열거 | 31 ms | 동일 로직 |
| 메시 (`BRepMesh_IncrementalMesh`) | 46 ms | — |
| STEP 쓰기 (48,700 B, 1,079 entities) | 141~148 ms | ~82 ms |
| STEP 읽기 | 235 ms | ~318 ms |
| XCAF 명명 어셈블리 쓰기 (30,321 B) | 48 ms | — |

Body/Face/정점: solids 3 · shells 3 · faces 18 · edges 72 · vertices 144.
Bounding Box: min `(-10, 0, 0)` / max `(52, 32.320508, 10)` — 회전 30° 포함 기대값과 편차 2e-7 mm.
메시: 18/18 면, 삼각형 36, 정점 72 (박스 계열 6면 × 2삼각형).
Round-trip: solids/faces 동일, bbox 최대 편차 0 mm, `FILE_SCHEMA` = AP242 확인.

### 재현

```bash
npm install
npx vitest run tests/cad-step-poc.test.ts        # Node 실측 (11 체크)
npx vite-node scripts/cad-cp0-report.ts          # 전체 리포트 JSON
npx vite build --config scripts/cad-verify/vite.config.ts   # 검증용 정적 번들(dist-cad/)
python3 scripts/cad-verify.py                    # Chromium + /PKPilot0022/ 서브패스 8 체크
```

브라우저 검증 결과: WASM `200 (22,942,327 B, magic 0061736d)`, worker 청크 별도 파일,
**외부 도메인 요청 0건 · 4xx/5xx 0건 · 콘솔 오류 0건**, CP0 11개 체크 전부 PASS.

## 3. 추가된 파일

| 경로 | 역할 |
| --- | --- |
| `src/engine/cad/occt.ts` | 커널 로더 (`locateFile` 고정) + `OcctApi` 타입 |
| `src/engine/cad/cp0.ts` | CP0 시나리오·측정·STEP R/W·XCAF 쓰기·리포트 (React/DOM 무관) |
| `src/worker/cad.worker.ts` | 모듈 워커: WASM 로드 후 CP0 실행, 리포트 반환 |
| `src/engine/cad/cadWorkerClient.ts` | 메인 스레드 핸들(타임아웃·stage 콜백) — CP1에서 CAD 워크스페이스가 사용 |
| `tests/cad-step-poc.test.ts` | Node 실측 5 테스트 |
| `scripts/cad-cp0-report.ts` | 리포트 JSON 덤프 |
| `scripts/cad-verify/{index.html,vite.config.ts}`, `scripts/cad-verify.py` | 정적 서브패스 + Chromium 검증 하네스(제품 UI 아님) |

앱 셸은 건드리지 않았다. 커널은 앱 번들에 포함되지 않으며(위 814 kB 유지), CP1에서 CAD 워크스페이스가
열릴 때만 워커로 로드해야 한다.

## 4. CP1~CP6에 넘기는 제약 (§13 — 확인된 것만)

1. **`write.step.schema`는 writer 생성 이후에만 적용된다.** STEP 리소스가 첫 `STEPControl_Writer`
   생성 시 로드되므로, 그 전에 `Interface_Static.SetIVal`를 호출하면 `false`를 반환하고 기본값(AP214)으로
   써진다. 실측: writer-first → `true`/AP242, static-first → `false`/AP214. `writeStep()`이 이 순서를 고정한다.
2. **`STEPControl_Writer.Write()`는 cwd 기준 상대 경로만 받는다.** `/out.step`처럼 절대 경로를 주면
   `IFSelect_RetVoid`로 조용히 실패한다(파일이 생기지 않음). `FS.writeFile('/name')` + `Write('name')` 조합을 쓴다.
3. **스키마 코드**: `5` = AP242, `1` = AP214(`AUTOMOTIVE_DESIGN_CC2`), `3` = AP203(`CONFIG_CONTROL_DESIGN`),
   `2`/`4`/`6` = AP214 계열. `FILE_SCHEMA`로 실제 결과를 검증하는 코드가 필요하다.
4. **Compound에는 이름·색이 없다.** 명명 파트는 XCAF 경로(`STEPCAFControl_Writer`)로 써야 하며 쓰기는 성공한다
   (`PRODUCT('LGP_PLATE', ...)`, AP242). 그러나 이 빌드에는 **`STEPCAFControl_Reader`가 없어** 이름/색을
   다시 읽어올 수 없다 → CP2에서 어셈블리 메타데이터 round-trip이 필요하면 커스텀 빌드가 필수다.
5. **enum 접근 방식**: 이 빌드는 `oc.TopAbs_ShapeEnum.TopAbs_FACE`처럼 그룹 객체로 노출한다.
   `oc.TopAbs_FACE`는 `undefined`이며, 그대로 넘기면 explorer가 조용히 0개를 센다(초기 오진 원인).
6. **메시 파라미터**: `BRepMesh_IncrementalMesh(shape, linearDeflection, isRelative, angularDeflection, isParallel)`
   + `BRep_Tool.Triangulation(face, location, meshPurpose=0)`. face별 location 변환이 필요하다.
7. **페이로드 22.9 MB**: 첫 로드 비용이 크므로 (a) 워커에서만, (b) CAD 진입 시점에, (c) 해시된 불변 에셋
   캐시를 전제로 설계해야 한다. Pages 한도(사이트 1 GB · 파일 100 MB)는 충족.
8. **LGPL-2.1-only 의무**: WASM을 별도 교체 가능 파일로 배포(현재 그대로)하고, 대응 소스(opencascade.js/OCCT)를
   제공해야 한다. 앱 번들에 wasm을 인라인하거나 난독화하면 안 된다.
9. **Vite**: `?url` import + `locateFile` 고정이 필수. 빌드 시 `Module "node:module" has been externalized`
   경고는 Node 분기(브라우저에서 미실행)에 대한 것으로 무해하다.
10. **성능 기준선**: 3솔리드 기준 STEP 쓰기 82~141 ms / 읽기 235~318 ms, 커널 로드 249~268 ms(로컬).
    CP3 이상에서 파트 수가 늘면 읽기가 지배적이므로 워커 내 비동기 + 진행률이 필요하다.

## 5. 하지 않은 것

- 앱 셸/워크스페이스 UI 연결(§16 Lean PoC — CP1 범위).
- 어셈블리 메타데이터 읽기(XCAF Reader 미제공), 다중 스레드 빌드(COOP/COEP 불가).
- 실제 GitHub Pages 배포 반영(현 `main` 배포 번들 무변경).
