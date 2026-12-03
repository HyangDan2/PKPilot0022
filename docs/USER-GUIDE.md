# LUMINÉA User Guide — R1.0.0-rc.2

## Workspaces

상단 Global Toolbar: **Project | Design · Trace · Analysis · Sweep | Run · Export · Theme**.
Workspace를 바꿔도 프로젝트와 결과는 유지되며 시뮬레이션이 다시 실행되지 않습니다. 프로젝트나 물리
설정을 바꾸면 기존 결과는 **STALE**로 표시되고, Status Bar와 Project chip에 표시됩니다.

### Design
- 좌측 **Model Tree**에서 객체를 고르면 우측 **Property Drawer**가 열립니다. 빈 곳을 클릭하거나 `Esc`로
  선택을 해제하면 Drawer가 닫히고 Viewport가 넓어집니다.
- Tree·Viewport 클릭·Drawer는 같은 선택 상태를 공유합니다.
- 각 항목은 요약값만 표시합니다(LGP 30×30×1.5 mm, LED 5 / pitch 5 mm, Reflector R 98 % 등).

### Trace
- **Single | Fan | Distribution** 중 하나의 설정만 표시됩니다.
- Viewport에서 광선을 클릭하면 **Ray Inspector**가 열려 Source / Segment / 입사·굴절·반사각 / 광량을
  보여줍니다. 선택하지 않으면 표시되지 않습니다.
- View 제어(Perspective/Top/Side/Front/Fit/Section/Ray/Object Transparency/Colouring)는 Viewport 안에
  있습니다.

### Analysis
- 상단에 4개 판단 KPI: **Coupling Efficiency · Shading-edge Uniformity · Mixing Distance · Guided Power**.
- Detector Context는 접을 수 있으며, Detector 선택·위치·ROI·Crossing·고정 색 범위·CSV Export를 제공합니다.
- 상세 KPI(13종)와 추가 차트는 **Detail KPIs & Diagnostics**에 있습니다.
- Shading-edge Uniformity와 ROI-end Uniformity는 서로 다른 값입니다. Sampling 부족은 별도로
  표시되며, Sampling이 부족하면 Mixing Distance가 PASS로 확정되지 않습니다.

### Sweep
- 1D/2D, Parameter X/Y, Start/End/Step, Objective, Constraints, Rays per Case를 설정합니다.
- Case Ranking과 Best Case는 **유효한 물리 결과 + 충분한 Sampling**만 대상으로 하며, 제외된 Case는
  `LOW SAMPLE` / `INVALID`로 별도 표시됩니다.

### Mobile
- 좁은 화면에서는 Viewport 중심으로 표시되고, Model Tree와 Property/Ray Inspector는 하단 바 버튼으로
  Drawer 형태로 엽니다.

---

# LUMINÉA User Guide (R1.0.0-rc.1 · P0–P6)

## 1. 화면 구성

```
┌──────────────────────────────────────────────────────────────┐
│ LUMINÉA · 프로젝트 / 보기 / 실행 / 내보내기 · 테마 · About      │
├────────────┬─────────────────────────────┬───────────────────┤
│ 설계        │                             │ KPI · Inspector    │
│ 파라미터    │        3D Viewport          │  - 에너지 수지      │
│ (형상·재질  │                             │  - 광선 분류        │
│  LED·반사판 │                             │  - Ray Inspector   │
│  차폐·솔버) │                             │                   │
├────────────┴─────────────────────────────┴───────────────────┤
│ Single Ray │ Fan Ray │ LED Distribution            [실행/취소]  │
└──────────────────────────────────────────────────────────────┘
```

좌측 패널은 `⟨` 버튼으로 접을 수 있고, 하단 패널은 상단 손잡이를 드래그해 높이를 조절합니다.
테마(Soft Iris 라이트 / Navy & Lavender 다크)는 `localStorage['hd2-theme']`에 저장됩니다.

---

## 2. 3D Viewport

