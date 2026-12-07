"""Shared harness for the WO-R21-EXTRACTION-QA CP6 browser UAT.

The UAT is split into three stages (A/B/C) so each run stays inside the shell's
execution window; every stage boots the same production build from the
/PKPilot0022/ subpath, drives it with Chromium and writes its own JSON. The
stage results are merged into docs/r21-uat.json.
"""
import functools
import http.server
import json
import os
import shutil
import socketserver
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "test-site"
SHOTS = ROOT / "screenshots"
DOCS = ROOT / "docs"
DOWNLOAD = ROOT / "downloads"
SHOTS.mkdir(exist_ok=True)
DOCS.mkdir(exist_ok=True)
os.environ.setdefault(
    "LD_LIBRARY_PATH", "/workspace/.libs/root:/workspace/.libs:" + os.environ.get("LD_LIBRARY_PATH", "")
)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/", httpd


def publish_build():
    SITE.mkdir(exist_ok=True)
    target = SITE / "PKPilot0022"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(ROOT / "dist", target)
    return target


class Report:
    def __init__(self, stage):
        self.stage = stage
        self.checks = []
        self.metrics = {}

    def check(self, name, condition, detail=""):
        status = "PASS" if condition else "FAIL"
        self.checks.append({"uat": name.split()[0], "status": status, "name": name, "detail": str(detail)})
        print(f"[{status}] {name}{(' — ' + str(detail)) if detail else ''}", flush=True)
        return bool(condition)

    def metric(self, key, value):
        self.metrics[key] = value
        print(f"[METRIC] {key} = {value}", flush=True)

    def save(self, errors, hosts):
        payload = {
            "stage": self.stage,
            "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "url": "/PKPilot0022/",
            "metrics": self.metrics,
            "checks": self.checks,
            "consoleErrors": errors,
            "hosts": sorted(hosts),
            "passed": sum(1 for c in self.checks if c["status"] == "PASS"),
            "failed": sum(1 for c in self.checks if c["status"] == "FAIL"),
        }
        (DOCS / f"r21-uat-{self.stage}.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2))
        failed = payload["failed"]
        print(f"\n{payload['passed']}/{len(self.checks)} checks passed (stage {self.stage})", flush=True)
        for c in self.checks:
            if c["status"] == "FAIL":
                print(f"  FAILED: {c['name']} {c['detail']}", flush=True)
        print("UAT_OK" if failed == 0 else "UAT_FAIL", flush=True)
        return failed == 0


async def boot(p):
    """Start Chromium on the subpath build and return (browser, page, hosts, errors)."""
    publish_build()
    url, httpd = serve(SITE)
    browser = await p.chromium.launch(
        args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"]
    )
    page = await browser.new_page(viewport={"width": 1600, "height": 950})
    hosts = set()
    errors = []
    page.on("request", lambda r: hosts.add(r.url.split("/")[2]))
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on(
        "console",
        lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None,
    )
    await page.goto(f"{url}PKPilot0022/", wait_until="networkidle")
    await page.wait_for_selector('[data-testid="run-button"]', timeout=90000)
    await page.wait_for_timeout(1000)
    for _ in range(60):
        source = await page.evaluate(
            "() => document.querySelector('[data-testid=\"viewport-canvas\"]')?.dataset.meshSource"
        )
        if source == "kernel":
            break
        await page.wait_for_timeout(700)
    return browser, page, hosts, errors, httpd


async def wait_current(page, timeout=240000):
    await page.wait_for_selector(".sb-state.current", timeout=timeout)


async def run_sim(page, rays=None, timeout=240000):
    if rays is not None:
        await page.click('[data-testid="tab-design"]')
        await page.wait_for_timeout(150)
        await page.click('[data-testid="tree-solver"]')
        await page.wait_for_timeout(200)
        field = page.locator('[data-testid="ray-count"]')
        await field.fill(str(rays))
        await field.press("Enter")
        await page.wait_for_timeout(150)
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(150)
    t0 = time.time()
    await page.click('[data-testid="run-button"]')
    await wait_current(page, timeout=timeout)
    return time.time() - t0


async def open_extraction_drawer(page, attempts=3):
    last_error = None
    for attempt in range(attempts):
        try:
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(250 + attempt * 250)
            await page.click('[data-testid="tree-extraction"]')
            await page.wait_for_selector('[data-testid="property-drawer"]', timeout=8000)
            await page.wait_for_timeout(300)
            return
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(500)
    raise last_error


async def drawer_text(page):
    return await page.inner_text('[data-testid="property-drawer"]')


async def set_select(page, testid, label):
    select = page.locator(f'[data-testid="{testid}"]')
    await select.select_option(label=label)
    await page.wait_for_timeout(300)


async def preview_signature(page):
    return await page.evaluate(
        """() => {
            const host = document.querySelector('[data-testid="pattern-preview"]');
            if (!host) return null;
            const canvas = host.tagName === 'CANVAS' ? host : host.querySelector('canvas');
            if (canvas) {
                try {
                    const ctx = canvas.getContext('2d');
                    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                    let sum = 0;
                    for (let i = 0; i < data.length; i += 41) sum = (sum * 31 + data[i]) % 1000000007;
                    return `px:${canvas.width}x${canvas.height}:${sum}`;
                } catch (err) {
                    return 'canvas-err:' + String(err);
                }
            }
            return 'dom:' + host.innerHTML.length + ':' + (host.textContent || '').replace(/\\s+/g, ' ').slice(0, 80);
        }"""
    )


async def kpi_number(page, testid):
    """The KPI card's value only — never the sub line (which carries its own numbers)."""
    locator = page.locator(f'[data-testid="{testid}"] .kpi-value')
    if not await locator.count():
        locator = page.locator(f'[data-testid="{testid}"]')
    text = (await locator.first.inner_text()).strip()
    import re

    match = re.search(r"-?\d+(?:\.\d+)?", text.replace(",", ""))
    return float(match.group(0)) if match else None


async def show_mode(page, mode):
    await page.click('[data-testid="tab-analysis"]')
    await page.wait_for_timeout(250)
    await page.click(f'[data-testid="analysis-mode-{mode}"]')
    await page.wait_for_timeout(350)


async def read_kpi(page, mode, testid, timeout=20.0):
    await show_mode(page, mode)
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if await page.locator(f'[data-testid="{testid}"]').count():
            last = await kpi_number(page, testid)
            if last is not None:
                return last
        await page.wait_for_timeout(400)
    return last


async def boot_common_checks(page, report):
    report.check(
        "UAT-01 production build boots from the /PKPilot0022/ subpath",
        await page.locator(".app").count() == 1,
    )
    source = await page.evaluate(
        "() => document.querySelector('[data-testid=\"viewport-canvas\"]')?.dataset.meshSource"
    )
    report.check(
        "UAT-01 CAD Kernel tessellation is the rendered geometry",
        source == "kernel",
        f"data-mesh-source={source}",
    )
    report.check(
        "UAT-01 the demo opens as Entrance Shielded BLU",
        "Entrance Shielded" in await page.inner_text('[data-testid="blu-presets"]'),
        (await page.inner_text(".project-chip")).strip(),
    )
    return source
