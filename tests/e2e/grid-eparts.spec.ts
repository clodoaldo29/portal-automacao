import { expect, test } from '@playwright/test';

// Grid E-parts reference: 30 simulated minutes, default (provisional) parameters, no wrong picks.
// When the cycle or its defaults change on purpose, re-measure and update in the same commit.
const REFERENCE = { minutes: 30, orders: 49, reels: 85, scans: 85, checks: 85, ng: 0 };

type Cell = { step: (dt: number) => void };
const run = (page: import('@playwright/test').Page, seconds: number) =>
  page.evaluate(s => { const g = (window as unknown as { __grid: { cell: Cell; panel: () => void } }).__grid; for (let i = 0; i < 30 * s; i++) g.cell.step(1 / 30); g.panel(); }, seconds);

test.describe('Grid E-parts · armazém vertical', () => {
  test('opens without errors, brings trays and moves reels', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/grid-eparts/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await page.evaluate(() => (window as unknown as { __quality: (h: boolean) => void }).__quality(false));
    await run(page, 600);
    await expect(page.locator('#k-oph')).not.toHaveText('—');
    await expect(page.locator('#k-access')).not.toHaveText('—');
    await expect(page.locator('#flow-rows tr')).toHaveCount(8);
    await expect(page.locator('#cap-rows tr')).toHaveCount(2);
    await expect(page.locator('#w-rows tr.over')).toHaveCount(0); // real KB-04: the large tray (≈ 325 kg) is within the 400 kg payload
    await expect(page.locator('#k-scans')).not.toHaveText('0');
    await expect(page.locator('#b-cut')).toHaveAttribute('aria-pressed', 'false');
    // tray choice: both by default, one kind at a time on request
    await expect(page.locator('#b-trays-ambas')).toHaveAttribute('aria-pressed', 'true');
    await page.click('#b-trays-grandes');
    await expect(page.locator('#b-trays-grandes')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#b-trays-ambas')).toHaveAttribute('aria-pressed', 'false');
    await page.click('#b-trays-ambas');
    await expect(page.locator('#log li').first()).toBeVisible();
    // vision cameras: field of view; A1, A2, B1, B2 open the screen of that camera, the same button closes it
    await page.click('#b-fov');
    await expect(page.locator('#b-fov')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#pip')).toBeHidden();
    for (const c of ['a1', 'a2', 'b1', 'b2']) {
      await page.click(`#b-cam-${c}`);
      await expect(page.locator('#pip')).toBeVisible();
      await expect(page.locator('#pip-cap')).toContainText(`Câmera ${c.toUpperCase()}`);
      await expect(page.locator('#b-cam-a1')).toHaveAttribute('aria-pressed', String(c === 'a1'));
    }
    await page.click('#b-cam-b2');
    await expect(page.locator('#pip')).toBeHidden();
    await page.click('#b-fov');
    // operators and their carts leave the picture and come back
    const crewShown = () => page.evaluate(() => [1, -1].map(s => (window as any).__grid.cell.stations[s].crew.visible));
    await page.click('#b-crew');
    await expect(page.locator('#b-crew')).toHaveAttribute('aria-pressed', 'false');
    expect(await crewShown()).toEqual([false, false]);
    await page.click('#b-crew');
    expect(await crewShown()).toEqual([true, true]);
    // title and every button on one line of the header (runs on the build, where the shared CSS comes before the page's)
    await page.setViewportSize({ width: 1600, height: 900 });
    const rows = await page.evaluate(() => [document.querySelector('.plaque'), document.querySelector('.dock')]
      .map(e => e!.getBoundingClientRect()).map(r => ({ top: r.top, height: r.height })));
    expect(Math.abs(rows[0].top - rows[1].top)).toBeLessThan(30);
    expect(rows[1].height).toBeLessThan(60);
    if (process.env.MF_SHOTS) await page.screenshot({ path: `${process.env.MF_SHOTS}/grid-eparts.png` });
    expect(errors).toEqual([]);
  });

  test('a hand in the wrong box is caught by the cameras before the confirmation', async ({ page }) => {
    await page.goto('/projetos/grid-eparts/');
    await page.evaluate(() => (window as unknown as { __quality: (h: boolean) => void }).__quality(false));
    await page.click('#b-wrong');
    // step until the first wrong box is caught (the log keeps only the last lines)
    await page.evaluate(() => { const g = (window as unknown as { __grid: { cell: Cell & { stats: { ng: number } }; panel: () => void } }).__grid; for (let i = 0; i < 30 * 3600 && !g.cell.stats.ng; i++) g.cell.step(1 / 30); g.panel(); });
    await expect(page.locator('#k-ng')).not.toHaveText('0');
    await expect(page.locator('#log li.ng').first()).toBeAttached();
  });

  test('throughput matches the reference', async ({ page }) => {
    await page.goto(`/projetos/grid-eparts/?bench=${REFERENCE.minutes}`);
    const r = await page.waitForFunction(() => window.__gridBench, null, { timeout: 120_000 }).then(h => h.jsonValue());
    console.log(`grid-eparts: ${r!.orders} ordens, ${r!.reels} rolos, ${r!.scans} bipagens, acesso médio ${r!.access} s (${r!.ms} ms)`);
    expect({ minutes: r!.minutes, orders: r!.orders, reels: r!.reels, scans: r!.scans, checks: r!.checks, ng: r!.ng }).toEqual(REFERENCE);
  });
});
