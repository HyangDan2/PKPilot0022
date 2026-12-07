# WO-R2-POC-CAD / CP4~CP6 — STEP Exchange · Hybrid GEISLI · `.luminea.zip`

**판정: PASS** — `npx tsc --noEmit` · `npx vitest run` **186/186** · `npm run build` ·
§15 1~11단계 `npx vite-node scripts/r2-cp4-cp6-acceptance.ts` · 12단계 `/PKPilot0022/` Chromium **16/16**.
브랜치 `feat/r2-poc-cad` (base CP3 `1ac4816`). 커밋 작성자 `HD2 <chunxiang2022@gmail.com>`.

실측 원본은 `docs/r2-cp4-cp6-acceptance.json`, 브라우저 증거는 `scripts/r2-cp4-6-artifacts/`.

| 항목 | 결과 |
| --- | --- |
| 스키마 | **1.3.0** (`cadSources` 추가, 1.0.0~1.2.0 자동 마이그레이션 + STEP 원본 없는 Imported Part 경고) |
| STEP Export (전체 Assembly) | AP242 · **203,334 B** · Part **13** · **135–275 ms** (LED instance template 제외) |
| STEP Import | Body **13** (root 13, PRODUCT 13) · Face 78 · 삼각형 156 · **650–676 ms** (hash 56–116 / read 118–267 / split 208–261 / mesh 93–120) |
| Native ↔ Round-trip 치수 | 최대 오차 **0 mm** (13 Part 전부) |
| Native ↔ Round-trip 광학 | 결합광 **Δ0 W**, 누설 **Δ1e-5 W**, 흡수 **Δ8.2e-5 W**, 에너지 수지 **1.5e-14** |
| 외부 STEP LGP 교체 (40×30×2) | 6 faces · 12 triangles · 결합광 native 대비 **0 %** · 수지 **1.6e-14** · **391 ms** |
| Guard ON/OFF (Imported LGP, 500 rays) | 총 광유출 **4.918 W → 2.003 W (−59.27 %)**, 수지 **1.3e-14** |
| Serration ON/OFF (Imported LGP, 3,000 rays) | 수평 p50 **17.1° → 34.2°**, p75 **26.7° → 53.5°**, 입광 파워 동일 (4.3607 W) |
| Mixing (U ≥ 0.5) | **22.03 → 4.22 mm**, ROI-end Uniformity **0.611 → 0.680** (U ≥ 0.6: 24.84 → 7.97 mm) |
| Detector 위치별 광량 | X=2/10/15/20/28 mm → **4.0946 / 4.0732 / 4.0598 / 4.0465 / 4.0253 W**, **4.6 ms/위치**, 재추적 0 |
| 앱 번들 | **882.12 kB** (gzip 248.33 · CP3 851 kB + 31 kB) · cad.worker 84.85 kB · WASM 22.9 MB 별도 · build 4.22 s |

## 1. CP4 — STEP Part / Assembly Import & Export (§4, §5, §6)

### 모델·스키마 (1.3.0)

- `PartConfig.cad: CadShapeRef` — `hash`(STEP 원문 identity), `bodyId`, `faces`, `bboxMm`, `sourceUnit`,
  **`faceMapping: 'preserved' | 'unavailable'`**.
- `PartConfig.faceRoles[]` — Face별 Optical Role과 Physical Surface 모델.
- `PartConfig.emitters[]` — LED Emitter Face의 발광 위치·면적·방향·파워·반각.
- `ProjectFile.cadSources[]` — Import한 STEP 원문(해시·파일명·단위·스키마·Body 수).
  앱을 다시 열어도 이 원문으로 B-Rep을 재해석하므로 Export는 항상 실제 CAD B-Rep를 쓴다.

### Import (§5)

`STEPControl_Reader`(이 빌드에 `STEPCAFControl_Reader` 없음)로 root를 transfer하고, **root마다 Solid(없으면
Shell) 단위로 분리**한다. 복수 부품 STEP이 하나의 Mesh로 합쳐지지 않는다. 이름·단위·조립 구조는 STEP 교환문
자체를 스캔해 보완한다(`src/engine/cad/stepText.ts`):

- `PRODUCT` 이름 (root 순서와 1:1로 매핑, 개수가 다르면 `Root N`).
- 선언 단위 (`SI_UNIT(.MILLI.,.METRE.)` → mm 등). 커널이 이미 mm로 변환하므로 **이중 스케일하지 않고**
  파일 단위를 표시만 한다 — 30 mm 파일을 `SI_UNIT($,.METRE.)`로 바꾸면 커널은 30,000 mm로 읽는다(회귀 테스트).
