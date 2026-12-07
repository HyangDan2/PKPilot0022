# LUMINÉA Project JSON — Schema 1.3.0 (RC2 + R2 CAD CP1~CP6)

프로젝트 파일은 Geometry · Material · Source · Reflector · Shading · Simulation · Analysis의 단일
정본(single source of truth)입니다. 물리 엔진과 3D 뷰포트가 **같은 객체**를 참조합니다.

- `schemaVersion`은 필수이며 현재 지원 버전은 `1.0.0`(RC1), `1.1.0`(RC2), `1.2.0`(R2 CAD CP1~CP3), `1.3.0`(R2 CAD CP4~CP6)입니다.
- 스키마는 append-only로 진화합니다. 필드명과 Surface ID는 변경하지 않습니다.
- RC1 파일은 Import 시 RC2로 자동 마이그레이션되며, RC1 필드는 파일에 그대로 남습니다(§RC2 마이그레이션).
- 파일 확장자: `.json` (UI: 프로젝트 → 프로젝트 JSON 저장/불러오기)
- Import 시 `validateProject()`가 범위·필수 필드를 검사하고, 실패하면 데모 기준값으로 안전 복구합니다.

---

## 필드 정의

### `metadata`
| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | 프로젝트 식별자 |
| `name` | string | 표시 이름 |
| `description` | string | 설명 |
| `author` | string | 작성자 |
| `createdAt` / `modifiedAt` | ISO string | 생성/수정 시각 |
| `app` | string | `LUMINÉA R1.0.0` |
| `engine` | string | `GEISLI Engine v1.0` |

### `geometry.lgp`
| 필드 | 단위 | 기본값 | 범위 |
| --- | --- | --- | --- |
| `length` | mm | 30 | > 0 |
| `width` | mm | 30 | > 0 |
| `thickness` | mm | 1.5 | > 0 |

### `materials.lgp`
| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `id` | `pmma` | `pmma` · `pc` · `glass` · `air` · `custom` |
| `name` | `PMMA` | 표시 이름 |
| `refractiveIndex` | 1.49 | ≥ 1.0 |
| `absorptionCoefficient` | 0.0005 | 1/mm, ≥ 0 |

### `lightSources[]`
| 필드 | 단위 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `count` | 개 | 5 | 정수 ≥ 1 |
| `pitch` | mm | 5 | LED 중심 간격 |
| `emittingWidth` | mm | 2 | 발광면 Y 폭 |
| `emittingHeight` | mm | 1 | 발광면 Z 높이 |
| `gap` | mm | 0.2 | LED–LGP 공기 간격 |
| `offsetX` / `offsetY` / `offsetZ` | mm | 0 | 배열 이동 |
| `horizontalTiltDeg` / `verticalTiltDeg` | deg | 0 | Z축 / Y축 틸트 |
| `powerPerLed` | W | 1 | LED 1개당 상대 광속 |
| `sourceType` | enum | `rectangular` | `point` · `rectangular` |
| `distribution.kind` | enum | `lambertian` | `lambertian` · `generalized-lambertian` · `uniform` · `custom` |
| `distribution.horizontalHalfAngleDeg` | deg | 60 | RC2 · 수평(Pitch, θ) 반치각 (0, 90] |
| `distribution.verticalHalfAngleDeg` | deg | 60 | RC2 · 수직(두께, φ) 반치각, H와 독립 (0, 90] |
| `distribution.horizontalCutoffDeg` | deg | 90 | RC2 · 수평 하드 컷오프 (0, 90] |
| `distribution.verticalCutoffDeg` | deg | 90 | RC2 · 수직 하드 컷오프 (0, 90] |
| `distribution.halfIntensityAngleDeg` | deg | 60 | **RC1 legacy** — 마이그레이션 입력으로만 사용 |
| `distribution.cutoffAngleDeg` | deg | 90 | **RC1 legacy** — 마이그레이션 입력으로만 사용 |
| `distribution.axis` | enum | `both` | **RC1 legacy** — `horizontal` · `vertical` · `both` |
| `distribution.custom[]` | — | [] | `{thetaDeg, phiDeg, relativeIntensity}` |
| `distribution.customName` | string? | — | CSV 파일명 |

### `reflectors[]`
| 필드 | 단위 | 기본값 |
| --- | --- | --- |
| `enabled` | bool | true |
| `length` (X) / `width` (Y) | mm | 30 / 30 |
| `airGap` | mm | 0.05 |
| `extension` | mm | 0 (LED 방향 −X 연장) |
| `reflectance` | 0–1 | 0.98 |
| `specularRatio` | 0–1 | 0.9 (나머지는 Lambertian) |

