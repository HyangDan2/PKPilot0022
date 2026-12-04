# Performance Benchmark — GEISLI Engine v2.0 / LUMINÉA R2.0.0-poc.2

> **R2.1 (GEISLI v2.1) 성능은 [`R21-PERFORMANCE.md`](R21-PERFORMANCE.md)** 를 참조하세요.
> Extraction ON/OFF · 2k/10k/100k · segments/sec · Detector/Pattern preview 실측과 에너지 보존 수치를
> 함께 기록합니다.

## R2.0.0-poc.2 (2026-12-04) — WO-R2-POC-CORRECTION

측정 환경: Linux x64, Node v20.18.1, 단일 코어, `vite-node`, Detector 계측 + KPI 포함.
시나리오: **Entrance Shielded BLU** (Upper/Rear/End/Left/Right Guard ON, Lower OFF + Reflector), 동일 Guard 형상.
원자료: `npx vite-node scripts/profile-r2poc.ts`, `npx vite-node scripts/preview-bench.ts`.

| Rays | Deterministic (reference) | **Fast Monte Carlo** | PoC Target | 결과 |
| ---: | ---: | ---: | ---: | --- |
| 500 | 843.1 ms | **107.6 ms** | ≤ 1 s | PASS (7.8× vs deterministic) |
| 2,000 | 2,100.1 ms | **179.0 ms** | ≤ 3 s | PASS |
| 10,000 | — (≈11 s) | **711.3 ms** | ≤ 10 s | PASS |
| 100,000 | — (≈110 s) | **5.441 s** | ≤ 60 s | PASS |

- 기존 WO 기준값 Guard ON 500 rays = **19.259 s** → 107.6 ms (≈179×). 최우선 Gate(10× 이상) 충족.
- Segment 수: 결정론 344~2,515 /ray → Fast **22 /ray**, branch split 7,989/500 rays → **0**.
- Intersection: SceneIndex(무할당 + LGP slab) **393 ns/call** (300k 호출).
- Detector Preview(cache 재계측): **1.4 / 2.7 / 4.1 / 5.8 ms** (500 / 2k / 10k / 100k).
- UI: **60.6 FPS** (Chromium + SwiftShader, idle render). 목표 30 FPS.
- 정확도(Fast vs Deterministic, 100k): Coupling −0.04 %, Guided −0.02 %, Escape +1.12 %,
  Absorbed +0.14 %, Guard Absorbed +0.60 % (결정론 잔여 바닥 0.02 % 기준).
- 메모리(100k): Measurement Cache 2.3 MB · Render Buffer 5.7 MB (TypedArray, stride 정책 유지).

Browser subpath(UAT): 500 rays worker 122 ms · 2,000 rays worker 122~179 ms
(사용자 체감 wall time은 결과 전송·React 재렌더·WebGL 버퍼 갱신 포함 1.8~2.7 s).

---

## R1.0.0-rc.2 baseline (참고)

## RC2 (2026-12-03) — RC1 baseline 대비

측정 환경: Linux x64, Node v20.18.0, 단일 코어, `vite-node`, Detector 계측 + KPI 포함.

| Preset | Ray Count | RC1 | **RC2** | 변화 |
| --- | ---: | ---: | ---: | ---: |
| Preview | 10,000 | 1.27 s | **1.40 s** | +10 % |
| Standard | 100,000 | 8.03 s | **9.24 s** | +15 % |
| Precision | 1,000,000 | 65.4 s | **71.8 s** | +10 % |

처리량: 7,144 / 10,822 / 13,933 rays/s. 에너지 수지: 1M에서 −1.99e-11 (요구 1e-6 이하).

**변화 원인** (불필요한 최적화는 하지 않음):
1. Detector별 Source/Classification 필터를 교차마다 평가(RC1은 광선당 1회 전역 판정).
2. Entrance Fresnel Accounting(Incident/Reflected/Transmitted/First-entry/Re-entry) 추가.
3. X-scan이 LGP 내부 여부와 Y·Z 단면 포함 여부를 매 Segment마다 검사.
4. RC2 H/V 배광 샘플링(축별 inverse-CDF) — RC1 대비 축 테이블 조회 비용.
5. 결과 수명주기 메타데이터(config hash) 계산은 시뮬레이션 외부에서 1회.

**해석**: RC1 대비 10~15 % 증가이며 G4 허용 범위(성능 회귀 사유 보고 조건) 내로 판단합니다.

---

# RC1 benchmark (참고)

측정일: 2026-12-02
환경: Linux x64, Node v20.18.1, 단일 코어, `vite-node` (V8 JIT 포함), **Detector 계측 + KPI 분석 포함**.
브라우저 Worker는 동일 코드를 실행하므로 처리량은 비슷하며, 실제 GPU/CPU에 따라 ±20 % 차이가 납니다.

재현:

```bash
npm run bench                 # 10,000 / 100,000 / 1,000,000
npx vite-node scripts/benchmark.ts 250000
```