- `NEXT_ASSEMBLY_USAGE_OCCURRENCE` + `ITEM_DEFINED_TRANSFORMATION` + `AXIS2_PLACEMENT_3D`로 조립
  hierarchy/변환을 best-effort 복원. OCCT가 이미 world placement를 적용한 형상을 주므로 **형상 배치에는
  쓰지 않고 이름/hierarchy 보고에만** 쓴다. 중첩 조립 STEP으로는 아직 검증하지 않았다(한계 §7-2).

두 모드:

| 모드 | 동작 |
| --- | --- |
| **Import as New Part** | Body마다 독립 Part 생성(`kind: imported`), ID는 `part-step-<seq>-<n>`. **Optical Role은 비워 둔다** → 지정 전까지 시뮬레이션 제외. 같은 해시·bodyId가 이미 있으면 재사용. |
| **Replace Existing Part** | 대상 Part의 **ID·Optical Role·Property를 유지**하고 geometry만 교체(`replacePartGeometryWithCad`). 치수·위치·단위·좌표계 변경을 보고서에 남긴다. Face Mapping이 보존되지 않으면(다른 STEP identity) **Face Role/발광 Face를 자동 승계하지 않고 비운 뒤 재지정을 요구**한다. |

LGP를 교체하면 LGP 캐비티 프레임(입광면 X=0, 중심 Z=0)으로 정규화하고 `geometry.lgp`를 새 bbox로 갱신한다
(치수 변경은 보고). 그 외 Part는 STEP이 지정한 배치(body centre)를 그대로 쓴다.

### Export (§6)

- `mode: 'selected'` + `partIds` — 선택 1개 또는 복수, `mode: 'assembly'` — 전체.
- **항상 `STEPCAFControl_Writer` named assembly**로 써서 PRODUCT 이름을 보존한다(1개 Part도 동일).
- AP242 우선, `schema: 'AP214'` 지정 가능. 렌더링 Mesh가 아니라 커널 B-Rep/캐시된 실제 형상을 쓴다.
- Export에서 제외: Virtual Detector(측정면은 CAD가 아님)와 LED instance template(`part-led-array`,
  형상은 개별 LED Part가 보유). 제외 사유를 결과에 남긴다.

## 2. CP5 — Optical Object Assignment & GEISLI Hybrid Intersection (§7, §8, §10)

### Optical Object Assignment (§7)

- Body 역할: `dielectric` / `reflector` / `absorber` / `guard` / `led-emitter` / `non-optical`.
- Face override: `part.faceRoles[]`로 Body 역할을 Face 단위로 덮어쓴다. 비광학 Face는 BVH hit에서 제외.
- **미할당 Body는 절대 임의의 n/R로 해석하지 않는다** — `buildHybridBodies`가 `excluded`로 분리하고,
  Object Tree·Drawer·상태바에 "광학 미할당 (제외)"로 표시한다.
- LED Emitter: Face 지정 시 면적·법선으로 발광 patch를 만들고 방향/파워/반각을 편집할 수 있다.
  Emission Plan은 LED 배열 광량과 emitter 광량 비율로 ray budget을 나누고, emitter 광량 합만큼 총 광량이 는다.
- Dielectric은 닫힌 Solid와 올바른 Surface Normal을 요구한다. Normal은 B-Rep Face orientation
  (`TopAbs_REVERSED`)으로 보정한다. 다른 유전체 안에 다시 들어가는 등 **경계가 모호하면 정상 처리를
  추측하지 않고 흡수로 장부 처리**한다.

### Hybrid Mesh/BVH (§8)

- `TriangleBvh`: median split, leaf ≤ 8 삼각형, flat node array, slab + Möller–Trumbore. Part/Revision
  캐시. 30×30×1.5 LGP = 12 삼각형 → node 3 / build 0.20 ms.
- 분석 Surface(Native)와 BVH(Imported)를 **거리로 비교해 가장 가까운 유효 Impact**를 쓴다.
- Imported에서도 Fresnel 반사/굴절, TIR, 정반사/확산 반사, Beer–Lambert 흡수, 재입사, Detector crossing이
  동작한다(3,000 rays serration 실험에서 native CP3 수치와 동일).
