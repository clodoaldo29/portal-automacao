import { expect, test } from '@playwright/test';

// HARMAN AFT DUO reference: 20 simulated minutes from the start, default (provisional) parameters: test 60 s, 5% first
// failures (30% of them real defects), 2 sockets per tester, A tests and B only retests. The robot must reach every
// point (IK error under 1 cm) and never touch anything: the collision check (src/sim/robots/collision.ts) must report
// a positive clearance to every machine during the whole run.
// When the cell logic or its defaults change on purpose, re-measure and update in the same commit.
const REFERENCE = { minutes: 20, ok: 30, nok: 0 };

type Cell = {
  step: (dt: number) => void;
  params: { firstFail: number; realShare: number; mode: string; sockets: number };
  reset: () => void;
  stats: { ok: number; nok: number; retests: number; recovered: number; firstFails: number; realNok: number; falseNok: number; minClear: number; minClearAt: string; maxIkErr: number };
  trace: { sn: string; a1: string; a2: string; dest: string }[];
};
const cellOf = () => (window as unknown as { __aft: { cell: Cell; panel: () => void } }).__aft;
const run = (page: import('@playwright/test').Page, seconds: number) =>
  page.evaluate(s => { const a = (window as unknown as { __aft: { cell: Cell; panel: () => void } }).__aft; for (let i = 0; i < 30 * s; i++) a.cell.step(1 / 30); a.panel(); }, seconds);

test.describe('HARMAN AFT DUO', () => {
  test('opens without errors and tests modules', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/harman-aft-duo/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await page.evaluate(() => (window as unknown as { __quality: (h: boolean) => void }).__quality(false));
    await run(page, 300);
    await expect(page.locator('#k-uph')).not.toHaveText('—');
    await expect(page.locator('#use-rows tr')).toHaveCount(4);
    await expect(page.locator('#trace-rows tr').first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a first failure is retested on the other tester; two failures go to NOK, never to the OK belt', async ({ page }) => {
    await page.goto('/projetos/harman-aft-duo/');
    await page.evaluate(() => (window as unknown as { __quality: (h: boolean) => void }).__quality(false));
    // many failures, so that retests and NOK show up quickly
    await page.evaluate(() => { const c = (window as unknown as { __aft: { cell: Cell } }).__aft.cell; c.params.firstFail = 0.4; c.params.realShare = 0.5; c.reset(); });
    await run(page, 1200);
    const r = await page.evaluate(() => { const c = (window as unknown as { __aft: { cell: Cell } }).__aft.cell; return { s: { ...c.stats }, trace: c.trace.slice() }; });
    expect(r.s.retests).toBeGreaterThan(0);
    expect(r.s.recovered).toBeGreaterThan(0);
    expect(r.s.nok).toBeGreaterThan(0);
    expect(r.s.realNok + r.s.falseNok).toBe(r.s.nok);
    // retest moves (A → B) and the NOK tray: the robot still reaches every point and touches nothing
    expect(r.s.maxIkErr).toBeLessThan(0.01);
    expect(r.s.minClear, `o robô encostou em: ${r.s.minClearAt}`).toBeGreaterThan(0);
    console.log(`aft duo (muitas falhas): ${r.s.ok} OK, ${r.s.nok} NOK, ${r.s.retests} retestes, folga mínima ${r.s.minClear.toFixed(3)} m (${r.s.minClearAt})`);
    for (const t of r.trace) {
      if (t.a2 !== '—') expect(t.a1[0], `reteste de ${t.sn} no mesmo testador`).not.toBe(t.a2[0]);
      if (t.a1.endsWith('FAIL') && t.a2.endsWith('FAIL')) expect(t.dest).toBe('NOK');
      else expect(t.dest).toBe('OK');
    }
  });

  test('both testers on first tests (alternative flow) keep the cell moving', async ({ page }) => {
    await page.goto('/projetos/harman-aft-duo/');
    await page.evaluate(() => (window as unknown as { __quality: (h: boolean) => void }).__quality(false));
    await page.evaluate(() => { const c = (window as unknown as { __aft: { cell: Cell } }).__aft.cell; c.params.mode = 'compartilhado'; c.params.firstFail = 0.5; c.params.realShare = 0.2; c.reset(); });
    await run(page, 1800);
    const s = await page.evaluate(() => ({ ...(window as unknown as { __aft: { cell: Cell } }).__aft.cell.stats }));
    expect(s.ok + s.nok).toBeGreaterThan(40);
    expect(s.retests).toBeGreaterThan(10);
    expect(s.maxIkErr).toBeLessThan(0.01);
    expect(s.minClear, `o robô encostou em: ${s.minClearAt}`).toBeGreaterThan(0);
    console.log(`aft duo (A e B testam): ${s.ok} OK, ${s.nok} NOK, ${s.retests} retestes, folga mínima ${s.minClear.toFixed(3)} m (${s.minClearAt})`);
  });

  test('throughput matches the reference; the robot reaches every point and touches nothing', async ({ page }) => {
    await page.goto(`/projetos/harman-aft-duo/?bench=${REFERENCE.minutes}`);
    const r = await page.waitForFunction(() => window.__aftBench, null, { timeout: 180_000 }).then(h => h.jsonValue());
    console.log(`aft duo: ${r!.ok} OK, ${r!.nok} NOK, ${r!.retests} retestes, IK ${r!.maxIkErr} m, folga mínima ${r!.minClear} m (${r!.minClearAt}) (${r!.ms} ms)`);
    expect({ minutes: r!.minutes, ok: r!.ok, nok: r!.nok }).toEqual(REFERENCE);
    expect(r!.maxIkErr).toBeLessThan(0.01);
    expect(r!.minClear, `o robô encostou em: ${r!.minClearAt}`).toBeGreaterThan(0);
  });
});

void cellOf;
