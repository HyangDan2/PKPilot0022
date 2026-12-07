#!/usr/bin/env python3
"""CP6 Browser UAT — stage A: UAT-01 (default demo), UAT-02 (pattern editing),
pattern visualisation modes and UAT-03 (integrated serration + extraction)."""
import asyncio
import time
from pathlib import Path

from playwright.async_api import async_playwright

from uat_r21_common import (
    SHOTS,
    Report,
    boot,
    boot_common_checks,
    drawer_text,
    open_extraction_drawer,
    preview_signature,
    read_kpi,
    run_sim,
    set_select,
)


async def stage():
    report = Report("a")
    async with async_playwright() as p:
        browser, page, hosts, errors, httpd = await boot(p)
        try:
            await boot_common_checks(page, report)

            # ---- UAT-01: pattern preview + fast run + output distribution -----
            await open_extraction_drawer(page)
            sig = await preview_signature(page)
            report.check("UAT-01 the Extraction Pattern preview is drawn", sig is not None, sig)
            await page.screenshot(path=str(SHOTS / "r21-01-pattern-drawer.png"))
            await page.keyboard.press("Escape")

            wall_2k = await run_sim(page, rays=2000)
            report.metric("wall_2k_s", round(wall_2k, 2))
            report.check("UAT-01 the default Fast simulation completes", wall_2k < 60, f"{wall_2k:.2f} s")
            eff_2k = await read_kpi(page, "output", "kpi-output-efficiency")
            unc = await read_kpi(page, "output", "kpi-output-uniformity")
            report.check(
                "UAT-01 a real Output surface distribution is reported",
                eff_2k is not None and eff_2k > 0,
                f"Output η = {eff_2k} % · Uniformity = {unc}",
            )
            await page.screenshot(path=str(SHOTS / "r21-04-output-heatmap-profiles.png"))

            # ---- UAT-02: pattern editing --------------------------------------
            await open_extraction_drawer(page)
            await set_select(page, "extraction-type", "Uniform")
            sig_uniform = await preview_signature(page)
            report.check(
                "UAT-02 Uniform exposes its probability field",
                await page.locator('[data-testid="extraction-uniform"]').count() == 1,
            )
            await set_select(page, "extraction-type", "Linear Gradient")
            sig_linear = await preview_signature(page)
            report.check(
                "UAT-02 Uniform → Linear redraws the preview",
                sig_uniform != sig_linear,
                f"{sig_uniform} → {sig_linear}",
            )
            await set_select(page, "extraction-type", "Nonlinear Gradient (γ)")
            report.check("UAT-02 Nonlinear exposes the γ control", "γ" in (await drawer_text(page)))

            await set_select(page, "extraction-type", "Linear Gradient")
            start = page.locator('[data-testid="extraction-start"]')
            await start.fill("5")
            await start.press("Enter")
            await page.wait_for_timeout(350)
            sig_5 = await preview_signature(page)
            await start.fill("30")
            await start.press("Enter")
            await page.wait_for_timeout(450)
            sig_30 = await preview_signature(page)
            report.check("UAT-02 probability edit updates the preview", sig_5 != sig_30, f"{sig_5} → {sig_30}")
            await start.fill("5")
            await start.press("Enter")
            await page.wait_for_timeout(300)

            # Pattern region is editable (Start/End X) and the drawer keeps them.
            text = await drawer_text(page)
            report.check(
                "UAT-02 the Pattern Region (Start/End X) is editable",
                "Pattern Start X" in text and "Pattern End X" in text,
            )

            # Extraction OFF → ON changes the measured output.
            toggle = page.locator('[data-testid="extraction-toggle"]')
            await toggle.click()
            await page.wait_for_timeout(400)
            await page.keyboard.press("Escape")
            await run_sim(page)
            eff_off = await read_kpi(page, "output", "kpi-output-efficiency")
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(900)
            await page.screenshot(path=str(SHOTS / "r21-02-extraction-off-rays.png"))
            await open_extraction_drawer(page)
            await toggle.click()
            await page.wait_for_timeout(400)
            await page.keyboard.press("Escape")
            await run_sim(page)
            eff_on = await read_kpi(page, "output", "kpi-output-efficiency")
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(900)
            await page.screenshot(path=str(SHOTS / "r21-03-extraction-on-rays.png"))
            report.check(
                "UAT-02 Extraction ON/OFF changes the measured output",
                eff_off is not None and eff_on is not None and eff_on > eff_off * 5,
                f"OFF {eff_off} % → ON {eff_on} %",
            )

            # ---- pattern visualisation: None / Dot Preview / Heatmap ----------
            await open_extraction_drawer(page)
            viz = {}
            for label in ["Dot Preview", "Heatmap", "None"]:
                await page.click(f'[aria-label="Pattern visualisation"] button:has-text("{label}")')
                await page.wait_for_timeout(600)
                viz[label] = await page.evaluate(
                    """(label) => {
                        const group = document.querySelector('[aria-label="Pattern visualisation"]');
                        const btn = Array.from(group?.querySelectorAll('button') ?? [])
                            .find((b) => b.textContent.trim() === label);
                        return btn ? btn.getAttribute('aria-selected') : null;
                    }""",
                    label,
                )
                if label == "Heatmap":
                    await page.screenshot(path=str(SHOTS / "r21-09-pattern-heatmap.png"))
            report.check(
                "UAT-02 pattern visualisation modes switch in the viewport",
                all(v == "true" for v in viz.values()),
                viz,
            )
            await page.keyboard.press("Escape")

            # ---- UAT-03: integrated Guard + Serration + Extraction 10,000 ------
            await page.click('[data-testid="tab-design"]')
            await page.wait_for_timeout(200)
            await page.click('[data-testid="tree-serration"]')
            await page.wait_for_timeout(300)
            serration = page.locator('[data-testid="serration-toggle"]')
            if await serration.count():
                await serration.click()
            await page.wait_for_timeout(300)
            await page.keyboard.press("Escape")
            wall_10k = await run_sim(page, rays=10000)
            report.metric("wall_10k_s", round(wall_10k, 2))
            report.check("UAT-03 serration + extraction 10,000 rays completes", wall_10k < 120, f"{wall_10k:.2f} s")
            coupling = await read_kpi(page, "internal", "kpi-coupling")
            report.check(
                "UAT-03 internal propagation KPIs are reported",
                coupling is not None and coupling > 50,
                f"Coupling = {coupling} %",
            )
            eff_10k = await read_kpi(page, "output", "kpi-output-efficiency")
            report.check(
                "UAT-03 the same run reports the surface output KPIs",
                eff_10k is not None and eff_10k > 0,
                f"Output η = {eff_10k} %",
            )
            await page.screenshot(path=str(SHOTS / "r21-05-serration-extraction.png"))

            report.check("UAT-01~03 no page/console errors", not errors, errors[:3])
        finally:
            await browser.close()
            httpd.shutdown()

    report.save(errors, hosts)
    return report


if __name__ == "__main__":
    asyncio.run(stage())