| 동작 | 방법 |
| --- | --- |
| 회전 | 좌클릭 드래그 |
| 줌 | 휠 |
| 팬 | 우클릭 드래그 |
| 광선 선택 | 광선 근처 좌클릭 (7 px 이내) |
| 시점 프리셋 | `Iso` / `Top` / `Side` / `Front` |
| 투영 | `Persp` / `Ortho` |
| 표시 토글 | `Grid` · `Axes` · `Rays` · `Refl` |
| LGP 투명도 | `LGP` 슬라이더 (0–0.6) |
| 광선 투명도 | `Ray` 슬라이더 |
| 렌더링 광선 수 | `표시` 슬라이더 (20–10,000) |
| 광선 색상 모드 | 우측 드롭다운 (방사각·소스·파워·상호작용·거리·분류) |

> **연산 광선과 렌더링 광선은 분리**되어 있습니다. 10,000 rays를 계산해도 화면에는 `표시` 값만큼만
> 그리므로, 해석 정확도(광선 수)와 화면 성능을 독립적으로 조절할 수 있습니다.

카메라를 움직여도 해석 결과는 변하지 않습니다(렌더링과 물리 분리).

---

## 3. 시뮬레이션 모드

### Single Ray
1. `Source LED`를 선택합니다.
2. `Horizontal θ` / `Vertical φ` 슬라이더로 발사각을 조정합니다(절대 각도, deg).
3. 뷰포트에서 원하는 **구간(Segment)** 을 클릭합니다.
4. 우측 Ray Inspector에 Start/End 좌표, Surface ID, 매질, 입사·굴절·반사각, Fresnel R/T,
   입사/반사/투과/흡수 파워, 상호작용 종류가 표시됩니다.

### Fan Ray
- `Horizontal` / `Vertical` / `Combined 3D` 중 하나를 선택합니다.
- `Start` · `End` · `Step` 으로 각도 범위를 지정합니다(Combined는 φ 범위 추가).
- 각 광선은 방사각에 따라 색이 달라집니다.

### LED Distribution
- 좌측 `배광 모델`에서 Lambertian · Generalized Lambertian · Uniform · Custom(CSV)을 선택합니다.
- `Ray count` · `Seed` 를 지정하고 `시뮬레이션 실행`을 누릅니다(입력 변경 시 자동 재실행).
- 실행 중에는 진행률과 `취소` 버튼이 표시됩니다.

#### Custom 배광 CSV
```csv
theta_deg,phi_deg,relative_intensity
0,0,1.0
10,0,0.95
20,0,0.87
```
`CSV 불러오기`로 파일을 선택하거나 `샘플 배광` 버튼으로 예시를 채웁니다. 검증 결과(중복·범위·누락)는
패널 하단에 표시됩니다.

---

## 4. KPI 읽는 법

| KPI | 의미 |
| --- | --- |
| 입력 광속 | `powerPerLed × count` (배광과 무관하게 고정) |
| 결합 광속 / 결합 효율 | 입광면을 통과해 LGP로 들어간 광속과 비율 |
| 반사판 기여 | 반사판에서 반사된 광속 비율 |
| Top / Bottom / Side Leakage | 최종 누설 경로별 비율 |
| 흡수 | 체적·반사판·차폐 흡수 |
| 종료·잔여 | Max bounce 종료 + 임계 미만 잔여 |
| 에너지 수지 오차 | `(initial − accounted) / initial`. 1e-6 이하면 정상 |
| 연산 광선 / 세그먼트 | 실제 계산된 광선·구간 수 |
| 소요 시간 / 처리량 | Worker 연산 시간과 초당 광선 수 |

> **R1 해석 주의**: 이상적 평면 LGP에서는 결합된 광이 전반사로 갇혀 Top/Bottom 누설이 거의 0이고
> 대부분이 단면으로 빠져나갑니다. 이는 추출 패턴이 R1 범위에서 제외되어 있기 때문이며, 실제 BLU
> 출광면 휘도 균일도로 과대 해석해서는 안 됩니다.

