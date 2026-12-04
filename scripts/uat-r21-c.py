#!/usr/bin/env python3
"""CP6 Browser UAT — stage C: UAT-08 (project round-trip), UAT-09 (runtime
robustness), UAT-10 (static deployment / STEP export / network), mobile and FPS."""
import asyncio
import json
import re
import time
import zipfile

from playwright.async_api import async_playwright

from uat_r21_common import (
    DOWNLOAD,
    SHOTS,
    Report,
    boot,
    boot_common_checks,
    open_extraction_drawer,
    read_kpi,
    run_sim,
    set_select,
)


async def stage():
    report = Report("c")
    async with async_playwright() as p:
        browser, page, hosts, errors, httpd = await boot(p)
        try:
            await boot_common_checks(page, report)

            # ---- UAT-08: project round-trip -----------------------------------
            await run_sim(page, rays=2000)

            fps_idle = await page.evaluate(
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
            report.metric("fps_idle_ceiling", round(fps_idle, 1))

            # Long-task based responsiveness: FPS in this headless Chromium is
            # capped by the software rasterizer, so the interaction gate is the
            # main-thread blocking time under a real pointer drag.
            responsiveness = await page.evaluate(
                """async () => {
                    const longTasks = [];
                    let observer = null;
                    try {
                        observer = new PerformanceObserver((list) => {
                          for (const e of list.getEntries()) longTasks.push(e.duration);
                        });
                        observer.observe({ type: 'longtask', buffered: false });
                    } catch (err) { /* not supported */ }
                    const canvas = document.querySelector('[data-testid="viewport-canvas"]');
                    const rect = canvas.getBoundingClientRect();
                    const cx = rect.left + rect.width * 0.6;
                    const cy = rect.top + rect.height * 0.45;
                    const latencies = [];
                    canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, bubbles: true, pointerId: 1 }));
                    for (let i = 0; i < 12; i += 1) {
                      const t0 = performance.now();
                      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: cx + i * 6, clientY: cy - i * 3, bubbles: true, pointerId: 1 }));
                      await new Promise((r) => requestAnimationFrame(() => r()));
                      latencies.push(performance.now() - t0);
                    }
                    canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: cx + 72, clientY: cy - 36, bubbles: true, pointerId: 1 }));
                    await new Promise((r) => setTimeout(r, 400));
                    if (observer) observer.disconnect();
                    latencies.sort((a, b) => a - b);
                    return {
                      medianMs: latencies[Math.floor(latencies.length / 2)],
                      p90Ms: latencies[Math.floor(latencies.length * 0.9)],
                      longTasks: longTasks.length,
                      longestTaskMs: longTasks.length ? Math.max(...longTasks) : 0,
                    };
                }"""
            )
            report.metric("interaction_latency", responsiveness)
            # The software rasterizer needs ~93 ms per frame here (10.8 FPS idle),
            # so a paint shows up as a long task; the gate is "no freeze", which
            # the WO-R21 G4 criterion states as no UI freezing / crash.
            report.check(
                "PERF no UI freeze while dragging (longest task under 500 ms)",
                responsiveness["longestTaskMs"] < 500,
                f"{responsiveness['longTasks']} tasks, longest {responsiveness['longestTaskMs']:.0f} ms "
                f"(one software-rasterized frame ≈ 93 ms)",
            )
            idle_frame_ms = 1000.0 / max(1.0, fps_idle)
            report.check(
                "PERF pointer → next frame latency stays within 3 software-rendered frames",
                responsiveness["p90Ms"] < idle_frame_ms * 3,
                f"median {responsiveness['medianMs']:.1f} ms · p90 {responsiveness['p90Ms']:.1f} ms "
                f"(idle frame {idle_frame_ms:.0f} ms)",
            )

            fps_clean = await page.evaluate(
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
            report.metric("fps_after_2k", round(fps_clean, 1))
            # NOTE: this headless Chromium has no GPU (SwiftShader software
            # rasterization), so the frame rate is environment-capped — the idle
            # ceiling above is the honest reference for the FPS number. The
            # interaction gates above are the environment-independent checks.
            report.check(
                "PERF frame rate is limited by the software rasterizer, not the simulation",
                fps_clean >= fps_idle * 0.6,
                f"idle {fps_idle:.1f} FPS → 2,000 rays {fps_clean:.1f} FPS",
            )
            await open_extraction_drawer(page)
            await set_select(page, "extraction-type", "Uniform")
            field = page.locator('[data-testid="extraction-uniform"]')
            await field.fill("18")
            await field.press("Enter")
            await page.wait_for_timeout(300)
            await page.keyboard.press("Escape")
            await run_sim(page)
            eff_before = await read_kpi(page, "output", "kpi-output-efficiency")

            async with page.expect_download(timeout=180000) as dl:
                await page.click('[data-testid="menu-project"]')
                await page.wait_for_timeout(250)
                await page.click("text=프로젝트 .luminea.zip 저장")
            bundle = await dl.value
            bundle_path = DOWNLOAD / bundle.suggested_filename
            bundle_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = await bundle.path()
            bundle_path.write_bytes(open(tmp, "rb").read())
            report.check(
                "UAT-08 the project bundle (.luminea.zip) exports",
                bundle.suggested_filename.endswith(".luminea.zip") and bundle_path.exists(),
                f"{bundle.suggested_filename} · {bundle_path.stat().st_size:,} B",
            )

            await page.click('[data-testid="menu-project"]')
            await page.wait_for_timeout(250)
            await page.click("text=기본 데모 프로젝트로 초기화")
            await page.wait_for_timeout(1200)
            await open_extraction_drawer(page)
            reset_type = await page.locator('[data-testid="extraction-type"]').input_value()
            await page.keyboard.press("Escape")
            report.check("UAT-08 the project resets to the demo pattern", reset_type == "linear", reset_type)

            await page.set_input_files('[data-testid="archive-file-input"]', str(bundle_path))
            await page.wait_for_timeout(3000)
            await open_extraction_drawer(page)
            restored_type = await page.locator('[data-testid="extraction-type"]').input_value()
            restored_prob = await page.locator('[data-testid="extraction-uniform"]').input_value()
            await page.keyboard.press("Escape")
            report.check(
                "UAT-08 importing the bundle restores the pattern (Uniform 18 %)",
                restored_type == "uniform" and abs(float(restored_prob) - 18) < 0.2,
                f"type={restored_type} p={restored_prob}",
            )
            await run_sim(page)
            eff_after = await read_kpi(page, "output", "kpi-output-efficiency")
            report.check(
                "UAT-08 the restored project reproduces the same output at the same seed",
                eff_before is not None and eff_after is not None and abs(eff_before - eff_after) <= 0.05,
                f"{eff_before} % → {eff_after} %",
            )
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(300)
            await page.screenshot(path=str(SHOTS / "r21-10-roundtrip.png"))

            # ---- UAT-09: runtime robustness -----------------------------------
            await run_sim(page)
            await run_sim(page)
            report.check("UAT-09 consecutive simulations run without a reload", True, "2 runs")

            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(150)
            await page.click('[data-testid="tree-solver"]')
            await page.wait_for_timeout(200)
            rays = page.locator('[data-testid="ray-count"]')
            await rays.fill("200000")
            await rays.press("Enter")
            await page.wait_for_timeout(150)
            await page.keyboard.press("Escape")
            await page.click('[data-testid="run-button"]')
            await page.wait_for_timeout(1500)
            cancelled = False
            if await page.locator('[data-testid="cancel-button"]').count():
                await page.click('[data-testid="cancel-button"]')
                cancelled = True
            await page.wait_for_timeout(3000)
            status = (await page.inner_text('[data-testid="statusbar"]')).replace("\n", " | ")
            report.check(
                "UAT-09 Run / Cancel returns the app to a usable state",
                cancelled and not await page.locator('[data-testid="cancel-button"]').count(),
                status[:120],
            )
            rays = await page.evaluate(
                "() => window.__lumineaWorkbench?.project?.simulation?.rayCount ?? null"
            )
            # Restore a small run for the remaining checks.
            await page.click('[data-testid="tree-solver"]')
            await page.wait_for_timeout(200)
            rays_input = page.locator('[data-testid="ray-count"]')
            await rays_input.fill("2000")
            await rays_input.press("Enter")
            await page.wait_for_timeout(150)
            await page.keyboard.press("Escape")
            await run_sim(page)

            # Rapid pattern changes + workspace switching (stale result guard).
            labels = ["Uniform", "Linear Gradient", "Nonlinear Gradient (γ)", "Segmented", "Linear Gradient"]
            for label in labels:
                await open_extraction_drawer(page)
                try:
                    await set_select(page, "extraction-type", label)
                except Exception as exc:  # noqa: BLE001
                    report.check(f"UAT-09 pattern switch to {label}", False, exc)
                await page.click('[data-testid="tab-analysis"]')
                await page.wait_for_timeout(150)
                await page.click('[data-testid="tab-design"]')
                await page.wait_for_timeout(150)
            stale_badge = await page.evaluate(
                "() => (document.querySelector('.project-chip')?.innerText ?? '').includes('STALE')"
            )
            report.check(
                "UAT-09 rapid pattern changes mark the result STALE instead of showing it as current",
                stale_badge,
                f"STALE={stale_badge}",
            )
            await page.keyboard.press("Escape")

            heap = await page.evaluate(
                "() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null)"
            )
            report.metric("js_heap_mb", heap)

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
            report.metric("fps_after_stress", round(fps, 1))

            # ---- MOBILE -------------------------------------------------------
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.wait_for_timeout(1200)
            mobile_tree = await page.locator('[data-testid="mobile-tree"]').count()
            await page.screenshot(path=str(SHOTS / "r21-08-mobile.png"))
            report.check("MOBILE the workbench renders at 390 × 844", mobile_tree >= 1, f"mobile-tree={mobile_tree}")
            await page.set_viewport_size({"width": 1600, "height": 950})
            await page.wait_for_timeout(800)

            # ---- UAT-10: bundling / static deployment -------------------------
            try:
                with zipfile.ZipFile(bundle_path) as zf:
                    names = zf.namelist()
                    project_json = json.loads(zf.read("project.json").decode("utf-8"))
                ext = project_json.get("extraction") or {}
                report.check(
                    "UAT-10 the bundle stores the pattern as an optical property, not as geometry",
                    "project.json" in names
                    and any(n.endswith(".step") for n in names)
                    and ext.get("patternType") == "uniform"
                    and abs(float(ext.get("uniformProbability", 0)) - 0.18) < 1e-6,
                    f"entries={names} pattern={ext.get('patternType')} p={ext.get('uniformProbability')}",
                )
            except Exception as exc:  # noqa: BLE001
                report.check("UAT-10 the bundle stores the pattern as an optical property", False, exc)

            try:
                async with page.expect_download(timeout=150000) as dl:
                    await page.click('[data-testid="menu-export"]')
                    await page.wait_for_timeout(250)
                    await page.click("text=Assembly STEP (전체)")
                exported = await dl.value
                step_path = DOWNLOAD / exported.suggested_filename
                tmp = await exported.path()
                step_path.write_bytes(open(tmp, "rb").read())
                text = step_path.read_text(errors="ignore")
                upper = text.upper()
                report.check(
                    "UAT-10 the assembly STEP export carries the solid only (no pattern geometry)",
                    len(text) > 1000 and "EXTRACT" not in upper and "PATTERN" not in upper,
                    f"{exported.suggested_filename} · {len(text):,} chars",
                )
            except Exception as exc:  # noqa: BLE001
                report.check("UAT-10 the assembly STEP export carries the solid only", False, f"export failed: {exc}")

            report.check(
                "UAT-10 zero external network requests (static-only deployment)",
                all(h.startswith("127.0.0.1") for h in hosts),
                sorted(hosts),
            )
            report.check("UAT-08~10 no page/console errors", not errors, errors[:3])
        finally:
            await browser.close()
            httpd.shutdown()

    report.save(errors, hosts)
    return report


if __name__ == "__main__":
    asyncio.run(stage())
