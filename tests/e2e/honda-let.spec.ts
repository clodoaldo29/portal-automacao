import { expect, test } from '@playwright/test';

test.describe('Honda LET · transportador aéreo', () => {
  test('abre sem erros, mostra o cálculo do ciclo e a barra cabe numa linha', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/honda-let/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await expect(page.locator('#c-rows tr')).toHaveCount(7);
    await expect(page.locator('#t-rows tr')).toHaveCount(6);
    await expect(page.locator('#c-note')).toContainText('boxes no tact de 19 s');
    await page.click('#tab-mde');
    await expect(page.locator('#m-rows tr')).toHaveCount(10);
    // six boxes, three of them connected to a motorcycle
    const state = await page.evaluate(() => { const c = (window as any).__let.cell; return { boxes: c.boxes.length }; });
    expect(state.boxes).toBe(6);
    await expect(page.locator('#b-labels')).toHaveAttribute('aria-pressed', 'false');
    await page.setViewportSize({ width: 1600, height: 900 });
    const rows = await page.evaluate(() => [document.querySelector('.plaque'), document.querySelector('.dock')]
      .map(e => e!.getBoundingClientRect()).map(r => ({ top: r.top, height: r.height })));
    expect(Math.abs(rows[0].top - rows[1].top)).toBeLessThan(30);
    expect(rows[1].height).toBeLessThan(60);
    expect(errors).toEqual([]);
  });
});