- Imported LGP의 입광면은 **−X 면 중 최소 X Face**로 자동 식별해 결합(첫 입사/재입사) 장부를 그 면에서만
  기록한다. (초기 구현에서 모든 면 진입을 입사로 세어 결합광이 0.3 % 부풀던 문제를 실측으로 잡았다.)
- `SURFACE_ID`는 동적 `1000 + slot`을 쓰고 Ray Inspector 라벨은 Part 이름 + CAD face id다.

### Serration Compatibility (§10)

- 평면 Face + 등가 Serration은 Native와 동일하게 수평각 ×2, 수직 유지, 파워 보존으로 적용된다
  (p50 17.09° → 34.16°, 입광 파워 4.360726 W 동일).
- Face가 `serration`/`lenticular` Physical Surface로 지정되면 등가 모델은 **자동 OFF**되고 사유를 표시한다
  (`effectiveSerration`). 중복 계산 없음.
- Tessellation/Ray sampling 해상도 의존성은 그대로다: BVH는 삼각형 근사이므로 곡면/사면체 형상은
  deflection(0.2 mm)에 따라 결과가 달라질 수 있다.

## 3. CP6 — `.luminea.zip` & §15 Mandatory PoC Acceptance (§12, §15)

### `.luminea.zip` (§12)

ZIP은 직접 구현한 STORE 컨테이너(CRC-32, 결정적)이며 읽기는 STORE/DEFLATE를 모두 지원한다. 외부 CDN·서버 없음.

| 파일 | 내용 |
| --- | --- |
| `project.json` | 스키마 1.3.0 전체(부품 구조·광학 Role/Property·Face Role·Emitter·시뮬레이션 설정·cadSources) |
| `assembly.step` | 전체 Assembly CAD B-Rep (AP242) |
| `manifest.json` | Part ID ↔ CAD Body 매핑, STEP hash/bytes/body 수, 파일 목록, checks |
| `distributions/*.csv` | Custom LED 배광 데이터 |

Import 시 `manifest`의 매핑과 `project.json`을 대조해 bodyId/hash 불일치·누락을 **경고로 보고**하고,
스키마 마이그레이션을 거친다. STEP 단독 Import는 광학 속성을 새로 지정하고, `.luminea.zip`은 부품 구조·
광학 속성·Simulation Configuration을 함께 복원한다(브라우저 E2E 16/16).

### §15 실증 (1~11단계, `scripts/r2-cp4-cp6-acceptance.ts`)

| 단계 | 실측 |
| --- | --- |
| 1 Native 생성 | Part 14 (LGP·LED Array·LED 5·Reflector·Guard 6), 2,000 rays 59,778 seg / 328 ms |
| 2 Assembly STEP Export | AP242 203,334 B / Part 13 / 135 ms |
| 3 STEP Re-import | Body 13, Face 78, 단위 mm, 치수 최대 오차 0 mm, 650 ms |
| 4 Optical Role 재지정 | Body 13 → LGP dielectric, Reflector reflector 지정 (나머지는 미할당 제외) |
| 5 Ray Tracing | Imported LGP + Reflector, 59,552 seg / 845 ms, 수지 1.5e-14 |
| 6 Native vs Round-trip | 결합광 Δ0 W (0 %), 누설 Δ1e-5 W, 흡수 Δ8.2e-5 W |
| 7 LGP 외부 STEP 교체 | 40×30×2 mm, geometry.lgp 갱신, Face Mapping 보존 불가 보고 |
| 8 재추적 | 결합광 4.366177 W (native 0 % 차), 수지 1.6e-14, 391 ms |
| 9 Guard ON/OFF | 총 광유출 **4.918 → 2.003 W (−59.27 %)**, Guard 흡수 2.41 W, 수지 1.3e-14 |
| 10 Serration ON/OFF | p50 17.1→34.2°, Mixing 22.03→4.22 mm, Uniformity 0.611→0.680, 파워 보존 |
| 11 Detector Drag | 5개 위치 net 4.0946→4.0253 W, 4.6 ms/위치, 재추적 0 |

