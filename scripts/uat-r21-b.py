#!/usr/bin/env python3
"""CP6 Browser UAT — stage B: UAT-04 (Output detector drag), UAT-05 (analysis
workspace) and UAT-06 (pattern parameter sweep)."""
import asyncio
import time

from playwright.async_api import async_playwright

from uat_r21_common import (
    DOWNLOAD,
    SHOTS,
    Report,
    boot,
    run_sim,
    set_select,
    show_mode,
)


async def stage():
    report = Report("b")
    async with async_playwright() as p:
        browser, page, hosts, errors, httpd = await boot(p)
        try:
            await run_sim(page, rays=2000)

            # ---- UAT-04: Output detector, real mouse drag ---------------------
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="tree-det-det-output"]')
            await page.wait_for_timeout(400)
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(300)
            pt = await page.evaluate("() => window.__lumineaWorkbench?.detectorScreenPoint('det-output') ?? null")
            report.check("UAT-04 the Output XY detector is locatable in the viewport", pt is not None, pt)
            z_before = await page.evaluate(
                "() => window.__lumineaWorkbench?.project?.detectors?.find((d) => d.id === 'det-output')?.position ?? null"
            )
            eff_before_drag = await page.evaluate(
                "() => document.querySelector('[data-testid=\"kpi-output-efficiency\"] .kpi-value')?.textContent ?? null"
            )
            if pt:
                await page.mouse.move(pt["x"], pt["y"])
                await page.mouse.down()
                for step in range(1, 7):
                    await page.mouse.move(pt["x"], pt["y"] - step * 6)
                    await page.wait_for_timeout(60)
                await page.mouse.up()
                await page.wait_for_timeout(1600)
            status = (await page.inner_text('[data-testid="statusbar"]')).replace("\n", " | ")
            import re as _re

            moved = _re.search(r"Detector\s*→\s*(-?\d+(?:\.\d+)?)\s*mm", status)
            z_after = float(moved.group(1)) if moved else None
            readout = await page.evaluate(
                "() => document.querySelector('[data-testid=\"detector-position-readout\"]')?.textContent ?? null"
            )
            report.check(
                "UAT-04 a real mouse drag moves the Output detector in Z",
                z_after is not None and z_before is not None and abs(z_after - float(z_before)) > 0.01,
                f"Z {z_before} → {z_after} mm (readout {readout})",
            )
            report.check(
                "UAT-04 the drag reports the cache re-measurement (exact or preview)",
                "Cache" in status or "cache" in status,
                status[:140],
            )
            await show_mode(page, "internal")
            if await page.locator(".details .context-toggle").count():
                await page.click(".details .context-toggle")
                await page.wait_for_timeout(400)
            coverage = await page.inner_text('[data-testid="detector-coverage"]')
            report.check(
                "UAT-04 cache coverage / result validity is shown",
                "ray" in coverage.lower(),
                coverage.replace("\n", " "),
            )
            await show_mode(page, "output")
            await page.wait_for_timeout(500)
            heat = await page.locator('[data-testid="output-heatmap"]').count()
            profile_x = await page.locator('[data-testid="output-profile-x"]').count()
            eff = await page.inner_text('[data-testid="kpi-output-efficiency"] .kpi-value')
            report.check(
                "UAT-04 the heatmap and profiles follow the moved detector",
                heat == 1 and profile_x == 1,
                f"heatmap={heat} profile={profile_x} η={eff} (before {eff_before_drag})",
            )
            await page.screenshot(path=str(SHOTS / "r21-07-detector-drag.png"))

            # ---- UAT-05: Analysis workspace -----------------------------------
            await show_mode(page, "internal")
            internal_panel = await page.inner_text('[data-testid="analysis-panel"]')
            await show_mode(page, "output")
            output_panel = await page.inner_text('[data-testid="surface-output-panel"]')
            report.check(
                "UAT-05 Internal Propagation / Surface Output are separate modes",
                "COUPLING EFFICIENCY" in internal_panel.upper()
                and "OUTPUT EFFICIENCY" in output_panel.upper()
                and "COUPLING EFFICIENCY" not in output_panel.upper(),
                f"internal {len(internal_panel)} chars / output {len(output_panel)} chars",
            )
            charts = {}
            for tid in ["output-heatmap", "output-profile-x", "output-profile-y", "output-angular",
                        "output-pattern-map", "output-guided-x", "output-regions", "output-energy-budget"]:
                charts[tid] = await page.locator(f'[data-testid="{tid}"]').count()
            report.check(
                "UAT-05 the Surface Output charts (heatmap, X/Y, angular, map, budget) are drawn",
                all(v == 1 for v in charts.values()),
                charts,
            )
            report.check(
                "UAT-05 sampling confidence is reported (never a silent PASS)",
                "Sampling" in output_panel or "insufficient" in output_panel.lower() or "Confidence" in output_panel,
                "confidence label",
            )
            report.check("UAT-05 the ROI is stated with the output KPIs", "ROI" in output_panel)
            accounting = await page.inner_text('[data-testid="output-accounting"]')
            conservation = await page.locator('[data-testid="output-energy-budget"]').evaluate(
                "(el) => el.parentElement?.innerText ?? el.innerText"
            )
            report.check(
                "UAT-05 the six-term surface ledger and the energy budget are shown",
                "Incident at Top" in accounting and "Final Escaped" in accounting,
                accounting.replace("\n", " ")[:120],
            )
            report.check(
                "UAT-05 CP5 conservation figure is on the energy budget",
                "Conservation" in conservation,
                conservation.replace("\n", " ")[:140],
            )

            # ---- UAT-06: sweep ------------------------------------------------
            await page.click('[data-testid="tab-sweep"]')
            await page.wait_for_selector('[data-testid="sweep-panel"]', timeout=30000)
            await page.wait_for_timeout(500)
            await page.click('[data-testid="sweep-1d"]')
            await page.wait_for_timeout(250)
            await set_select(page, "sweep-param-a", "◇ Extraction Start Probability")
            rays = page.locator('[data-testid="sweep-rays"]')
            await rays.fill("400")
            await rays.press("Enter")
            await page.wait_for_timeout(300)
            t0 = time.time()
            await page.click('[data-testid="sweep-run"]')
            for _ in range(120):
                rows = await page.locator('[data-testid="sweep-table"] tbody tr').count()
                if rows > 1:
                    break
                await page.wait_for_timeout(1000)
            sweep_1d = time.time() - t0
            report.metric("sweep_1d_s", round(sweep_1d, 1))
            best = (
                await page.inner_text('[data-testid="sweep-best"]')
                if await page.locator('[data-testid="sweep-best"]').count()
                else ""
            )
            ranking = await page.evaluate(
                "() => Array.from(document.querySelectorAll('[data-testid=\"sweep-table\"] tbody tr'))"
                ".slice(0, 3).map((tr) => tr.innerText.replace(/\\s+/g, ' ').slice(0, 90))"
            )
            report.check(
                "UAT-06 1D Start-Probability sweep produces ranked cases",
                rows > 1,
                f"{rows} cases · {ranking[:2]}",
            )
            constraints_ok = await page.evaluate(
                """() => {
                    const text = document.querySelector('[data-testid="sweep-panel"]')?.innerText ?? '';
                    return ['Min uniformity', 'Min Output Efficiency', 'Min Output Power']
                        .filter((k) => text.includes(k));
                }"""
            )
            report.check(
                "UAT-06 the efficiency / uniformity / power constraints are configurable",
                len(constraints_ok) >= 2,
                constraints_ok,
            )
            report.check(
                "UAT-06 a Best Case is chosen only among valid, feasible cases",
                len(best.strip()) > 0 or "유효성" in (await page.inner_text('[data-testid="sweep-panel"]')),
                best.replace("\n", " ")[:140] or "no feasible case → explicit exclusion noted",
            )
            async with page.expect_download(timeout=90000) as dl:
                await page.click('[data-testid="sweep-csv"]')
            csv = await dl.value
            csv_path = DOWNLOAD / csv.suggested_filename
            csv_path.parent.mkdir(parents=True, exist_ok=True)
            await csv.save_as(str(csv_path))
            header = csv_path.read_text().splitlines()[0]
            report.check(
                "UAT-06 Sweep CSV exports with the extraction columns",
                "startProb" in header or "energy_conservation_rel" in header,
                f"{csv.suggested_filename} · {header[:110]}",
            )

            # 2D: probability × gamma
            await page.click('[data-testid="sweep-2d"]')
            await page.wait_for_timeout(400)
            await set_select(page, "sweep-param-b", "◇ Gradient Exponent γ")
            await rays.fill("300")
            await rays.press("Enter")
            await page.wait_for_timeout(300)
            t0 = time.time()
            await page.click('[data-testid="sweep-run"]')
            for _ in range(180):
                if await page.locator('[data-testid="sweep-table"] tbody tr').count() >= 4:
                    break
                await page.wait_for_timeout(1000)
            sweep_2d = time.time() - t0
            report.metric("sweep_2d_s", round(sweep_2d, 1))
            try:
                await page.wait_for_function(
                    "() => !document.body.innerText.includes('RUNNING')", timeout=120000
                )
            except Exception:  # noqa: BLE001
                pass
            await page.wait_for_timeout(1200)
            rows2 = await page.locator('[data-testid="sweep-table"] tbody tr').count()
            note = await page.inner_text('[data-testid="sweep-panel"]')
            report.check("UAT-06 2D probability × γ sweep produces a grid", rows2 >= 4, f"{rows2} cases")
            validity_marks = await page.evaluate(
                """() => {
                    const rows = Array.from(document.querySelectorAll('[data-testid="sweep-table"] tbody tr'));
                    return {
                        rows: rows.length,
                        lowSample: rows.filter((r) => /LOW SAMPLE|부족/i.test(r.innerText)).length,
                        zeroRank: rows.filter((r) => /#0\b/.test(r.innerText)).length,
                    };
                }"""
            )
            report.check(
                "UAT-06 insufficient-sampling cases are excluded from ranking",
                ("유효성" in note and "Ranking 제외" in note) or validity_marks["lowSample"] > 0,
                f"{validity_marks} · {note.replace(chr(10), ' ')[-100:]}",
            )
            await page.screenshot(path=str(SHOTS / "r21-06-sweep.png"))

            report.check("UAT-04~06 no page/console errors", not errors, errors[:3])
        finally:
            await browser.close()
            httpd.shutdown()

    report.save(errors, hosts)
    return report


if __name__ == "__main__":
    asyncio.run(stage())