## Simulation Preset — 실측 지원 범위

| Preset | 목표 Ray | 실측 시간 | 처리량 | Segments | Render buffer | Heap used | 지원 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Interactive | 100–1,000 | < 0.2 s | ~8k–15k rays/s | ~50k | 전체 | < 20 MB | ✅ |
| Preview | 10,000 | 1.27–1.42 s | 7,023–7,892 rays/s | 504,299 | 504,299 (전체) | 19–35 MB | ✅ |
| Standard | 100,000 | 8.03 s | 12,458 rays/s | 4,210,667 | 416,752 (stride 10) | 48 MB | ✅ |
| Precision | 1,000,000 | 65.40 s | 15,289 rays/s | 33,331,897 | 331,653 (stride 100) | 332 MB | ✅ |

- 1M은 **지원 상한**으로 확인했습니다. 65초는 길지만 진행률·취소가 동작하며, 결과는 동일 Seed로
  재현됩니다. 2M 이상은 검증하지 않았습니다.
- 10k의 처리량이 100k보다 낮은 것은 JIT 워밍업 비용이 1회 실행에 포함되기 때문입니다.
- 1M에서 Segment/Ray 비율이 낮은 것은 동일 Seed라도 방출 계획 자체가 달라져(난수 스트림 소비 순서)
  광선당 평균 bounce가 달라지기 때문이며, 에너지 수지는 동일하게 폐쇄됩니다(1e-14 수준).

## Energy balance (100,000 rays · default demo)

```
initial         5.000000 W
coupled         4.367066 W   (87.34 %)
reflector       0.023772 W   ( 0.48 %)
top leakage     0.020358 W   ( 0.41 %)
bottom leakage  0.000022 W   ( 0.00 %)
side leakage    4.899137 W   (97.98 %)
absorbed        0.080422 W   ( 1.61 %)
residual        0.000046 W
accounted       5.000000 W
balance error   −4.688e-12   (요구 0.1 % 이하)
```

## Detector instrumentation cost

| 구성 | 100k rays 시간 | 비고 |
| --- | ---: | --- |
| Detector 4종 + X-scan 32 stations | 8.03 s | 기본 (모든 KPI) |
| Detector 4종만 (X-scan 4) | 6.03 s | — |
| 계측 없음 | 5.46 s | P2 기준선 |

- Non-invasive Detector는 Segment마다 4개 평면 교차 + 32개 X-station 스캔을 수행합니다.
- X-scan은 Mixing Distance·X-profile의 원천이며, `analysis.xScanStations`로 해상도/비용을 조정합니다.
- Detector 배열은 고정 크기 TypedArray이고, 광선별 교차 로그는 재사용 버퍼(4,096 entry)입니다.

## Parameter Sweep

| 구성 | 시간 | 처리량 | 비고 |
| --- | ---: | ---: | --- |
| 1D 5 cases × 10,000 rays | 5.33 s | 9,380 rays/s | Case마다 KPI·Line Profile 생성 |
| 1D 11 cases × 10,000 rays (기본) | ~11 s | — | Pitch 3–8 mm |
| 2D 9 cases × 1,000 rays | 0.36 s | 25,105 rays/s | E2E 측정 |

- Case 사이에 `setTimeout(0)`으로 양보하여 진행률·취소 메시지를 처리합니다.
- Sweep 결과는 KPI와 60-bin Y 프로파일만 보관하고 전체 광선 경로는 저장하지 않습니다.

## Rendering budget

| 항목 | 값 |
| --- | --- |
| 렌더 버퍼 | segment 당 6 float position + 8 attribute = 56 B |
| 10,000 rays | 504,299 × 56 B ≈ **28 MB** |
| 기본 표시 광선 | 60 (stride 167) |
| 표시 segment | 약 3,000 |
| 1M ray 프리셋 | 렌더 버퍼 1/100 샘플링 (≈ 10,000 rays 분량) |

## Memory management

- 연산 광선과 렌더 광선은 분리됩니다(`bufferStride`). 연산은 전체, 렌더는 최대 10,000 ray 상당.
- Worker는 실행마다 새 결과 버퍼를 Transferable로 넘기고 이전 결과는 Main Thread에서 교체됩니다.
- 반복 Simulation E2E(100k → cancel → 재실행)에서 Worker/GPU 리소스 누적 징후가 없었습니다.
- 1M 실행 시 Heap used 332 MB / RSS는 측정 시점 기준이며, 실행 후 GC로 회수됩니다.

## 확장성 메모

- 광선·세그먼트 수는 LGP 치수, Max bounce, Min power threshold에 비례합니다.
- 렌더링은 Structure-of-Arrays + 단일 `LineSegments` 드로우콜입니다.
- 색상 모드 변경 시 504k segment의 색을 재계산합니다(약 30–60 ms).
- Worker는 1,000–1,500 ray 청크로 실행하며, 청크 사이에 `setTimeout(0)`으로 양보합니다.
