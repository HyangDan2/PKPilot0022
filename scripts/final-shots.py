"""Final R1.0.0-rc.1 screenshot set (GitHub Pages subpath build)."""
import asyncio
import functools
import http.server
import shutil
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path("/workspace/work/PKPilot0022")
SITE = ROOT / "test-site"
SHOTS = ROOT / "screenshots"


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
    if (SITE / "PKPilot0022").exists():
        shutil.rmtree(SITE / "PKPilot0022")
    SITE.mkdir(exist_ok=True)
    shutil.copytree(ROOT / "dist", SITE / "PKPilot0022")
    url, httpd = serve(SITE)
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            context = await browser.new_context(viewport={"width": 1600, "height": 1000})
            await context.add_init_script("localStorage.setItem('luminea.bottom-height','560');")
            page = await context.new_page()
            await page.goto(url + "PKPilot0022/", wait_until="networkidle")
            await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
            await page.wait_for_timeout(2500)


            await page.click('[data-testid="tab-analysis"]')
            await page.wait_for_timeout(900)
            await page.click('[data-testid="detector-tab-det-primary"]')
            await page.wait_for_timeout(500)
            await page.screenshot(path=str(SHOTS / "r1-01-analysis-light.png"))

            await page.click('[data-testid="theme-toggle"]')
            await page.wait_for_timeout(600)
            await page.screenshot(path=str(SHOTS / "r1-02-analysis-dark.png"))

            await page.click('[data-testid="section-toggle"]')
            await page.locator('[data-testid="section-slider"]').fill("10")
            await page.wait_for_timeout(500)
            await page.screenshot(path=str(SHOTS / "r1-03-section-dark.png"))
            await page.click('[data-testid="section-toggle"]')

            # 1D sweep in light mode
            await page.click('[data-testid="theme-toggle"]')
            await page.click('[data-testid="tab-sweep"]')
            await page.click('[data-testid="sweep-1d"]')
            await page.fill('[data-testid="sweep-rays"]', "10000")
            await page.locator('[data-testid="sweep-rays"]').press("Enter")
            await page.fill('[data-testid="sweep-start-a"]', "3")
            await page.locator('[data-testid="sweep-start-a"]').press("Enter")
            await page.fill('[data-testid="sweep-end-a"]', "7")
            await page.locator('[data-testid="sweep-end-a"]').press("Enter")
            await page.fill('[data-testid="sweep-step-a"]', "1")
            await page.locator('[data-testid="sweep-step-a"]').press("Enter")
            await page.click('[data-testid="sweep-run"]')
            await page.wait_for_selector('[data-testid="sweep-best"]', timeout=180000)
            await page.wait_for_timeout(400)
            await page.screenshot(path=str(SHOTS / "r1-04-sweep-1d-light.png"))

            # 2D sweep in dark mode
            await page.click('[data-testid="theme-toggle"]')
            await page.click('[data-testid="sweep-2d"]')
            await page.fill('[data-testid="sweep-start-b"]', "0")
            await page.locator('[data-testid="sweep-start-b"]').press("Enter")
            await page.fill('[data-testid="sweep-end-b"]', "0.4")
            await page.locator('[data-testid="sweep-end-b"]').press("Enter")
            await page.fill('[data-testid="sweep-step-b"]', "0.2")
            await page.locator('[data-testid="sweep-step-b"]').press("Enter")
            await page.click('[data-testid="sweep-run"]')
            await page.wait_for_selector('[data-testid="sweep-heatmap"]', timeout=240000)
            await page.wait_for_timeout(400)
            await page.screenshot(path=str(SHOTS / "r1-05-sweep-2d-dark.png"))
            await page.locator('.sweep-results').evaluate('(el) => { el.scrollTop = el.scrollHeight; }')
            await page.wait_for_timeout(400)
            await page.screenshot(path=str(SHOTS / "r1-05b-sweep-2d-heatmap-dark.png"))

            # Rays tab, distribution mode, dark
            await page.click('[data-testid="tab-rays"]')
            await page.wait_for_timeout(300)
            await page.click('[data-testid="tab-distribution"]')
            await page.wait_for_timeout(2500)
            await page.screenshot(path=str(SHOTS / "r1-06-rays-dark.png"))

            await browser.close()
    finally:
        httpd.shutdown()


asyncio.run(main())
