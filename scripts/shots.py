"""Playwright capture for the LUMINÉA workbench (desktop 1440×900)."""
import asyncio
import functools
import http.server
import json
import socketserver
import sys
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path("/workspace/work/PKPilot0022")
OUT = ROOT / "screenshots"
OUT.mkdir(parents=True, exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D401
        pass


def serve(directory: Path) -> tuple[str, socketserver.TCPServer]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return f"http://127.0.0.1:{port}/", httpd


async def main() -> None:
    URL, httpd = serve(ROOT / "dist")
    try:
        await run(URL)
    finally:
        httpd.shutdown()


async def run(URL: str) -> None:
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        page = await browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        logs = []
        page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))

        await page.goto(URL, wait_until="networkidle")
        await page.wait_for_selector('[data-testid="viewport-canvas"]', timeout=20000)
        # wait until the auto-run finishes (KPI shows a ray count)
        await page.wait_for_function(
            """() => {
                const el = document.querySelector('.kpi-grid strong');
                return el && el.textContent && el.textContent.replace(/[^0-9]/g,'').length > 0;
            }""",
            timeout=60000,
        )
        await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
        await page.wait_for_timeout(2200)
        await page.screenshot(path=str(OUT / "01-workbench-light-1440.png"))

        # ray picking in the viewport (distribution mode → re-traces the ray)
        picked = False
        for (cx, cy) in [(700, 420), (640, 380), (820, 430), (560, 330), (760, 300)]:
            await page.mouse.click(cx, cy)
            await page.wait_for_timeout(900)
            if await page.query_selector(".ri-title"):
                picked = True
                break
        print("PICK_OK" if picked else "PICK_FAILED")
        await page.screenshot(path=str(OUT / "08-distribution-pick-light-1440.png"))

        # dark theme
        await page.click('[data-testid="theme-toggle"]')
        await page.wait_for_timeout(900)
        await page.screenshot(path=str(OUT / "02-workbench-dark-1440.png"))

        # back to light, single ray mode (auto-selects ray -> inspector filled)
        await page.click('[data-testid="theme-toggle"]')
        await page.click('[data-testid="tab-single"]')
        await page.wait_for_selector('[data-testid="run-button"]', timeout=30000)
        await page.wait_for_timeout(1400)
        await page.screenshot(path=str(OUT / "03-single-ray-light-1440.png"))

        # segment inspection: click the 3rd segment row
        rows = await page.query_selector_all('[data-testid^="segment-row-"]')
        if len(rows) > 2:
            await rows[2].click()
            await page.wait_for_timeout(400)
        await page.screenshot(path=str(OUT / "04-segment-inspector-light-1440.png"))

        # fan rays
        await page.click('[data-testid="tab-fan"]')
        await page.wait_for_selector('[data-testid="run-button"]', timeout=30000)
        await page.wait_for_timeout(1200)
        await page.screenshot(path=str(OUT / "05-fan-light-1440.png"))

        # distribution in dark with classification colouring
        await page.click('[data-testid="theme-toggle"]')
        await page.click('[data-testid="tab-distribution"]')
        await page.select_option('[data-testid="color-mode"]', "classification")
        await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
        await page.wait_for_timeout(2000)
        await page.screenshot(path=str(OUT / "06-distribution-dark-classification-1440.png"))

        # about modal
        await page.click('[data-testid="about-button"]')
        await page.wait_for_timeout(500)
        await page.screenshot(path=str(OUT / "07-about-dark-1440.png"))
        await page.keyboard.press("Escape")

        metrics = await page.evaluate(
            """() => {
                const read = (sel) => Array.from(document.querySelectorAll(sel)).map(e => e.textContent.trim());
                return {
                  kpi: read('.kpi-row'),
                  grid: read('.kpi-grid strong'),
                  classes: read('.class-row'),
                  canvas: (() => { const c = document.querySelector('canvas'); return c ? [c.width, c.height] : null; })(),
                };
            }"""
        )
        print(json.dumps(metrics, ensure_ascii=False, indent=1))
        print("CONSOLE:", "\n".join(logs[-12:]))
        await browser.close()


asyncio.run(main())
