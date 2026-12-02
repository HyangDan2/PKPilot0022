"""LUMINÉA R1.0.0-rc.2 — representative QA capture (Playwright / Chromium).

Produces the seven representative screenshots required by the Work Order into
`downloads/rc2-qa/` and checks the workspace interactions they depend on:
Workspace switching keeps the project state, the drawer opens/closes with the
object selection, a stale result is marked, and the mobile layout uses drawers.

Usage:
    python3 scripts/rc2-qa.py [output-directory]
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
OUT = Path(os.environ.get("RC2_QA_OUT", "/workspace/downloads/rc2-qa"))
CHROME = os.environ.get("RC2_CHROME", "")
# Local test environment: the distribution's Chromium needs its shared libs.
os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.libs/root:" + os.environ.get("LD_LIBRARY_PATH", ""))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(Quiet, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/", httpd


class Report:
    def __init__(self):
        self.rows = []

    def check(self, name, ok, detail=""):
        self.rows.append((ok, name, detail))
        print(f"[{'PASS' if ok else 'FAIL'}] {name}{(' — ' + str(detail)) if detail else ''}")

    def ok(self):
        return all(r[0] for r in self.rows)


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    if (SITE / "PKPilot0022").exists():
        shutil.rmtree(SITE / "PKPilot0022")
    SITE.mkdir(exist_ok=True)
    shutil.copytree(ROOT / "dist", SITE / "PKPilot0022")
    url, httpd = serve(SITE)
    report = Report()
    errors = []

    async with async_playwright() as p:
        launch = {"args": ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"], "env": {**os.environ}}
        if CHROME:
            launch["executable_path"] = CHROME
        browser = await p.chromium.launch(**launch)
        context = await browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = await context.new_page()
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: errors.append(f"console.error: {m.text}") if m.type == "error" else None)
        await page.goto(url + "PKPilot0022/", wait_until="networkidle")
        await page.wait_for_selector('[data-testid="run-button"]', timeout=30000)
        await page.wait_for_timeout(900)

        # 1 — Design default state
        await page.screenshot(path=str(OUT / "01-design-default.png"))
        report.check(
            "Design default: tree + viewport, no property drawer",
            await page.locator('[data-testid="object-tree"]').count() == 1
            and await page.locator('[data-testid="property-drawer"]').count() == 0,
        )
        report.check(
            "Viewport maximised without a drawer (>70 % of the work area)",
            await page.evaluate(
                """() => {
                  const vp = document.querySelector('.viewport-wrap');
                  const main = document.querySelector('.main');
                  if (!vp || !main) return 0;
                  return vp.getBoundingClientRect().width / main.getBoundingClientRect().width;
                }"""
            )
            > 0.7,
        )

        # 2 — Design with the LED property drawer
        await page.click('[data-testid="tree-led"]')
        await page.wait_for_timeout(350)
        report.check(
            "Selecting an object opens the property drawer",
            await page.locator('[data-testid="property-drawer"]').count() == 1,
        )
        await page.screenshot(path=str(OUT / "02-design-led-drawer.png"))
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(300)
        report.check(
            "Clearing the selection closes the drawer",
            await page.locator('[data-testid="property-drawer"]').count() == 0,
        )

        # Run the distribution simulation once for the analysis screenshots
        await page.click('[data-testid="run-button"]')
        await page.wait_for_selector('[data-testid="statusbar"] .sb-state.current', timeout=120000)
        await page.wait_for_timeout(600)
        project_name_before = await page.inner_text(".project-chip")

        # Workspace switching keeps the project state and the result
        await page.click('[data-testid="tab-analysis"]')
        await page.wait_for_timeout(700)
        report.check(
            "Switching to Analysis keeps the project and the result",
            (await page.inner_text(".project-chip")) == project_name_before
            and await page.locator('[data-testid="analysis-kpi"]').count() == 1,
        )
        kpi_counts = [
            await page.locator(f'[data-testid="kpi-{k}"]').count()
            for k in ("coupling", "uniformity-edge", "guided")
        ]
        report.check(
            "Primary KPI band shows the four design KPIs",
            all(c == 1 for c in kpi_counts)
            and await page.locator('[data-testid="mixing-distance"]').count() == 1,
        )
        report.check(
            "Detector heatmap renders detector data",
            await page.locator('[data-testid="detector-heatmap-canvas"]').count() == 1,
        )
        await page.screenshot(path=str(OUT / "05-analysis-heatmap-profile.png"))

        # 3 — Trace, single ray
        await page.click('[data-testid="tab-trace"]')
        await page.wait_for_timeout(400)
        await page.click('[data-testid="mode-single"]')
        await page.wait_for_timeout(200)
        await page.click('[data-testid="run-button"]')
        await page.wait_for_timeout(2500)
        report.check(
            "Single ray run opens the Ray Inspector only for a selected ray",
            await page.locator('[data-testid="ray-inspector"]').count() == 1,
        )
        await page.screenshot(path=str(OUT / "03-trace-single.png"))

        # 4 — Trace, fan
        await page.click('[data-testid="mode-fan"]')
        await page.wait_for_timeout(200)
        await page.click('[data-testid="run-button"]')
        await page.wait_for_timeout(2500)
        await page.screenshot(path=str(OUT / "04-trace-fan.png"))

        # 6 — Sweep, 2D parameter analysis
        await page.click('[data-testid="tab-sweep"]')
        await page.wait_for_timeout(400)
        await page.click('[data-testid="sweep-2d"]')
        for sel, value in (
            ('[data-testid="sweep-rays"]', "300"),
            ('[data-testid="sweep-start-a"]', "4"),
            ('[data-testid="sweep-end-a"]', "6"),
            ('[data-testid="sweep-step-a"]', "1"),
            ('[data-testid="sweep-start-b"]', "0"),
            ('[data-testid="sweep-end-b"]', "0.4"),
            ('[data-testid="sweep-step-b"]', "0.2"),
        ):
            await page.fill(sel, value)
            await page.locator(sel).press("Enter")
        await page.click('[data-testid="sweep-run"]')
        await page.wait_for_selector('[data-testid="sweep-heatmap"]', timeout=180000)
        await page.evaluate(
            """() => {
              for (const sel of ['.sweep-ws', '.sweep-results']) {
                const el = document.querySelector(sel);
                if (el) el.scrollTop = el.scrollHeight;
              }
            }"""
        )
        await page.wait_for_timeout(600)
        report.check(
            "2D sweep shows the parameter heatmap and the case table",
            await page.locator('[data-testid="sweep-heatmap"]').count() == 1
            and await page.locator('[data-testid="sweep-table"] tbody tr').count() >= 6,
        )
        await page.screenshot(path=str(OUT / "06-sweep-2d.png"))

        # Stale marking: change a geometry value, the result must be flagged
        await page.click('[data-testid="tab-design"]')
        await page.wait_for_timeout(300)
        await page.click('[data-testid="tree-lgp"]')
        await page.wait_for_timeout(300)
        await page.fill('[data-testid="lgp-length"]', "31")
        await page.locator('[data-testid="lgp-length"]').press("Enter")
        await page.wait_for_timeout(500)
        report.check(
            "Geometry change marks the result STALE (status bar + project chip)",
            await page.locator(".sb-state.stale").count() == 1
            and await page.locator(".project-chip.is-stale").count() == 1,
        )
        await page.fill('[data-testid="lgp-length"]', "30")
        await page.locator('[data-testid="lgp-length"]').press("Enter")
        await page.wait_for_timeout(300)

        # 7 — Mobile: Design + drawer
        mobile = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mpage = await mobile.new_page()
        await mpage.goto(url + "PKPilot0022/", wait_until="networkidle")
        await mpage.wait_for_selector('[data-testid="run-button"]', timeout=30000)
        await mpage.wait_for_timeout(800)
        await mpage.screenshot(path=str(OUT / "07-mobile-design.png"))
        await mpage.click('[data-testid="mobile-tree"]')
        await mpage.wait_for_timeout(300)
        report.check(
            "Mobile opens the Model Tree as a drawer",
            await mpage.locator(".main.mobile-left .slot-left").count() == 1,
        )
        await mpage.click('[data-testid="tree-led"]')
        await mpage.wait_for_timeout(400)
        await mpage.screenshot(path=str(OUT / "07-mobile-drawer.png"))
        report.check(
            "Mobile shows the property sheet after selecting an object",
            await mpage.locator(".main.mobile-right .slot-right").count() == 1,
        )

        report.check("No console/page errors", len(errors) == 0, errors[:3])
        await browser.close()

    httpd.shutdown()
    print(f"\nScreenshots → {OUT}")
    return report.ok()


if __name__ == "__main__":
    raise SystemExit(0 if asyncio.run(main()) else 1)