12단계(Production Build + `/PKPilot0022/` Subpath Headless Chromium) — `scripts/r2-cp4-6-smoke.py` **16/16**:
서브패스 부팅, Assembly STEP Export 다운로드(PRODUCT 이름·AP242), `.luminea.zip`(project.json +
assembly.step + manifest checks), STEP 신규 Import(13 Body → 27 Parts, 미할당 경고), LGP STEP Replace,
**Imported LGP로 Distribution Run (브라우저 10,000 rays / 296,430 seg / Guided 4.092 W)**, `.luminea.zip`
재Import, 외부 요청 0, 콘솔 오류 0.

## 4. 검증

```
npx tsc --noEmit
npx vitest run                          # 15 files, 186 tests (CP1~CP3 168 + CP4 8 + CP5 6 + CP6 4)
npm run build                           # dist 882.12 kB + cad.worker 84.85 kB + 22.9 MB WASM
npx vite-node scripts/r2-cp4-cp6-acceptance.ts
python3 scripts/r2-cp4-6-smoke.py       # Chromium /PKPilot0022/ 16/16
```

| 테스트 | 보호하는 것 |
| --- | --- |
| `tests/r2-cp4-step.test.ts` | Assembly split·이름/단위·다중 Solid·단일 Part Export·단위 1회 변환·Import 적용·Face Mapping·LGP 좌표 정규화 |
| `tests/r2-cp5-hybrid.test.ts` | BVH 정확도·Native 동등성·미할당 제외·Face absorber·Serration 충돌·Emitter 광량 배분 |
| `tests/r2-cp6-project-zip.test.ts` | ZIP CRC/엔트리·archive round-trip·Part↔Body 매핑·불일치 경고 |

## 5. 성능

| 작업 | 시간 |
| --- | --- |
| STEP Assembly Export (13 Part) | 135–275 ms |
| STEP Import (13 Body, 메시 포함) | 650–676 ms (hash 56–116 / read 118–267 / split 208–261 / mesh 93–120) |
| BVH build (12-tri body) | 0.20 ms (node 3) |
| Native 2,000 rays | 302–328 ms |
| Imported LGP+Reflector 2,000 rays | 845–985 ms (BVH overhead ×2.6–3.0) |
| Imported Guard 6면, 500 rays | 19.2 s (세그먼트 1.2 M — CP2와 동일한 닫힌 캐비티 비용) |
| 브라우저 10,000 rays (Imported LGP) | 1,270–1,672 ms / 296,430 seg |

## 6. 확인된 제약 / 미해결

1. **`STEPCAFControl_Reader` 부재** — 이름은 PRODUCT 순서, 조립 변환은 교환문 파싱(best effort)으로만
   복원한다. 중첩 조립/인스턴스 참조 STEP은 실측하지 않았다. 자체 Export는 flat + transformed B-Rep이라
   왕복이 정확하다.
2. **Face Mapping은 다른 STEP identity 사이에서 보존되지 않는다** — 의도된 동작이며, 자동 승계 대신
   재지정을 요구한다. 같은 파일(hash+bodyId)을 다시 Replace하면 Face Role을 유지한다.
3. **Guard Part의 B-Rep은 CP2 광학 평면에 중심을 둔 0.5 mm 벽**이다. STEP 왕복 시 내면이 0.25 mm
   캐비티 쪽으로 이동해 Guard ON 수치가 달라진다(4.918→2.003 W는 그 기하 기준). CP2 광학 모델과 B-Rep의
   이 불일치는 이번 범위에서 고치지 않고 보고한다.
4. **닫힌 Cavity의 Guard 다중반사 비용** — Imported Guard 6면 500 rays 19.2 s. Poisson/Importance
   Sampling 또는 Guard hit 상한이 PoC 이후 과제다.
5. **Imported LED Emitter의 방향은 자유 벡터**이며, 발광 Face 형상은 면적을 등가 사각 patch로 근사한다.
6. **BVH는 Tessellation 근사** — 곡면은 deflection 0.2 mm에 의존한다.
7. **Nested dielectric 경계는 모호하면 흡수**로 장부 처리하고 정상(normal)을 추정하지 않는다.
8. **`project.json`에 STEP 원문이 포함**되어 파일이 커진다(203 kB STEP + JSON). `.luminea.zip`은 STORE
   (무압축) 컨테이너이며, 대형 STEP에서는 압축 저장이 필요하다.
9. **Detector Drag Cache**는 Entrance Detector의 Fresnel 투과 파워를 근사한다(CP3와 동일, 전체 Run이 정본).
10. **UI 다중 선택 Export**는 "표시 중인 Part" 단위로 제공한다(Tree에 다중 선택은 아직 없음).
