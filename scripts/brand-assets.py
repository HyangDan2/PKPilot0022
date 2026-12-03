"""Render the LUMINÉA brand assets: transparent favicon PNGs and the OG card."""
import asyncio
import functools
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path("/workspace/work/PKPilot0022")
PUBLIC = ROOT / "public"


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
    # 1. favicon PNGs: render the SVG at each size with a transparent backdrop
    for size in (16, 32, 48, 64, 180):
        html = f"""<!doctype html><html><body style="margin:0;background:transparent">
        <img src="favicon.svg" width="{size}" height="{size}"
             style="display:block;width:{size}px;height:{size}px" />
        </body></html>"""
        path = PUBLIC / f"_icon-{size}.html"
        path.write_text(html)

    url, httpd = serve(PUBLIC)
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            for size in (16, 32, 48, 64, 180):
                page = await browser.new_page(
                    viewport={"width": size, "height": size}, device_scale_factor=1
                )
                await page.goto(f"{url}_icon-{size}.html", wait_until="networkidle")
                await page.wait_for_timeout(200)
                name = f"favicon-{size}.png" if size != 180 else "apple-touch-icon.png"
                await page.screenshot(path=str(PUBLIC / name), omit_background=True)
                print("wrote", name)
                await page.close()

            # OG card
            page = await browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
            await page.goto(f"{url}_og-card.html", wait_until="networkidle")
            await page.wait_for_timeout(300)
            await page.screenshot(path=str(PUBLIC / "og-image.png"))
            print("wrote og-image.png")
            await browser.close()
    finally:
        httpd.shutdown()
        for size in (16, 32, 48, 64, 180):
            (PUBLIC / f"_icon-{size}.html").unlink(missing_ok=True)
        (PUBLIC / "_og-card.html").unlink(missing_ok=True)


asyncio.run(main())
