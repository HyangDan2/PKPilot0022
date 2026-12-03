"""WO-R2-POC-CAD / CP0 — browser half of the STEP proof of concept.

Builds nothing itself: expects `dist-cad/` from

    npx vite build --config scripts/cad-verify/vite.config.ts

then serves it under the real GitHub Pages subpath (/PKPilot0022/) and drives
the module worker in Chromium. Verifies that the kernel boots from a static
subpath with zero backend, zero CDN, and that the WASM is a same-origin asset.
"""
import asyncio
import functools
import http.server
import json
import os
import shutil
import socketserver
import threading
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "dist-cad"
SITE = ROOT / "test-site"
PAGE = "PKPilot0022/scripts/cad-verify/"

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.libs/root:" + os.environ.get("LD_LIBRARY_PATH", ""))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/", httpd


async def main():
    if not (BUILD / "scripts" / "cad-verify" / "index.html").exists():
        raise SystemExit("dist-cad is missing — run: npx vite build --config scripts/cad-verify/vite.config.ts")
    if (SITE / "PKPilot0022").exists():
        shutil.rmtree(SITE / "PKPilot0022")
    SITE.mkdir(exist_ok=True)
    shutil.copytree(BUILD, SITE / "PKPilot0022")

    url, httpd = serve(SITE)
    page_url = url + PAGE
    checks = []
    external = []
    bad = []
    console_errors = []
    assets = {}

    def check(name, ok, detail=""):
        checks.append((ok, name, detail))
        print(f"[{'PASS' if ok else 'FAIL'}] {name}{(' — ' + str(detail)) if detail else ''}")

    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            page = await browser.new_page()
            page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: console_errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            page.on(
                "request",
                lambda r: external.append(r.url) if urlparse(r.url).hostname not in ("127.0.0.1", "localhost", None) else None,
            )

            def on_response(response):
                if response.status >= 400:
                    bad.append(f"{response.status} {response.url}")
                if response.url.endswith(".wasm"):
                    assets["wasm"] = {
                        "url": response.url,
                        "status": response.status,
                        "bytes": int(response.headers.get("content-length", 0) or 0),
                    }
                if "cad.worker" in response.url:
                    assets["worker"] = {"url": response.url, "status": response.status}

            page.on("response", on_response)

            await page.goto(page_url, wait_until="domcontentloaded")
            await page.wait_for_selector('html[data-cp0="ok"], html[data-cp0="error"]', timeout=240_000)
            state = await page.get_attribute("html", "data-cp0")
            payload = await page.evaluate("window.__cp0Report || {error: window.__cp0Error}")
            error_text = await page.evaluate("window.__cp0Error || null")

            report = payload if state == "ok" else {}
            check("harness served from /PKPilot0022/ subpath", state != "error", page_url if state == "ok" else error_text)
            check("kernel boots inside a module worker in Chromium", state == "ok", payload.get("kernel", payload))
            check("all CP0 checks pass in the browser", bool(report.get("ok")) and all(c["pass"] for c in report.get("checks", [])),
                  ", ".join(f"{c['id']}={'PASS' if c['pass'] else 'FAIL'}" for c in report.get("checks", [])))
            wasm = assets.get("wasm", {})
            # The inspector drops a 23 MB body once the page moves on, so verify the
            # payload with a plain same-origin request instead of the page response.
            probe = await page.request.get(wasm.get("url", page_url))
            body = await probe.body()
            check("WASM is a same-origin static asset (no CDN)", wasm.get("status") == 200 and "wasm" in wasm.get("url", "") and body[:4] == b"\x00asm",
                  f"{len(body)} bytes, magic={body[:4].hex()}, content-length={wasm.get('bytes')}")
            check("worker chunk is a separate static file", assets.get("worker", {}).get("status") == 200, assets.get("worker", {}).get("url", ""))
            check("no external network requests", not external, external[:3])
            check("no 4xx/5xx responses", not bad, bad[:3])
            check("no console errors", not console_errors, console_errors[:3])

            if report:
                print("\nreport:", json.dumps({
                    "elapsedMs": await page.evaluate("window.__cp0ElapsedMs || null"),
                    "kernelLoadMs": report.get("kernelLoadMs"),
                    "stepWrite": report.get("stepWrite"),
                    "stepRead": report.get("stepRead"),
                    "roundTrip": report.get("roundTrip"),
                    "mesh": report.get("mesh"),
                    "built": report.get("built"),
                    "timingsMs": report.get("timingsMs"),
                }, ensure_ascii=False, indent=2))
            await browser.close()
    finally:
        httpd.shutdown()

    failed = [c for c in checks if not c[0]]
    print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    asyncio.run(main())
