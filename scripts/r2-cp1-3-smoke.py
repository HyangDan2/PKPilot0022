"""LUMINÉA R2 CAD — CP1~CP3 browser smoke (Playwright / Chromium).

Serves the production build from the GitHub Pages subpath `/PKPilot0022/` and
checks the new Part / Guard / Serration / CAD B-Rep surfaces in the real bundle:

  * Part rows and the Part property editor,
  * Guard ON/OFF from the tree (mutates the project, not just the view),
  * Effective Serration editor,
  * CAD B-Rep panel (kernel loads lazily in the Worker), and
  * zero external requests / zero console errors.

Run after `npm run build`:
    python3 scripts/r2-cp1-3-smoke.py
"""
import asyncio
import functools
import http.server
import os
import shutil
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "test-site"
DIST = ROOT / "dist"
os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.libs/root:" + os.environ.get("LD_LIBRARY_PATH", ""))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/", httpd


class Report:
    def __init__(self):
        self.checks = []

    def check(self, name, ok, detail=""):
        self.checks.append((bool(ok), name, detail))
        print(f"[{'PASS' if ok else 'FAIL'}] {name}{(' — ' + str(detail)) if detail else ''}")

    def summary(self):
        failed = [c for c in self.checks if not c[0]]
        print(f"\n{len(self.checks) - len(failed)}/{len(self.checks)} checks passed")
        for _, name, detail in failed:
            print(f"  FAILED: {name} {detail}")
        return not failed


async def main():
    report = Report()
    external = []
    console_errors = []

    target = SITE / "PKPilot0022"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(DIST, target)
    base, httpd = serve(SITE)

    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox"])
        page = await browser.new_page(viewport={"width": 1440, "height": 960})
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on(
            "request",
            lambda r: external.append(r.url)
            if not r.url.startswith(base) and not r.url.startswith("data:") and not r.url.startswith("blob:")
            else None,
        )

        await page.goto(base + "PKPilot0022/", wait_until="networkidle")
        await page.wait_for_selector('[data-testid="viewport-canvas"]', timeout=30000)
        report.check("viewport renders", True)
        report.check("no external requests", len(external) == 0, external[:3])

        # ---- CP1: Part rows and the Part drawer --------------------------------
        report.check(
            "Part rows in the Model Tree",
            await page.locator('[data-testid="tree-part-part-guard-upper"]').count() == 1,
        )
        report.check(
            "LGP keeps its R1 tree row",
            await page.locator('[data-testid="tree-lgp"]').count() == 1,
        )
        await page.click('[data-testid="tree-part-part-guard-upper"]')
        await page.wait_for_selector('[data-testid="part-id"]')
        report.check(
            "Part drawer shows the stable Part ID",
            await page.input_value('[data-testid="part-id"]') == "part-guard-upper",
        )
        drawer_text = await page.inner_text('[data-testid="property-drawer"]')
        report.check("Part drawer shows the Geometry Revision", "Geometry Revision" in drawer_text)

        before = await page.inner_text('[data-testid="tree-part-part-guard-upper"]')
        await page.click('[data-testid="tree-part-part-guard-upper"] .tree-switch')
        await page.wait_for_timeout(250)
        after = await page.inner_text('[data-testid="tree-part-part-guard-upper"]')
        report.check(
            "Guard ON toggles the Part state",
            "OFF" in before and "ON" in after,
            f"{before!r} → {after!r}",
        )
        # Back to the R1 baseline.
        await page.click('[data-testid="tree-part-part-guard-upper"] .tree-switch')
        await page.wait_for_timeout(200)

        # ---- CP3: Serration editor --------------------------------------------
        await page.click('[data-testid="tree-serration"]')
        await page.wait_for_selector('[data-testid="serration-toggle"]')
        expansion = await page.input_value('[data-testid="serration-expansion"]')
        report.check("Serration expansion is ×2 by default", expansion == "2", expansion)
        await page.click('[data-testid="serration-toggle"]')
        await page.wait_for_timeout(200)
        report.check(
            "Serration toggle updates the tree summary",
            "ON" in await page.inner_text('[data-testid="tree-serration"]'),
        )

        # ---- CP1: CAD B-Rep panel in the Worker -------------------------------
        await page.click('[data-testid="tree-lgp"]')
        await page.wait_for_timeout(300)
        opened = False
        for label in await page.locator(".section-toggle .section-title").all():
            if "CAD B-Rep" in await label.inner_text():
                await label.click()
                opened = True
                break
        report.check("CAD B-Rep panel exists", opened)
        if opened:
            await page.click('[data-testid="cad-sync"]')
            try:
                await page.wait_for_selector(".cad-parts", timeout=120000)
                panel = await page.inner_text('[data-testid="cad-brep-panel"]')
                report.check("Kernel-side Part B-Rep cache filled", "rev 1" in panel, panel[:160])
                report.check("Native modeling writes no STEP", "STEP write 0" in panel, panel[:160])
            except Exception as exc:  # noqa: BLE001
                report.check("Kernel-side Part B-Rep cache filled", False, str(exc)[:200])

        report.check("no console errors", len(console_errors) == 0, console_errors[:3])
        await browser.close()
    httpd.shutdown()
    return report


if __name__ == "__main__":
    report = asyncio.run(main())
    raise SystemExit(0 if report.summary() else 1)