---

## 5. 단축키

| 키 | 동작 |
| --- | --- |
| `R` | 현재 모드 시뮬레이션 실행 |
| `Esc` | 광선 선택 해제 |
| `0` / `1` / `2` / `3` | Iso / Top / Side / Front 시점 |

---

## 6. 내보내기

- **프로젝트 JSON**: 헤더 → 프로젝트 → 프로젝트 JSON 저장
- **3D Viewport PNG**: 헤더 → 내보내기 → 3D Viewport PNG
- **KPI · 광선 분류 CSV**: 헤더 → 내보내기 → KPI · 광선 분류 CSV

모든 파일은 브라우저에서 생성되며 외부로 전송되지 않습니다.

---

## 7. 문제 해결

| 증상 | 확인 |
| --- | --- |
| 화면이 비어 있음 | `Rays` 토글이 켜져 있는지, `표시` 값이 20 이상인지 확인 |
| 광선이 클릭되지 않음 | `표시` 광선만 픽킹 대상입니다. `표시` 값을 늘리세요 |
| 결과가 변하지 않음 | 프로젝트/배광 변경 후 자동 재실행됩니다. `실행`을 눌러도 됩니다 |
| 느림 | `Ray count`를 낮추거나 `Interactive(1,000)` 프리셋을 사용하세요 |

---

## 7. 하단 Workbench 탭

하단 패널은 **Rays · Analysis · Sweep** 세 탭으로 구성됩니다. 헤더 우측 `⌄` 버튼으로 접고 펼칠 수
있으며, 상단 손잡이를 드래그해 높이를 바꿀 수 있습니다. 좌측 패널은 오른쪽 경계를 드래그해 폭을
조절하고 `⟨` 로 접습니다.

### Rays
기존 Single Ray · Fan Ray · LED Distribution 모드입니다. 결과는 우측 KPI · Ray Inspector에 표시됩니다.

### Analysis
- **Detector selector**(상단 4개 버튼): YZ Plane · XY Surface · XZ Section · Entrance 중 선택.
- **KPI 요약**: Coupling, Direct/Reflector, Guided Power, Power Density, ROI 끝단 Uniformity,
  CV · Hot Spot, Mixing Distance(Threshold · Noise), Leakage, Absorbed/Residual, Energy Balance.
- **Uniformity basis**: ROI X 범위 · 평가 station X · Y bins · Ray Count · Noise를 함께 표시합니다.
- **Heatmap colour range**: `Fixed range`를 켜고 Min/Max(W/mm²)를 고정하면 Case 비교 시 색상 스케일이
  바뀌지 않습니다. `Auto`는 데이터 최대값 기준입니다.
- **8종 차트**: Detector Heatmap · LED Pitch Profile(Y) · Thickness Profile(Z) · Angular Distribution ·
  X vs Uniformity · X vs Guided Power · Optical Energy Budget · Ray Classification.
- 각 차트의 `PNG` 버튼으로 이미지를 저장합니다.

### Sweep
1. `1D Sweep` 또는 `2D Sweep`을 선택합니다.
2. `Parameter A`(필요 시 `Parameter B`)를 고르고 Start · End · Step을 입력합니다.
3. `Objective`(Balanced / Coupling / Uniformity / Guided / Mixing)와 `Rays / case`를 정합니다.
4. 필요하면 `Min uniformity` · `Max mixing` 제약을 켭니다.
5. `Sweep 실행` → Case Ranking 표, Best Case 카드, Trade-off 산점도, Parameter Heatmap,
   Multi-case Line Profile Overlay가 표시됩니다.
6. `Sweep CSV` · `Apply to project` · `Save case`를 사용할 수 있습니다.

> 모든 Case는 동일 Ray Count · 동일 Seed · 동일 총 입력 광속으로 실행됩니다. Case 수 × Ray Count가
> 총 연산량이며, 400 Case를 넘으면 실행 버튼이 비활성화됩니다.

