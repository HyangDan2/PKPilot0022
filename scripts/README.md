# Scripts

| Script | Purpose |
| --- | --- |
| `benchmark.ts` | 10k/100k/1M 헤드리스 벤치마크/에너지 감사 — `npm run bench` |
| `e2e.py` | GitHub Pages subpath E2E (24 checks) — `npm run e2e` |
| `final-shots.py` | R1.0.0-rc.1 최종 스크린샷 세트 (1600×1000, Light/Dark, Analysis/Sweep/Section) |
| `physics-check.ts` | PHY 수치(임계각·Fresnel·에너지 수지) 출력 — `npx vite-node scripts/physics-check.ts` |
| `shots.py` | P2 시절 1440×900 스크린샷 캡처 (정적 `dist/`를 로컬 서빙) |
| `subpath-check.py` | `/PKPilot0022/` 하위 경로 로드 · 외부 요청 0건 검증 (초기 P0 검증) |
| `brand-assets.py` | 투명 파비콘 PNG · OG 카드 렌더 |
| `og-card.html` | OG 카드(1200×630) 소스 |

Playwright는 저장소 의존성이 아닌 환경 도구입니다. `pip install playwright && playwright install chromium`
후 사용하세요. Linux에서 Chromium 시스템 라이브러리(libnss3 등)가 없으면 배포판 패키지를 설치해야 합니다.

E2E 결과는 `docs/e2e-results.txt`에 기록됩니다.
