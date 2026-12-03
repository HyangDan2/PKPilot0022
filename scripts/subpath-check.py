"""Verify the production build works from a GitHub Pages style subpath and that
no external network request is made after the first load."""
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
    SITE.mkdir(exist_ok=True)
    target = SITE / "PKPilot0022"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(ROOT / "dist", target)

    url, httpd = serve(SITE)
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            page = await browser.new_page(viewport={"width": 1440, "height": 900})
            hosts = set()
            errors = []
            page.on("request", lambda r: hosts.add(r.url.split("/")[2]))
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

            await page.goto(f"{url}PKPilot0022/", wait_until="networkidle")
            await page.wait_for_selector('[data-testid="viewport-canvas"]', timeout=20000)
            await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
            await page.wait_for_timeout(1500)
            kpi = await page.evaluate(
                "() => Array.from(document.querySelectorAll('.kpi-grid strong')).map(e => e.textContent)"
            )
            favicon_ok = await page.evaluate(
                "() => !!document.querySelector('link[rel=\"icon\"][type=\"image/svg+xml\"]')"
            )
            print("URL          ", page.url)
            print("hosts        ", sorted(hosts))
            print("KPI          ", kpi)
            print("favicon svg  ", favicon_ok)
            print("page errors  ", errors[:5] if errors else "none")
            await page.screenshot(path=str(ROOT / "screenshots" / "09-subpath-check.png"))
            ok = (
                all(h.startswith("127.0.0.1") for h in hosts)
                and len(kpi) == 4
                and not errors
            )
            print("SUBPATH_OK" if ok else "SUBPATH_FAIL")
            await browser.close()
    finally:
        httpd.shutdown()
        shutil.rmtree(SITE, ignore_errors=True)


asyncio.run(main())
