# Performance Benchmark — GEISLI Engine v1.0

환경: Node v24.19.0 (Linux x64, 단일 코어), Vitest 없이 `vite-node` 실행, V8 JIT 워밍업 미적용.
브라우저 Worker는 동일 코드이므로 유사한 처리량을 보입니다(측정 환경에 따라 ±20 %).

재현: `npm run bench` 또는 `npx vite-node scripts/benchmark.ts <rays>`

## 10,000 rays (Preview preset, 기본 데모)

```
rays            10,000
segments        504,299      (평균 50.4 segments/ray)
elapsed         488 – 540 ms
throughput      18,500 – 20,500 rays/s
```

## 100,000 rays (Standard preset)

```
rays            100,000
segments        4,210,667
elapsed         2,492 ms
throughput      40,123 rays/s
render buffer   416,752 segments (stride 10)
balance error   −4.7e-12
```

## 에너지 수지

```
initial         5.000000 W
coupled         4.362978 W   (87.26 %)
top leakage     0.016691 W   ( 0.33 %)
bottom leakage  0.000001 W   ( 0.00 %)
side leakage    4.903170 W   (98.06 %)
absorbed        0.080117 W   ( 1.60 %)
terminated      0.000014 W   ( 0.00 %)
residual        0.000007 W
balance error   −1.155e-14   (요구 1e-6 이하)
```

## 렌더링 예산

| 항목 | 값 |
| --- | --- |
| 렌더 버퍼 | segment 당 6 float position + 8 attribute = 56 B |
| 10,000 rays | 504,299 × 56 B ≈ **28 MB** |
| 기본 표시 광선 | 60 (stride 167) |
| 표시 segment | 약 3,000 |
| 1M ray 프리셋 | 렌더 버퍼 1/100 샘플링 (≈ 10,000 rays 분량) |

## 확장성 메모

- 광선·세그먼트 수는 LGP 치수, Max bounce, Min power threshold에 비례합니다.
- 렌더링은 Structure-of-Arrays + 단일 `LineSegments` 드로우콜로 처리합니다.
- 색상 모드 변경 시 504k segment의 색을 재계산(약 30–60 ms)합니다.
- Worker는 1,000–1,500 ray 청크로 실행하며, 청크 사이에 `setTimeout(0)`으로 양보해 취소·진행률
  메시지를 처리합니다(취소 지연 < 1 chunk).