---

## 8. Detector 설정

좌측 `Detector` 섹션:

| 항목 | 설명 |
| --- | --- |
| Active detector | 편집할 Detector 선택 |
| Enabled | 시뮬레이션 포함 |
| Primary | KPI 요약 기준(1개만) |
| Auto position | YZ는 `X = Shading Length`, XY는 상부면 Z = T/2, Entrance는 X = 0 |
| Position | normal 축 위치(mm). 수정 시 Auto가 해제됩니다 |
| Grid nu × nv | 누적 분해능(2…256) |
| Area u × v | Detector 사각형 크기(mm) |
| Crossing direction | Net(forward−backward) / Forward / Backward |
| Ray classification filter | 최종 분류 기준 필터 |
| Source ID filter | 특정 LED만 집계 |

> Detector는 **비침투**입니다. 광선을 막거나 흡수하지 않으며, 관측 유량은 에너지 수지에 더해지지
> 않습니다. 표시되는 값은 Power(W) / Power Density(W/mm²)이며, 출광면 휘도가 아닙니다.

### Analysis 설정
- `ROI start/end`: Uniformity 평가 X 범위.
- `Uniformity threshold`: Mixing Distance 판정 Min/Max.
- `Consecutive`: 연속으로 만족해야 하는 station 수.
- `Min cells rays`: Uniformity에 포함할 최소 교차 수(노이즈 억제).
- `X-scan stations/bins`: Mixing Distance와 X-profile 해상도.

---

## 9. 3D Viewport 추가 기능

| 동작 | 방법 |
| --- | --- |
| Section / Clipping | `Section` 토글 + X 슬라이더 |
| LGP 표시 | `LGP` 토글 |
| Detector 표시 | `Det` 토글 |
| Reflector 표시 | `Refl` 토글 |
| 광선 표시 | `Rays` 토글 |
| Fit | `Fit` 버튼 |
| 시점 | `Iso` / `Top` / `Side` / `Front`, `Persp` / `Ortho` |

Section은 X 평면 전역 클리핑입니다. 카메라 이동·클리핑은 해석 결과에 영향을 주지 않습니다.

---

## 10. 저장 · 내보내기

### 프로젝트
- `프로젝트 → 프로젝트 JSON 저장/불러오기` — Schema Validation 후 로드합니다.
- `프로젝트 → 로컬에 저장 (브라우저)` — LocalStorage에 Snapshot(최대 12개).
- `프로젝트 → 최근 로컬 저장본 복원` / `자동 저장본 복원`.
- 모든 변경은 0.7 s debounce로 자동 저장됩니다.

### 내보내기
| 항목 | 위치 |
| --- | --- |
| Project JSON | 프로젝트 메뉴 |
| 3D Viewport PNG | 내보내기 메뉴 |
| KPI CSV | 내보내기 메뉴 / Analysis |
| Detector Map CSV | 내보내기 메뉴 / Analysis |
| LED Distribution CSV | 내보내기 메뉴 |
| Line Profile CSV | Analysis |
| Sweep CSV | Sweep 탭 |
| Analysis Chart PNG | 각 차트의 `PNG` 버튼 |

---

## 11. Preset · 단축키 · 제한

| Preset | Ray Count | 실측 시간(참고) |
| --- | ---: | ---: |
| Interactive | 1,000 | < 0.2 s |
| Preview | 10,000 | 1.3 s |
| Standard | 100,000 | 8.0 s |
| Precision | 1,000,000 | 65 s |

| 키 | 동작 |
| --- | --- |
| `R` | 현재 모드 재실행 |
| `0` / `1` / `2` / `3` | Iso / Top / Side / Front |
| `Esc` | 광선 선택 해제 |

- 1M은 진행률·취소를 지원하지만 시간이 오래 걸립니다.
- 광선 표시 수(`표시`)는 렌더링만 제한하며 연산 광선 수와 무관합니다.
- 상세 한계는 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)를 참조하세요.
