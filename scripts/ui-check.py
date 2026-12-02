"""UI smoke test: Standard (100k-ray) preset through the real Worker path."""
import asyncio
import functools
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path("/workspace/work/PKPilot0022")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/", httpd


async def main():
    url, httpd = serve(ROOT / "dist")
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            page = await browser.new_page(viewport={"width": 1440, "height": 900})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(url, wait_until="networkidle")
            await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
            await page.wait_for_timeout(800)

            # Standard preset = 100,000 rays
            await page.get_by_role("button", name="Standard", exact=True).click()
            await page.wait_for_selector('[data-testid="cancel-run"]', timeout=15000)
            await page.wait_for_selector('[data-testid="run-button"]', timeout=180000)
            await page.wait_for_timeout(1200)

            values = await page.evaluate(
                """() => {
                    const rows = Array.from(document.querySelectorAll('.kpi-row')).map(r => r.textContent.trim());
                    const grid = Array.from(document.querySelectorAll('.kpi-grid strong')).map(e => e.textContent.trim());
                    return { rows, grid };
                }"""
            )
            print("KPI        ", values["grid"])
            for row in values["rows"]:
                print("  ", row)
            print("errors     ", errors or "none")
            await page.screenshot(path=str(ROOT / "screenshots" / "10-standard-100k-light-1440.png"))
            ok = any("100,000" in g for g in values["grid"])
            balance = [r for r in values["rows"] if "에너지 수지" in r]
            print("STANDARD_100K_OK" if ok else "STANDARD_100K_FAILED", balance)
            await browser.close()
    finally:
        httpd.shutdown()


asyncio.run(main())