### `shading`
| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `length` | 2 | 입광면 기준 차폐 길이 (mm) |
| `mode` | `reference` | `reference`(광선 무영향) · `absorbing`(A 흡수, 1−A 내부 반사, T=0) · `reflecting`(R 반사, 1−R 흡수, T=0) |
| `absorptance` | 1 | Absorbing 모드 흡수율 (0–1) |
| `reflectance` | 0 | Reflecting 모드 반사율 (0–1) |

### `detectors[]` *(P3 예약)*
현재는 빈 배열입니다. 하위 호환을 위해 슬롯을 유지합니다.

### `simulation`
| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `rayCount` | 10000 | 연산 광선 수 |
| `randomSeed` | 20261202 | 재현성 Seed |
| `maxBounces` | 128 | 최대 상호작용 횟수 |
| `minPowerFraction` | 1e-6 | 초기 파워 대비 branch 임계 |
| `minPowerAbs` | 1e-9 | 절대 파워 임계 (W) |
| `bulkAbsorption` | true | Beer–Lambert 적용 여부 |

### `analysis`
| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `roiStartX` / `roiEndX` | 2 / 30 | 평가 ROI (mm) |
| `uniformityThreshold` | 0.9 | Mixing Distance 기준 (P5) |

---

## Default Demo Project (schema 1.0.0)

```json
{
  "schemaVersion": "1.0.0",
  "metadata": {
    "id": "demo-bluelightguide",
    "name": "Default Demo — Edge-lit BLU",
    "description": "Synthetic edge-lit BLU demo: 30 × 30 × 1.5 mm PMMA light guide, five 2 × 1 mm LEDs at 5 mm pitch, 98 % reflector.",
    "author": "HD2Lab",
    "createdAt": "2026-12-02T00:00:00.000Z",
    "modifiedAt": "2026-12-02T00:00:00.000Z",
    "app": "LUMINÉA R1.0.0",
    "engine": "GEISLI Engine v1.0"
  },
  "geometry": { "lgp": { "length": 30, "width": 30, "thickness": 1.5 } },
  "materials": {
    "lgp": { "id": "pmma", "name": "PMMA", "refractiveIndex": 1.49, "absorptionCoefficient": 0.0005 }
  },
  "lightSources": [
    {
      "id": "led-array-1",
      "name": "LED Array 1",
      "count": 5,
      "pitch": 5,
      "emittingWidth": 2,
      "emittingHeight": 1,
      "gap": 0.2,
      "offsetX": 0,
      "offsetY": 0,
      "offsetZ": 0,
      "horizontalTiltDeg": 0,
      "verticalTiltDeg": 0,
      "powerPerLed": 1,
      "sourceType": "rectangular",
      "distribution": {
        "kind": "lambertian",
        "halfIntensityAngleDeg": 60,
        "cutoffAngleDeg": 90,
        "axis": "both",
        "custom": []
      }
    }
  ],
  "reflectors": [
    {
      "enabled": true,
      "length": 30,
      "width": 30,
      "airGap": 0.05,
      "extension": 0,
      "reflectance": 0.98,
      "specularRatio": 0.9
    }
  ],
  "shading": { "length": 2, "mode": "reference", "absorptance": 1 },
  "detectors": [],
  "simulation": {
    "rayCount": 10000,
    "randomSeed": 20261202,
    "maxBounces": 128,
    "minPowerFraction": 0.000001,
    "minPowerAbs": 1e-9,
    "bulkAbsorption": true
  },
  "analysis": { "roiStartX": 2, "roiEndX": 30, "uniformityThreshold": 0.9 },
  "savedCases": []
}
```

---

## LED Distribution CSV

```csv
theta_deg,phi_deg,relative_intensity
0,0,1.0
10,0,0.95
20,0,0.87
```

- 헤더는 필수이며 정확히 `theta_deg,phi_deg,relative_intensity` 여야 합니다.
- theta는 −180…180, phi는 −90…90 범위입니다. 범위를 벗어난 행은 경고로 보고됩니다.
- 동일 `(theta, phi)` 중복은 경고 후 마지막 값이 사용됩니다.
- 누락된 격자 셀은 0으로 방출됩니다(경고 표시).
- 상대 광도는 입체각 가중(`I·cosφ·Δθ·Δφ`)으로 정규화되어 샘플링 확률로 변환됩니다.

---

## P3 확장 — `detectors[]` · `analysis` · `savedCases[]`

스키마 버전은 `1.1.0`을 사용하며(RC1 파일은 `1.0.0` 그대로 허용), 아래 필드는 append-only로 추가되었습니다. P0–P2 파일을 불러오면
`detectors`/`analysis`/`savedCases`가 기본값으로 보정됩니다.

### `detectors[]`

