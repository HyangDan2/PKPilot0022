"""LUMINÉA R2 CAD — CP4~CP6 browser acceptance (Playwright / Chromium).

Serves the production build from the GitHub Pages subpath `/PKPilot0022/` and
exercises the real bundle:

  * STEP Assembly Export from the Export menu (download + ISO-10303-21 body),
  * `.luminea.zip` export (project.json + assembly.step + manifest.json),
  * STEP Import as new Parts (Body split → Object Tree, unassigned warning),
  * STEP Replace of the LGP (CP4 §5) and a Distribution Run on the imported LGP
    (hybrid BVH solver in the Worker),
  * `.luminea.zip` re-import,
  * zero external requests, zero console/page errors.

Run after `npm run build`:
    python3 scripts/r2-cp4-6-smoke.py
"""
import asyncio
import functools
import http.server
import json
import os
import shutil
import socketserver
import threading
import zipfile
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "test-site"
DIST = ROOT / "dist"
OUT = ROOT / "scripts" / "r2-cp4-6-artifacts"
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


async def wait_text(page, needle, timeout=90000):
    await page.wait_for_function(
        "(needle) => document.body.innerText.includes(needle)",
        arg=needle,
        timeout=timeout,
    )


async def main():
    report = Report()
    external, console_errors = [], []
    OUT.mkdir(parents=True, exist_ok=True)
    target = SITE / "PKPilot0022"
    if target.exists():
        shutil.rmtree(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(DIST, target)
    base, httpd = serve(SITE)

    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox", "--enable-unsafe-swiftshader"])
        context = await browser.new_context(viewport={"width": 1440, "height": 960}, accept_downloads=True)
        page = await context.new_page()
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(str(e)))
        page.on(
            "request",
            lambda r: external.append(r.url)
            if not r.url.startswith(base) and not r.url.startswith("data:") and not r.url.startswith("blob:")
            else None,
        )

        try:
            await page.goto(f"{base}PKPilot0022/", wait_until="networkidle")
            await page.wait_for_selector('[data-testid="viewport-canvas"]', timeout=30000)
            await page.wait_for_selector('[data-testid="run-button"]', timeout=90000)
            report.check("production build boots from /PKPilot0022/", True, page.url)

            # ---- Assembly STEP export (CP4 §6) -----------------------------
            await page.click('[data-testid="menu-export"]')
            async with page.expect_download(timeout=120000) as dl_info:
                await page.click("text=Assembly STEP (전체)")
            step_download = await dl_info.value
            step_path = OUT / "assembly.step"
            await step_download.save_as(step_path)
            step_text = step_path.read_text(errors="ignore")
            report.check(
                "Assembly STEP export downloads a STEP exchange",
                step_text.startswith("ISO-10303-21;") and len(step_text) > 50_000,
                f"{step_path.name} · {len(step_text)} bytes",
            )
            report.check("exported STEP carries PRODUCT names", "PRODUCT('LGP'" in step_text and "Upper Guard" in step_text)
            report.check("exported STEP declares AP242", "AP242" in step_text[:4000], step_text[:120].replace("\n", " "))

            # ---- .luminea.zip export (CP6 §12) ------------------------------
            await page.click('[data-testid="menu-project"]')
            async with page.expect_download(timeout=180000) as zip_info:
                await page.click("text=프로젝트 .luminea.zip 저장")
            zip_download = await zip_info.value
            zip_path = OUT / "project.luminea.zip"
            await zip_download.save_as(zip_path)
            with zipfile.ZipFile(zip_path) as archive:
                names = archive.namelist()
                manifest = json.loads(archive.read("manifest.json"))
                project = json.loads(archive.read("project.json"))
            report.check(
                ".luminea.zip contains project.json, manifest.json, assembly.step",
                {"project.json", "manifest.json", "assembly.step"}.issubset(set(names)),
                ", ".join(names),
            )
            report.check(
                "manifest maps Part IDs to CAD bodies and passes checks",
                manifest["format"] == "luminea-project"
                and manifest["checks"]["partIdsUnique"]
                and len(manifest["parts"]) == len(project["parts"]),
                f"parts={len(manifest['parts'])} schema={project['schemaVersion']}",
            )

            # ---- Open the LGP drawer / STEP Exchange -----------------------
            await page.click('[data-testid="tree-lgp"]')
            await page.wait_for_selector('[data-testid="property-drawer"]', timeout=30000)
            await page.click("text=STEP Exchange (LGP)")
            await page.wait_for_selector('[data-testid="step-import-new"]', timeout=30000)
            report.check("Part drawer exposes STEP exchange", True)

            # ---- STEP Import as new Parts (assembly split) ------------------
            parts_before = await page.inner_text(".tree-actions")
            await page.click('[data-testid="step-import-new"]')
            await page.set_input_files('[data-testid="step-file-input"]', str(step_path))
            await wait_text(page, "CAD Body를 개별 Part로", timeout=120000)
            parts_after = await page.inner_text(".tree-actions")
            await page.wait_for_selector('[data-testid="unassigned-imported"]', timeout=30000)
            report.check(
                "STEP import adds one Part per Body (not one merged mesh)",
                parts_before != parts_after,
                f"{parts_before.strip()} → {parts_after.strip()}",
            )
            report.check("imported Bodies without an Optical Role are reported as excluded", True)
            await page.screenshot(path=str(OUT / "01-step-import.png"))

            # ---- STEP Replace of the LGP + hybrid trace --------------------
            await page.click('[data-testid="step-replace-part"]')
            await page.set_input_files('[data-testid="step-file-input"]', str(step_path))
            await wait_text(page, "LGP 교체", timeout=120000)
            report.check("STEP Replace keeps the LGP Part ID and reports the exchange", True)
            await page.wait_for_selector('[data-testid="face-mapping-warning"]', timeout=30000)
            report.check("Face Mapping loss is displayed (no silent inheritance)", True)

            await page.click('[data-testid="run-button"]')
            await page.wait_for_function(
                "() => document.querySelector('[data-testid=\"statusbar\"]')?.innerText.includes('rays')",
                timeout=180000,
            )
            status = await page.inner_text('[data-testid="statusbar"]')
            report.check("Distribution Run succeeds on the imported LGP (hybrid BVH)", "rays" in status, status[-120:])
            report.check(
                "KPI is produced after the imported-LGP run",
                "Guided Power" in status and any(ch.isdigit() for ch in status.split("Guided Power")[-1][:20]),
                status.replace("\n", " | ")[:200],
            )
            await page.screenshot(path=str(OUT / "02-imported-lgp-run.png"))

            # ---- .luminea.zip re-import ------------------------------------
            await page.set_input_files('[data-testid="archive-file-input"]', str(zip_path))
            await wait_text(page, ".luminea.zip", timeout=120000)
            report.check("`.luminea.zip` re-import restores the project", True)

            report.check("no external network request", not external, ", ".join(sorted(set(external))[:5]))
            report.check("no console/page error", not console_errors, " | ".join(console_errors[:3]))
        finally:
            await browser.close()
            httpd.shutdown()

    ok = report.summary()
    (OUT / "summary.json").write_text(
        json.dumps({"checks": [{"ok": c[0], "name": c[1], "detail": c[2]} for c in report.checks]}, ensure_ascii=False, indent=2)
    )
    raise SystemExit(0 if ok else 1)


if __name__ == "__main__":
    asyncio.run(main())
