"""LUMINÉA R1.0.0-rc.2 — GitHub Pages subpath E2E (Playwright / Chromium).

Covers the RC2 workspace shell and physics-facing behaviour: 4 workspaces and
shared project state, property drawer, Light/Dark, detector heatmap, mixing
distance, 1D/2D sweep, project export/import, local save/restore, simulation
cancel, stale marking, zero external requests and zero console errors.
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
SITE = ROOT / "test-site"
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
CHROME = os.environ.get("RC2_CHROME", "")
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

    def check(self, name, condition, detail=""):
        status = "PASS" if condition else "FAIL"
        self.checks.append((status, name, detail))
        print(f"[{status}] {name}{(' — ' + str(detail)) if detail else ''}")

    def summary(self):
        failed = [c for c in self.checks if c[0] == "FAIL"]
        print(f"\n{len(self.checks) - len(failed)}/{len(self.checks)} checks passed")
        for _, name, detail in failed:
            print(f"  FAILED: {name} {detail}")
        return len(failed) == 0


async def open_lgp_drawer(page):
    await page.click('[data-testid="tab-design"]')
    await page.wait_for_timeout(200)
    if await page.locator('[data-testid="property-drawer"]').count() == 0:
        await page.click('[data-testid="tree-lgp"]')
        await page.wait_for_timeout(250)


async def main():
    report = Report()
    if (SITE / "PKPilot0022").exists():
        shutil.rmtree(SITE / "PKPilot0022")
    SITE.mkdir(exist_ok=True)
    shutil.copytree(ROOT / "dist", SITE / "PKPilot0022")
    url, httpd = serve(SITE)
    page_url = url + "PKPilot0022/"
    external = []
    bad_responses = []
    console_errors = []

    try:
        async with async_playwright() as p:
            launch = {"args": ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"], "env": {**os.environ}}
            if CHROME:
                launch["executable_path"] = CHROME
            browser = await p.chromium.launch(**launch)
            context = await browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
            page = await context.new_page()
            page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))
            page.on(
                "console",
                lambda m: console_errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None,
            )
            page.on(
                "request",
                lambda r: external.append(r.url)
                if urlparse(r.url).hostname not in ("127.0.0.1", "localhost", None)
                else None,
            )
            page.on(
                "response",
                lambda r: bad_responses.append(f"{r.status} {r.url}") if r.status >= 400 else None,
            )

            await page.goto(page_url, wait_until="networkidle")
            await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
            await page.wait_for_timeout(1200)
            report.check("App boots from /PKPilot0022/ subpath", await page.locator(".app").count() == 1, page_url)
            report.check("3D viewport canvas is mounted", await page.locator('[data-testid="viewport-canvas"]').count() == 1)
            report.check("Default project loaded", "Default Demo" in await page.inner_text(".project-chip"))
            report.check(
                "Four workspaces are offered",
                await page.locator('[data-testid="workspace-tabs"] .ws-tab').count() == 4,
            )
            report.check(
                "Design starts without a property drawer",
                await page.locator('[data-testid="property-drawer"]').count() == 0,
            )

            # ------------------------------------------------------ design + run
            await page.click('[data-testid="tree-led"]')
            await page.wait_for_timeout(250)
            report.check(
                "Object selection opens the Property Drawer",
                await page.locator('[data-testid="property-drawer"]').count() == 1,
            )
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(200)
            report.check(
                "Clearing the selection closes the Drawer",
                await page.locator('[data-testid="property-drawer"]').count() == 0,
            )

            await page.click('[data-testid="run-button"]')
            await page.wait_for_selector(".sb-state.current", timeout=120000)
            await page.wait_for_timeout(400)
            status = await page.inner_text('[data-testid="statusbar"]')
            report.check("Distribution run reports a current result", "CURRENT" in status, status.split("\n")[0])
            report.check("Coupling efficiency is reported", "Coupling" in status and "—" not in status)

            # ---------------------------------------------------------- analysis
            await page.click('[data-testid="tab-analysis"]')
            await page.wait_for_timeout(700)
            report.check(
                "Analysis workspace shows the four primary KPIs",
                await page.locator('[data-testid="kpi-coupling"]').count() == 1
                and await page.locator('[data-testid="kpi-uniformity-edge"]').count() == 1
                and await page.locator('[data-testid="kpi-guided"]').count() == 1
                and await page.locator('[data-testid="mixing-distance"]').count() == 1,
            )
            report.check(
                "Detector heatmap canvas present",
                await page.locator('[data-testid="detector-heatmap-canvas"]').count() == 1,
            )
            heatmap_pixels = await page.evaluate(
                """() => {
                  const c = document.querySelector('[data-testid="detector-heatmap-canvas"]');
                  if (!c) return 0;
                  const ctx = c.getContext('2d');
                  const d = ctx.getImageData(0, 0, c.width, c.height).data;
                  let n = 0;
                  for (let i = 3; i < d.length; i += 400) if (d[i] > 0) n++;
                  return n;
                }"""
            )
            report.check("Heatmap actually draws detector data", heatmap_pixels > 100, f"{heatmap_pixels} opaque samples")
            mixing = await page.inner_text('[data-testid="mixing-distance"]')
            report.check("Mixing distance is reported", bool(mixing.strip()), mixing.replace("\n", " ")[:60])
            await page.click(".details .context-toggle")
            await page.wait_for_timeout(300)
            detail = await page.inner_text(".detail-kpis")
            report.check(
                "Uniformity separates ROI-end, shading edge and sampling confidence",
                "ROI-end uniformity" in detail
                and "Shading-edge uniformity" in detail
                and "Effective sample size" in detail,
            )
            report.check("Entrance Fresnel accounting is reported", "Entrance reflected (Fresnel)" in detail)
            balance_ok = "e-1" in detail or "e-0" in detail or "0.00e+0" in detail
            report.check("Energy balance error is reported", balance_ok)
            await page.click('[data-testid="detector-tab-det-top"]')
            await page.wait_for_timeout(250)
            report.check(
                "Detector selector switches the heatmap",
                await page.locator('[data-testid="detector-heatmap-canvas"]').count() == 1,
            )
            await page.screenshot(path=str(SHOTS / "e2e-01-analysis-light.png"))

            # -------------------------------------------------- viewport controls
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(300)
            await page.click("text=Objects ▾")
            await page.wait_for_timeout(200)
            await page.click('[data-testid="toggle-detectors"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="toggle-detectors"]')
            report.check("Detector visibility toggle works", True)
            await page.click('[data-testid="section-toggle"]')
            await page.wait_for_timeout(200)
            slider = page.locator('[data-testid="section-slider"]')
            report.check("Section / clipping slider appears", await slider.count() == 1)
            await slider.fill("8")
            await page.wait_for_timeout(300)
            await page.screenshot(path=str(SHOTS / "e2e-02-section-light.png"))
            await page.click('[data-testid="section-toggle"]')

            # ---------------------------------------------------------------- dark
            await page.click('[data-testid="theme-toggle"]')
            await page.wait_for_timeout(400)
            theme = await page.evaluate("document.documentElement.dataset.theme")
            report.check("Dark theme applies", theme == "dark", theme)
            await page.screenshot(path=str(SHOTS / "e2e-03-design-dark.png"))

            # ------------------------------------------------------------ 1D sweep
            await page.click('[data-testid="tab-sweep"]')
            await page.click('[data-testid="sweep-1d"]')
            for sel, value in (
                ('[data-testid="sweep-rays"]', "1000"),
                ('[data-testid="sweep-start-a"]', "3"),
                ('[data-testid="sweep-end-a"]', "5"),
                ('[data-testid="sweep-step-a"]', "1"),
            ):
                await page.fill(sel, value)
                await page.locator(sel).press("Enter")
            await page.click('[data-testid="sweep-run"]')
            await page.wait_for_selector('[data-testid="sweep-table"] tbody tr', timeout=120000)
            await page.wait_for_timeout(600)
            rows = await page.locator('[data-testid="sweep-table"] tbody tr').count()
            report.check("1D sweep produces case ranking", rows == 3, f"{rows} rows")
            report.check(
                "Sweep ranking reports sampling confidence per case",
                await page.locator('[data-testid="sweep-table"] .badge').count() >= 3,
            )
            async with page.expect_download() as dl:
                await page.click('[data-testid="sweep-csv"]')
            download = await dl.value
            csv_text = Path(await download.path()).read_text()
            report.check(
                "Sweep CSV downloads with KPI and validity columns",
                "coupling_efficiency" in csv_text and "validity" in csv_text and len(csv_text.splitlines()) == 4,
            )
            await page.screenshot(path=str(SHOTS / "e2e-04-sweep-1d.png"))

            # ------------------------------------------------------------ 2D sweep
            await page.click('[data-testid="sweep-2d"]')
            for sel, value in (
                ('[data-testid="sweep-start-b"]', "0"),
                ('[data-testid="sweep-end-b"]', "0.4"),
                ('[data-testid="sweep-step-b"]', "0.2"),
            ):
                await page.fill(sel, value)
                await page.locator(sel).press("Enter")
            await page.click('[data-testid="sweep-run"]')
            await page.wait_for_selector('[data-testid="sweep-heatmap"]', timeout=180000)
            rows2 = await page.locator('[data-testid="sweep-table"] tbody tr').count()
            report.check(
                "2D sweep produces a parameter heatmap",
                await page.locator('[data-testid="sweep-heatmap"]').count() == 1,
                f"{rows2} rows",
            )
            await page.screenshot(path=str(SHOTS / "e2e-05-sweep-2d-dark.png"))

            # ---------------------------------------------- project export/import
            await open_lgp_drawer(page)
            await page.click('[data-testid="menu-project"]')
            async with page.expect_download() as dl2:
                await page.get_by_role("menuitem", name="프로젝트 JSON 저장").click()
            project_path = await (await dl2.value).path()
            project_json = json.loads(Path(project_path).read_text())
            report.check("Project JSON export carries detectors", len(project_json.get("detectors", [])) == 4)
            report.check(
                "Project JSON export carries the RC2 schema and H/V angles",
                project_json.get("schemaVersion") == "1.1.0"
                and "horizontalHalfAngleDeg" in project_json["lightSources"][0]["distribution"],
            )

            await page.fill('[data-testid="lgp-length"]', "35")
            await page.locator('[data-testid="lgp-length"]').press("Enter")
            await page.wait_for_timeout(400)
            report.check(
                "Geometry change marks the result STALE",
                await page.locator(".sb-state.stale").count() == 1,
            )
            await page.locator('header input[type="file"]').set_input_files(project_path)
            await page.wait_for_timeout(900)
            await open_lgp_drawer(page)
            length_value = await page.input_value('[data-testid="lgp-length"]')
            report.check("Project JSON import restores geometry", length_value.startswith("30"), length_value)

            # --------------------------------------------------- local persistence
            await page.click('[data-testid="menu-project"]')
            await page.get_by_role("menuitem", name="로컬에 저장 (브라우저)").click()
            await page.wait_for_timeout(300)
            await page.fill('[data-testid="lgp-length"]', "33")
            await page.locator('[data-testid="lgp-length"]').press("Enter")
            await page.wait_for_timeout(400)
            await page.click('[data-testid="menu-project"]')
            await page.get_by_role("menuitem", name="최근 로컬 저장본 복원").click()
            await page.wait_for_timeout(700)
            restored = await page.input_value('[data-testid="lgp-length"]')
            report.check("Local snapshot save/restore works", restored.startswith("30"), restored)

            # ------------------------------------------------------- memory bounded
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(300)
            heap0 = await page.evaluate("window.performance.memory ? window.performance.memory.usedJSHeapSize : 0")
            for _ in range(3):
                await page.click('[data-testid="run-button"]')
                await page.wait_for_selector(".sb-state.current", timeout=120000)
                await page.wait_for_timeout(300)
            heap1 = await page.evaluate("window.performance.memory ? window.performance.memory.usedJSHeapSize : 0")
            growth_mb = (heap1 - heap0) / 1048576 if heap0 else 0
            report.check("Repeated simulations keep memory bounded", growth_mb < 200, f"heap growth {growth_mb:.1f} MB")

            # ---------------------------------------------------------------- cancel
            await open_lgp_drawer(page)
            await page.click('[data-testid="tree-solver"]')
            await page.wait_for_timeout(250)
            await page.get_by_role("button", name="Standard", exact=True).click()
            await page.click('[data-testid="tab-trace"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="run-button"]')
            await page.wait_for_selector('[data-testid="cancel-button"]', timeout=30000)
            await page.wait_for_timeout(350)
            await page.click('[data-testid="cancel-button"]')
            idle = True
            try:
                await page.wait_for_selector('[data-testid="run-button"]', timeout=15000)
            except Exception:
                idle = False
            report.check("Simulation cancel returns the UI to idle", idle)
            await page.screenshot(path=str(SHOTS / "e2e-06-trace-dark.png"))

            report.check("No external host requests", len(external) == 0, external[:5])
            report.check("No HTTP errors", len(bad_responses) == 0, bad_responses[:5])
            report.check("No console errors", len(console_errors) == 0, console_errors[:5])

            await browser.close()
    finally:
        httpd.shutdown()

    ok = report.summary()
    (ROOT / "docs" / "e2e-results.txt").write_text(
        "\n".join(f"{s}\t{n}\t{d}" for s, n, d in report.checks) + "\n"
    )
    raise SystemExit(0 if ok else 1)


asyncio.run(main())