| 필드 | 타입 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `id` | string | `det-primary` 등 | 고유 ID |
| `name` | string | 표시 이름 | — |
| `type` | enum | `yz-plane` | `yz-plane` · `xy-surface` · `xz-section` · `entrance` |
| `enabled` | bool | true | 시뮬레이션 포함 여부 |
| `primary` | bool | 1개만 true | KPI 요약 기준 Detector |
| `autoPosition` | bool | true | Geometry/Shading 연동 |
| `position` | mm | type별 | normal 축 위치 |
| `area` | `{u,v}` | type별 | in-plane 크기 (mm) |
| `grid` | `{nu,nv}` | 60×12 / 60×60 | 2…256 정수 |
| `crossings` | enum | `net` | `forward` · `backward` · `net` |
| `classificationFilter` | `'all'` \| string[] | `'all'` | 최종 광선 분류 필터 |
| `sourceFilter` | `'all'` \| number[] | `'all'` | LED index 필터 |
| `colorRange` | `{min,max}` \| null | null | 고정 Heatmap 범위 (W/mm²) |

기본 4종:

| id | type | position | area (u×v) | grid |
| --- | --- | --- | --- | --- |
| `det-primary` | `yz-plane` | `shading.length` (2 mm) | 30 × 1.5 | 60 × 12 |
| `det-top` | `xy-surface` | `thickness/2` (0.75 mm) | 30 × 30 | 60 × 60 |
| `det-section` | `xz-section` | 0 mm | 30 × 1.5 | 60 × 12 |
| `det-entrance` | `entrance` | 0 mm | 30 × 1.5 | 60 × 12 |

### `analysis`

| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `roiStartX` / `roiEndX` | 2 / 30 mm | Uniformity 평가 ROI |
| `uniformityThreshold` | 0.75 | Mixing Distance 판정 Min/Max |
| `mixingConsecutive` | 3 | 연속 만족 station 수 |
| `minCellRays` | 3 | RC1에서는 Uniformity 제외 기준, RC2에서는 Confidence 참고값으로만 사용 |
| `confidence` | 아래 표 | RC2 · Sampling Confidence 임계 |
| `xScanStations` | 32 | 가상 X 단면 수 (4…400) |
| `xScanBins` | 40 | X 단면 Y 분해능 (4…256) |

#### `analysis.confidence` *(RC2)*

| 필드 | 기본값 | 설명 |
| --- | --- | --- |
| `minEffectiveSamples` | 30 | 가중 유효표본수 `(Σw)²/Σw²` 최소값 |
| `maxZeroHitRatio` | 0.35 | ROI 내 Zero-hit Bin 비율 상한 |
| `maxRelNoise` | 0.25 | 상대 통계 Noise `1/√(rays per bin)` 상한 |
| `maxConvergenceDelta` | 0.05 | Half-run vs Full-run Uniformity 차이 상한 (절대값) |

### `savedCases[]`

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | Case ID |
| `name` | string | 표시 이름 |
| `createdAt` | ISO string | 저장 시각 |
| `note` | string | 요약 (η · U) |
| `metrics` | JSON | `{a,b,couplingEfficiency,uniformity,guidedPower,mixingDistance,rays}` |

### RC2 마이그레이션 (schema 1.0.0 → 1.1.0)

`parseProject()`는 RC1 파일을 읽을 때 다음을 **덮어쓰지 않고 덧붙입니다**.

| RC1 | RC2 결과 |
| --- | --- |
| `halfIntensityAngleDeg` + `axis: both` | `horizontalHalfAngleDeg = verticalHalfAngleDeg = halfIntensityAngleDeg`, 컷오프도 동일 |
| `axis: horizontal` | `horizontalHalfAngleDeg = halfIntensityAngleDeg`, `verticalHalfAngleDeg = 90`, `verticalCutoffDeg = 90` |
| `axis: vertical` | `verticalHalfAngleDeg = halfIntensityAngleDeg`, `horizontalHalfAngleDeg = 90`, `horizontalCutoffDeg = 90` |
| `shading.mode: physical` | `shading.mode = absorbing` + `reflectance = 0` (투과 0 명시) |
| `analysis.confidence` 없음 | 기본 임계값 추가 |

- 마이그레이션은 `MigrationReport { from, to, applied[], warnings[] }`로 보고되며 UI 메시지에 표시됩니다.
- RC1 필드(`halfIntensityAngleDeg`, `cutoffAngleDeg`, `axis`)는 **삭제하지 않습니다**. 새 파일은 네 개의
  독립 H/V 각도를 정본으로 사용합니다.
- Export는 항상 `schemaVersion: "1.1.0"`으로 기록합니다.

### 검증 규칙 (P3 추가)

- Detector `id` 중복 금지, `primary`는 최대 1개.
- `grid.nu/nv`는 2…256 정수.
- `crossings`는 `forward` / `backward` / `net`.
- `analysis.uniformityThreshold`는 (0, 1], `xScanStations` 4…400, `xScanBins` 4…256.
- Detector가 하나도 없으면 Entr/기본 KPI를 계산할 수 없으므로 `parseProject`가 기본 Detector를 보충합니다.

