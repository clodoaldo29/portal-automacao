import { expect, test } from '@playwright/test';

// HARMAN WCM reference: 60 simulated minutes from the start (AFT boxes already testing, at spread-out times), default
// parameters: AFT 141 s per box, Laser Mark 31 s, CSL 24.5 s (HARMAN line balance), 5% first AFT failures (30% of
// them real defects, provisional). The fixed robot must reach every point (IK error under 1 cm) and never touch anything:
// the collision check (src/sim/robots/collision.ts) must report a positive clearance during the whole run.
// Since 15/12/2026 the robot also opens each AFT lid, closes it and presses start, and puts the module across the outfeed (84 → 78 per hour).
// When the cell logic or its defaults change on purpose, re-measure and update in the same commit.
const REFERENCE = { minutes: 60, ok: 78, nok: 1 };

type Stats = { ok: number; nok: number; retests: number; recovered: number; realNok: number; falseNok: number; robotT: number; t: number; minClear: number; minClearAt: string; maxIkErr: number };
type Cell = {
  step: (dt: number) => void;
  params: Record<string, number>;
  reset: () => void;
  setCage: (on: boolean) => void;
  stats: Stats;
  trace: { sn: string; a1: string; a2: string; laser: string; csl: string; dest: string }[];
  actor: { pose: number[] };
};
type Win = { __wcm: { cell: Cell; panel: () => void }; __quality: (h: boolean) => void };
const run = (page: import('@playwright/test').Page, seconds: number) =>
  page.evaluate(s => { const a = (window as unknown as Win).__wcm; for (let i = 0; i < 30 * s; i++) a.cell.step(1 / 30); a.panel(); }, seconds);
const setup = (page: import('@playwright/test').Page, p: Record<string, number>, cage = true) =>
  page.evaluate(([p, cage]) => { const c = (window as unknown as Win).__wcm.cell; Object.assign(c.params, p); c.setCage(cage as boolean); c.reset(); }, [p, cage] as const);
const result = (page: import('@playwright/test').Page) =>
  page.evaluate(() => { const c = (window as unknown as Win).__wcm.cell; return { s: { ...c.stats }, trace: c.trace.slice() }; });

test.describe('HARMAN WCM', () => {
  test('opens without errors and runs modules to packing', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/harman-wcm/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await run(page, 600);
    await expect(page.locator('#k-uph')).not.toHaveText('—');
    await expect(page.locator('#cap-rows tr')).toHaveCount(4);
    await expect(page.locator('#trace-rows tr').first()).toBeVisible();
    await page.click('#b-cage');
    await expect(page.locator('#b-cage')).toHaveAttribute('aria-pressed', 'false');
    expect(errors).toEqual([]);
  });

  test('AFT, Laser, CSL in order; a first AFT failure is retested in another box; NOK never reaches packing', async ({ page }) => {
    await page.goto('/projetos/harman-wcm/');
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await setup(page, { firstFail: 0.35, realShare: 0.5 });
    await run(page, 1500);
    const { s, trace } = await result(page);
    console.log(`wcm (muitas falhas): ${s.ok} OK, ${s.nok} NOK, ${s.retests} retestes, robô ${Math.round((s.robotT / s.t) * 100)}%, folga mínima ${s.minClear.toFixed(3)} m (${s.minClearAt})`);
    expect(s.retests).toBeGreaterThan(0);
    expect(s.recovered).toBeGreaterThan(0);
    expect(s.realNok + s.falseNok).toBe(s.nok);
    for (const t of trace) {
      if (t.a2 !== '—') expect(t.a1.split(' ')[0], `reteste de ${t.sn} na mesma caixa`).not.toBe(t.a2.split(' ')[0]);
      const bad = t.a1.endsWith('FAIL') && t.a2.endsWith('FAIL');
      expect(t.dest).toBe(bad ? 'NOK' : 'OK');
      if (t.dest === 'OK') { expect(t.laser).toBe('OK'); expect(t.csl).toBe('OK'); }
      else expect(t.laser).toBe('—');
    }
    expect(s.maxIkErr).toBeLessThan(0.01);
    expect(s.minClear, `o robô encostou em: ${s.minClearAt}`).toBeGreaterThan(0);
  });

  test('short machine times: the robot works hard, stays inside its base turn and touches nothing (cage off too)', async ({ page }) => {
    await page.goto('/projetos/harman-wcm/');
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await setup(page, { aftS: 40, laserS: 10, cslS: 10, firstFail: 0.15 }, false);
    const turns = await page.evaluate(() => {
      const c = (window as unknown as Win).__wcm.cell;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 30 * 1200; i++) { c.step(1 / 30); lo = Math.min(lo, c.actor.pose[0]); hi = Math.max(hi, c.actor.pose[0]); }
      return { lo, hi };
    });
    const { s } = await result(page);
    console.log(`wcm (tempos curtos, sem gaiola): ${s.ok} OK, ${s.nok} NOK, robô ${Math.round((s.robotT / s.t) * 100)}%, base ${turns.lo.toFixed(2)}…${turns.hi.toFixed(2)} rad, folga mínima ${s.minClear.toFixed(3)} m (${s.minClearAt})`);
    expect(s.ok + s.nok).toBeGreaterThan(28); // the robot is the limit here (98%): lids and start buttons included
    expect(turns.hi - turns.lo, 'a base não pode dar voltas seguidas').toBeLessThan(2 * Math.PI);
    expect(s.maxIkErr).toBeLessThan(0.01);
    expect(s.minClear, `o robô encostou em: ${s.minClearAt}`).toBeGreaterThan(0);
  });

  test('throughput matches the reference; the robot reaches every point and touches nothing', async ({ page }) => {
    await page.goto(`/projetos/harman-wcm/?bench=${REFERENCE.minutes}`);
    const r = await page.waitForFunction(() => window.__wcmBench, null, { timeout: 180_000 }).then(h => h.jsonValue());
    console.log(`wcm: ${r!.ok} OK, ${r!.nok} NOK, ${r!.retests} retestes, robô ${r!.robotUse}, IK ${r!.maxIkErr} m, folga mínima ${r!.minClear} m (${r!.minClearAt}) (${r!.ms} ms)`);
    expect({ minutes: r!.minutes, ok: r!.ok, nok: r!.nok }).toEqual(REFERENCE);
    expect(r!.maxIkErr).toBeLessThan(0.01);
    expect(r!.minClear, `o robô encostou em: ${r!.minClearAt}`).toBeGreaterThan(0);
  });
});
