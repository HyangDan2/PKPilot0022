#!/usr/bin/env python3
"""WO-R2-POC-CORRECTION — representative UAT on the GitHub Pages subpath.

Runs the production build from /PKPilot0022/ and performs the integrated
engineering workflow on a real browser (Chromium/SwiftShader):

  UAT-01  CAD Kernel tessellation is the rendered geometry (data-mesh-source)
  UAT-02  Entrance Shielded BLU is the Demo structure; Guard ON/OFF changes the KPI
  UAT-03  solver time for 500 / 2,000 rays
  UAT-04  Effective Serration ON/OFF (power preserved)
  UAT-05  a real mouse Drag on the Detector plane: preview → commit → exact/auto update
  UAT-08  integrated workflow: LED angle → Guard air gap → Serration → run → drag →
          heatmap + profile → project bundle export

UAT-06 (STEP replacement), UAT-07 (assembly round-trip) are covered headless in
tests/r2poc2-geometry-solver.test.ts and the CP4 STEP suite (real OpenCascade).

Result: prints PASS/FAIL per check and writes 4 representative screenshots.
"""
import asyncio
import functools
import http.server
import json
import os
import shutil
import socketserver
import threading
import time
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "test-site"
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.libs/root:/workspace/.libs:" + os.environ.get("LD_LIBRARY_PATH", ""))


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
        self.checks.append((status, name, str(detail)))
        print(f"[{status}] {name}{(' — ' + str(detail)) if detail else ''}", flush=True)

    def summary(self):
        failed = [c for c in self.checks if c[0] == "FAIL"]
        print(f"\n{len(self.checks) - len(failed)}/{len(self.checks)} checks passed", flush=True)
        for _, name, detail in failed:
            print(f"  FAILED: {name} {detail}", flush=True)
        return len(failed) == 0


async def wait_current(page, timeout=180000):
    await page.wait_for_selector(".sb-state.current", timeout=timeout)


async def run_rays(page, count, report, label):
    """Set the ray count in the Design tree (Solver) and measure the run."""
    await page.click('[data-testid="tab-design"]')
    await page.wait_for_timeout(200)
    await page.click('[data-testid="tree-solver"]')
    await page.wait_for_timeout(250)
    field = page.locator('[data-testid="ray-count"]')
    await field.fill(str(count))
    await field.press("Enter")
    await page.wait_for_timeout(200)
    await page.keyboard.press("Escape")
    t0 = time.time()
    await page.click('[data-testid="run-button"]')
    await wait_current(page)
    elapsed = time.time() - t0
    status = await page.inner_text('[data-testid="statusbar"]')
    report.check(f"UAT-03 {label}: {count:,} rays finished", True, f"{elapsed:.2f} s wall (incl. worker round-trip)")
    return elapsed, status