### 예시

```json
{
  "schemaVersion": "1.1.0",
  "detectors": [
    {
      "id": "det-primary",
      "name": "Primary Detector (YZ)",
      "type": "yz-plane",
      "enabled": true,
      "primary": true,
      "autoPosition": true,
      "position": 2,
      "area": { "u": 30, "v": 1.5 },
      "grid": { "nu": 60, "nv": 12 },
      "crossings": "net",
      "classificationFilter": "all",
      "sourceFilter": "all",
      "colorRange": null
    }
  ],
  "analysis": {
    "roiStartX": 2,
    "roiEndX": 30,
    "uniformityThreshold": 0.75,
    "mixingConsecutive": 3,
    "minCellRays": 3,
    "xScanStations": 32,
    "xScanBins": 40
  },
  "savedCases": []
}
```


---

## R2 CAD 확장 (schema 1.2.0)

### `parts[]` — CAD Part 정본

각 광학 Body는 독립 Part입니다. `geometry.lgp` / `lightSources[0]` / `reflectors[0]`은 Part 모델의
호환 mirror로 남고, 앱의 단일 mutation 경계에서 양방향으로 동기화됩니다.

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | 안정 Part ID (STEP Assembly 매핑 키) |
| `name` | string | 표시 이름 |
| `kind` | `lgp \| led-array \| led \| reflector \| guard-upper \| guard-lower \| guard-rear \| guard-end \| guard-left \| guard-right \| imported` | Part 종류 |
| `geometrySource` | `native \| imported` | 형상 출처 |
| `native` | `{ primitive: 'box', sizeMm: {x,y,z}, surface: 'planar'\|'serration'\|'lenticular' }` | Native 형상 |
| `cad` | `{ sourceFile, bodyId, units: 'mm', hash, faceMapping: 'preserved'\|'unavailable', faces, bboxMm, sourceUnit }` | Imported STEP 참조 (CP4) |
| `transform` | `{ positionMm: {x,y,z}, rotationDeg: {x,y,z} }` | 배치 |
| `geometryRevision` | integer ≥ 1 | 치수/Transform/형상 변경 시에만 증가 |
| `material` | string | 재질 preset id |
| `opticalRole` | `dielectric \| reflector \| absorber \| guard \| led-emitter \| non-optical` | 광학 역할 |
| `opticalProperties` | `{ refractiveIndex?, absorptionCoefficient?, reflectance?, diffuseRatio?, absorptance? }` | 광학 속성 (변경해도 revision 불변) |
| `enabled` / `visible` | boolean | 광학 ON/OFF · 표시 |
| `instanceOf` / `lightSourceId` | string / integer | LED 인스턴스가 공유하는 배열 Part · 광원 ID |
| `faceRoles` | `Array<{ faceId, role, surface? }>` | Imported Body의 Face별 Optical Role override (CP5) |
| `emitters` | `Array<{ faceId, enabled, powerW, origin, direction, uAxis, vAxis, uSizeMm, vSizeMm, halfAngleDeg }>` | LED Emitter 발광 Face (CP5) |

마이그레이션: 1.0.0/1.1.0 파일에는 `parts`가 없으므로 legacy section에서 1회 생성한다(Part 14개).

### `cadSources[]` — Import한 STEP 원문 (schema 1.3.0, CP4/CP6)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `hash` | string | STEP 원문 해시 — `Part.cad.hash`와 동일한 기하 identity |
| `fileName` | string | 가져온 파일명 |
| `stepText` | string | STEP 교환문 원문 (앱 재시작 후 B-Rep 재해석용) |
| `importedAt` | ISO string | 가져온 시각 |
| `bodyCount` | integer | 분리된 CAD Body 수 |
| `unit` / `schema` | string | 파일 선언 단위 · AP242/AP214 |

`.luminea.zip`은 같은 교환을 `assembly.step`으로도 저장한다. `cadSources`가 없는 Imported Part는 로드 시
경고하고, CAD Worker에서 B-Rep을 다시 만들 수 없다.

### `serration` — Effective Serration (CP3)

| 필드 | 타입 | 기본 | 설명 |
| --- | --- | --- | --- |
| `enabled` | boolean | false | 등가 Serration ON/OFF |
| `referenceFullAngleDeg` | number | 60 | 평면 입광부 기준 Full angle |
| `targetFullAngleDeg` | number | 120 | 확장 후 Full angle |
| `horizontalExpansion` | number | 2 | 수평각 확장 배수 (1…4) |
| `preserveVertical` | boolean | true | 수직각 유지 |
| `preservePower` | boolean | true | 광파워 보존 |

LGP Part의 `native.surface`가 `serration`/`lenticular`이면 등가 모델은 자동으로 적용되지 않는다(이중 계산 금지).
