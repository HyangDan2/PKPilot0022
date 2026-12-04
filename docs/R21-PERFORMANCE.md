# R2.1 CP5 — Extraction Performance & Energy Conservation

측정: `npx vite-node scripts/r21-bench.ts` · Linux x64 · Node v20.18.1 · Fast Monte Carlo · seed 20261202
조건: 30 × 30 × 1.5 mm PMMA LGP, 5 LED @ 5 mm, Shading 2 mm, Entrance Shielded BLU + Reflector 98 %, Output XY Detector (60 × 60) 포함.
수치는 trace + Detector 계측 + KPI 계산을 포함한 단일 Node 프로세스 실측이며, Browser Wall-time은 CP6 UAT에서 별도 보고합니다.

| Extraction | Rays | Trace ms | KPI ms | Total ms | Target ms | 결과 | Segments | Segments/s | Bounce/ray | Conservation rel | Raw ledger rel | RR gained W | Output η | Output U (Y) | Preview ms | Pattern preview ms | Cache MB |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| OFF | 2,000 | 181.8 | 8.1 | 190.0 | — | — | 44,340 | 243,887 | 18.98 | 2.9e-14 | 2.9e-14 | 0.0e+0 | 0.88 % | 0.0 % | 2.08 | — | 1.27 |
| OFF | 10,000 | 681.9 | 8.8 | 690.7 | — | — | 221,574 | 324,916 | 18.92 | -8.5e-14 | 7.6e-6 | 2.0e-5 | 0.81 % | 6.4 % | 1.16 | — | 2.08 |
| OFF | 100,000 | 6047.6 | 4.8 | 6052.4 | — | — | 2,202,702 | 364,227 | 18.81 | -6.3e-13 | -1.8e-6 | 1.9e-5 | 0.89 % | 52.8 % | 1.15 | — | 2.48 |
| ON | 2,000 | 165.1 | 6.7 | 171.8 | 500 | PASS | 29,860 | 180,910 | 11.89 | 2.4e-14 | 2.4e-14 | 0.0e+0 | 32.85 % | 24.7 % | 0.86 | 14.067 | 0.85 |
| ON | 10,000 | 453.7 | 0.8 | 454.5 | 2000 | PASS | 152,624 | 336,404 | 12.17 | -2.0e-14 | -9.8e-7 | 4.9e-6 | 32.72 % | 49.7 % | 0.86 | 10.414 | 1.47 |
| ON | 100,000 | 4540.5 | 0.6 | 4541.1 | 10000 | PASS | 1,529,929 | 336,954 | 12.19 | -1.1e-12 | -9.8e-8 | 4.9e-7 | 32.60 % | 81.3 % | 1.03 | 7.617 | 1.78 |

> Conservation rel은 Russian Roulette 가중치를 회계한 물리 수지(CP5 교정), Raw ledger rel은 조정 전 원장 차이입니다.