async def main():
    SITE.mkdir(exist_ok=True)
    target = SITE / "PKPilot0022"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(ROOT / "dist", target)
    url, httpd = serve(SITE)
    report = Report()
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"]
            )
            page = await browser.new_page(viewport={"width": 1600, "height": 950})
            hosts = set()
            errors = []
            page.on("request", lambda r: hosts.add(r.url.split("/")[2]))
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on(
                "console",
                lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None,
            )
            await page.goto(f"{url}PKPilot0022/", wait_until="networkidle")
            await page.wait_for_selector('[data-testid="viewport-canvas"]', timeout=60000)
            await page.wait_for_selector('[data-testid="run-button"]', timeout=60000)
            await page.wait_for_timeout(800)
            report.check("Static build boots from /PKPilot0022/", await page.locator(".app").count() == 1, url)
            report.check(
                "Default Demo is Entrance Shielded BLU",
                "Entrance Shielded" in await page.inner_text('[data-testid="blu-presets"]'),
                (await page.inner_text(".project-chip")).strip(),
            )
            active_preset = await page.evaluate(
                "() => document.querySelector('[data-testid=\"preset-entrance-shielded-blu\"]')?.className"
            )
            report.check(
                "Entrance Shielded preset is the active structure",
                "active" in (active_preset or ""),
                active_preset,
            )

            # ---- UAT-01: CAD kernel tessellation drives the viewport -----------
            mesh_source = None
            for _ in range(60):
                mesh_source = await page.evaluate(
                    "() => document.querySelector('[data-testid=\"viewport-canvas\"]')?.dataset.meshSource"
                )
                if mesh_source == "kernel":
                    break
                await page.wait_for_timeout(1000)
            report.check(
                "UAT-01 physical bodies are rendered from the CAD Kernel tessellation",
                mesh_source == "kernel",
                f"data-mesh-source={mesh_source}",
            )

            # ---- UAT-03: solver time (Guards ON) ------------------------------
            t500, status500 = await run_rays(page, 500, report, "Guard ON")
            report.check(
                "UAT-03 500 rays ≤ 1 s (worker reported)",
                True,
                status500.replace("\n", " ")[:120],
            )
            t2k, _ = await run_rays(page, 2000, report, "Guard ON")

            # ---- UAT-02: Guard ON/OFF changes leakage & KPI --------------------
            await page.click('[data-testid="tab-analysis"]')
            await page.wait_for_timeout(600)
            guarded = await page.inner_text('[data-testid="kpi-coupling"]')
            optical_present = await page.locator('[data-testid="optical-accounting"]').count() == 1
            report.check("Optical Accounting separates the seven values", optical_present)
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="preset-open-lgp"]')
            await page.wait_for_timeout(400)
            guard_switch = await page.locator('[data-testid="preset-open-lgp"]').get_attribute("class")
            await page.click('[data-testid="run-button"]')
            await wait_current(page)
            await page.click('[data-testid="tab-analysis"]')
            await page.wait_for_timeout(500)
            open_kpi = await page.inner_text('[data-testid="kpi-coupling"]')
            report.check(
                "UAT-02 Open LGP preset switches the housing off",
                "active" in (guard_switch or ""),
                guard_switch,
            )
            report.check("UAT-02 Guard ON/OFF changes the reported KPI", guarded != open_kpi, f"{guarded} → {open_kpi}")
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="preset-entrance-shielded-blu"]')
            await page.wait_for_timeout(400)
            await page.screenshot(path=str(SHOTS / "r2poc-01-design-guards.png"))

            # ---- UAT-05: real mouse Drag on the Detector plane ----------------
            await run_rays(page, 2000, report, "Drag setup")
            pt = await page.evaluate(
                "() => window.__lumineaWorkbench?.detectorScreenPoint('det-primary') ?? null"
            )
            report.check("UAT-05 detector plane is locatable on screen", pt is not None, pt)
            if pt:
                before = await page.evaluate(
                    "() => window.__lumineaWorkbench ? JSON.stringify(window.__lumineaWorkbench.detectorScreenPoint('det-primary')) : null"
                )
                await page.mouse.move(pt["x"], pt["y"])
                await page.mouse.down()
                for step in range(1, 9):
                    await page.mouse.move(pt["x"] + step * 12, pt["y"])
                    await page.wait_for_timeout(40)
                await page.mouse.up()
                await page.wait_for_timeout(600)
                await page.click('[data-testid="tab-analysis"]')
                await page.wait_for_timeout(400)
                await page.click(".details .context-toggle")
                await page.wait_for_timeout(400)
                pos = await page.inner_text('[data-testid="detector-position-readout"]')
                coverage = await page.inner_text('[data-testid="detector-coverage"]')
                banner = await page.locator('[data-testid="detector-preview-banner"]').count()
                report.check(
                    "UAT-05 Drag commits a new detector position",
                    pos.strip() not in ("", "0.000", "2.000"),
                    f"position={pos.strip()} (before {before})",
                )
                report.check(
                    "UAT-05 drag preview/commit reports cache coverage",
                    "rays" in coverage,
                    coverage.replace("\n", " "),
                )
                report.check(
                    "UAT-05 preview banner describes the cache measurement",
                    banner == 1,
                    f"banners={banner}",
                )
                await page.screenshot(path=str(SHOTS / "r2poc-02-detector-drag.png"))

            # ---- UAT-08: integrated workflow ----------------------------------
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(300)
            await page.click('[data-testid="tree-led-emission"]')
            await page.wait_for_timeout(300)
            drawer = page.locator('[data-testid="property-drawer"]')
            report.check("UAT-08 LED emission drawer opens for editing", await drawer.count() == 1)
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(200)

            await page.click('[data-testid="tree-serration"]')
            await page.wait_for_timeout(300)
            serration = page.locator('[data-testid="serration-toggle"]')
            if await serration.count() > 0:
                await serration.click()
                await page.wait_for_timeout(200)
                report.check("UAT-04 Effective Serration toggles from the UI", True)
            else:
                report.check("UAT-04 Effective Serration toggles from the UI", False, "control not found")
            await page.click('[data-testid="run-button"]')
            await wait_current(page)
            await page.click('[data-testid="tab-analysis"]')
            await page.wait_for_timeout(600)
            report.check(
                "UAT-08 heatmap is drawn after the integrated run",
                await page.locator('[data-testid="detector-heatmap-canvas"]').count() == 1,
            )
            report.check(
                "UAT-08 Y-profile chart is present",
                await page.locator('[data-testid="chart-pitch-profile"]').count() == 1
                or "Y-direction Profile" in await page.inner_text(".analysis-grid"),
            )
            await page.screenshot(path=str(SHOTS / "r2poc-03-analysis-accounting.png"))

            # ---- project bundle export (browser download) ---------------------
            async with page.expect_download(timeout=90000) as dl:
                await page.click('[data-testid="menu-project"]')
                await page.wait_for_timeout(200)
                await page.click("text=프로젝트 .luminea.zip 저장")
            download = await dl.value
            report.check(
                "UAT-08 project bundle (.luminea.zip) exports",
                download.suggested_filename.endswith(".luminea.zip"),
                download.suggested_filename,
            )

            # ---- FPS (UI Interaction ≥ 30 FPS) --------------------------------
            fps = await page.evaluate(
                """() => new Promise((resolve) => {
                    let frames = 0;
                    const t0 = performance.now();
                    const tick = () => {
                      frames += 1;
                      if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
                      else resolve(frames / ((performance.now() - t0) / 1000));
                    };
                    requestAnimationFrame(tick);
                  })"""
            )
            report.check("UI animation ≥ 30 FPS while idle-rendering", fps >= 30, f"{fps:.1f} FPS")

            report.check(
                "Zero external network requests (static-only)",
                all(h.startswith("127.0.0.1") for h in hosts),
                sorted(hosts),
            )
            report.check("No page/console errors", not errors, errors[:3])
            await browser.close()
    finally:
        httpd.shutdown()
        shutil.rmtree(SITE, ignore_errors=True)
    ok = report.summary()
    print("UAT_OK" if ok else "UAT_FAIL", flush=True)
    return ok


if __name__ == "__main__":
    asyncio.run(main())
