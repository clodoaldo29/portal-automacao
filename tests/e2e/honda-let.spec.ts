import { expect, test } from '@playwright/test';

// Honda LET reference: 30 simulated minutes, MDE parameters (tact 19 s, 6 boxes). The line must never wait for a box.
// When the cycle or its defaults change on purpose, re-measure and update in the same commit.
const REFERENCE = { minutes: 30, motos: 95, missed: 0, interval: 19, minGapMm: 300, lsHits: 0 };

type Sim = { step: (dt: number) => void; stats: { motos: number; missed: number }; boxes: { state: string }[] };
const run = (page: import('@playwright/test').Page, seconds: number) =>
  page.evaluate(s => { const g = (window as unknown as { __let: { sim: Sim; panel: () => void } }).__let; for (let i = 0; i < 30 * s; i++) g.sim.step(1 / 30); g.panel(); }, seconds);

test.describe('Honda LET · transportador aéreo', () => {
  test('abre sem erros, movimenta os boxes e a barra cabe numa linha', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/honda-let/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await run(page, 300);
    await expect(page.locator('#k-uph')).not.toHaveText('—');
    await expect(page.locator('#k-int')).toHaveText('19,0 s');
    await expect(page.locator('#k-missed')).toHaveText('0');
    await expect(page.locator('#box-rows tr')).toHaveCount(6);
    await expect(page.locator('#log li').first()).toBeVisible();
    await page.click('#tab-calc');
    await expect(page.locator('#c-rows tr')).toHaveCount(7);
    await expect(page.locator('#t-rows tr')).toHaveCount(6);
    await page.click('#tab-mde');
    await expect(page.locator('#m-rows tr')).toHaveCount(10);
    // fewer boxes than the cycle needs: motorcycles pass without a box
    await page.click('#tab-par');
    await page.fill('#p-boxes', '4');
    await page.click('#p-apply');
    await run(page, 300);
    await page.click('#tab-kpi');
    await expect(page.locator('#k-missed')).not.toHaveText('0');
    expect(await page.evaluate(() => (window as any).__let.sim.boxes.filter((b: { state: string }) => b.state === 'off').length)).toBe(2);
    // only the Biz 125 on the line
    await page.click('#tab-par');
    for (const k of ['cg160', 'bros160', 'pop110i']) await page.uncheck(`#p-m-${k}`);
    await page.click('#p-apply');
    await run(page, 30);
    const shown = () => page.evaluate(() => [...new Set((window as any).__let.cell.motos.filter((m: { g: { visible: boolean } }) => m.g.visible).map((m: { kind: string }) => m.kind))].sort());
    await expect.poll(shown).toEqual(['biz125']);
    await page.click('#p-reset');
    await expect(page.locator('#p-boxes')).toHaveValue('6');
    await expect(page.locator('#p-m-cg160')).toBeChecked();
    await run(page, 30);
    await expect.poll(shown).toEqual(['bros160', 'biz125', 'cg160', 'pop110i'].sort());
    await page.click('#p-apply');
    await page.click('#tab-kpi');
    // events: cable still connected stops the line at the LS; emergency needs release and rearm
    await page.click('#b-late');
    await expect(page.locator('#b-late')).toHaveAttribute('aria-pressed', 'true');
    await run(page, 60);
    expect(await page.evaluate(() => (window as any).__let.sim.stats.lsHits)).toBe(1);
    await expect(page.locator('#b-late')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#s-line')).toHaveText('Andando');
    await expect(page.locator('#b-rearm')).toBeDisabled();
    await page.click('#b-estop');
    await run(page, 1);
    await expect(page.locator('#s-line')).toContainText('Emergência');
    await expect(page.locator('#b-rearm')).toBeDisabled();
    await page.click('#b-estop');
    await run(page, 1);
    await expect(page.locator('#b-rearm')).toBeEnabled();
    await page.click('#b-rearm');
    await run(page, 1);
    await expect(page.locator('#s-line')).toHaveText('Andando');
    await page.click('#b-fault');
    await run(page, 200);
    expect(await page.evaluate(() => (window as any).__let.sim.stats.swaps)).toBe(1);
    await expect(page.locator('#b-labels')).toHaveAttribute('aria-pressed', 'false');
    await page.setViewportSize({ width: 1600, height: 900 });
    const rows = await page.evaluate(() => [document.querySelector('.plaque'), document.querySelector('.dock')]
      .map(e => e!.getBoundingClientRect()).map(r => ({ top: r.top, height: r.height })));
    expect(Math.abs(rows[0].top - rows[1].top)).toBeLessThan(30);
    expect(rows[1].height).toBeLessThan(60);
    expect(errors).toEqual([]);
  });

  test('referência de vazão: 30 min no tact 19 s com 6 boxes', async ({ page }) => {
    await page.goto(`/projetos/honda-let/?bench=${REFERENCE.minutes}`);
    const b = await page.waitForFunction(() => (window as unknown as { __letBench?: unknown }).__letBench, null, { timeout: 120_000 }).then(h => h.jsonValue()) as Record<string, number>;
    expect({ minutes: b.minutes, motos: b.motos, missed: b.missed, interval: b.interval, minGapMm: b.minGapMm, lsHits: b.lsHits }).toEqual(REFERENCE);
  });
});
