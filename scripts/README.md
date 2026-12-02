# Scripts

| Script | Purpose |
| --- | --- |
| `benchmark.ts` | 헤드리스 광선추적 벤치마크/에너지 감사 — `npm run bench` |
| `physics-check.ts` | PHY 수치(임계각·Fresnel·에너지 수지) 출력 — `npx vite-node scripts/physics-check.ts` |
| `shots.py` | Playwright 1440×900 스크린샷 캡처 (정적 `dist/`를 로컬 서빙) |
| `ui-check.py` | Standard(100,000 rays) 프리셋을 실제 Worker 경로로 실행하는 UI 스모크 테스트 |
| `subpath-check.py` | `/PKPilot0022/` 하위 경로 로드 · 외부 요청 0건 검증 |
| `brand-assets.py` | 투명 파비콘 PNG · OG 카드 렌더 |
| `og-card.html` | OG 카드(1200×630) 소스 |

Playwright는 저장소 의존성이 아닌 환경 도구입니다. `pip install playwright && playwright install chromium`
후 사용하세요.
