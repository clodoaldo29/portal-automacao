import { expect, test, type Page } from '@playwright/test';

// HARMAN Smart Router reference: 60 simulated minutes from the start with the default parameters (pairs WCM BOT,
// Toyota TAS 700 and R1; 5% first ICT failures, 30% of them real defects; 1 board per panel), KUKA KR 20 R3100, the
// pinwheel layout with the worst-case machine sizes and the Routers' two trays.
// The robot must reach every point (IK error under 1 cm) and never touch anything, not even itself: the collision check
// (src/sim/robots/collision.ts) must report a positive clearance during the whole run.
// When the cell logic, the layout or its defaults change on purpose, re-measure and update in the same commit.
// Measured 23/12/2026 (KR 20 R3100 speeds from KUKA's data sheet; OK and NOK boxes lengthwise side by side, NOK in the
// corner): 55 WCM BOT, 14.8 Toyota TAS 700 (59 boards), 19.3 R1 (58 boards) per hour; the robot busy 100%.
const REFERENCE = { minutes: 60, boards: [57, 61, 61], nok: 3 };

type Cell = {
  step: (dt: number) => void;
  params: Record<string, unknown>;
  reset: () => void;
  setCage: (on: boolean) => void;
  arm: { ur: { q: number[] } };
  limits: [number, number][];
  core: { pairs: { boards: number; nok: number; retests: number }[] };
  stats: { t: number; robotT: number; maxIkErr: number; minClear: number; minClearAt: string };
};
type Win = { __router: { cell: Cell; panel: () => void } };
type Bench = { minutes: number; boards: number[]; units: number[]; nok: number; robotUse: number; maxIkErr: number; minClear: number; minClearAt: string; accesses: number; zoneBreach: number; qMin: number[]; qMax: number[]; ms: number };

/** Runs `seconds` with the given parameters and returns the joint ranges and the statistics. */
const runWith = (page: Page, p: Record<string, unknown>, seconds: number) =>
  page.evaluate(([p, seconds]) => {
    const c = (window as unknown as Win).__router.cell;
    Object.assign(c.params, p); c.reset();
    const lo = c.limits.map(() => Infinity), hi = c.limits.map(() => -Infinity);
    for (let i = 0; i < 30 * (seconds as number); i++) {
      c.step(1 / 30);
      c.arm.ur.q.forEach((x, j) => { const d = (x * 180) / Math.PI; lo[j] = Math.min(lo[j], d); hi[j] = Math.max(hi[j], d); });
    }
    return { lo, hi, limits: c.limits, s: { ...c.stats }, pairs: c.core.pairs.map(q => ({ boards: q.boards, nok: q.nok, retests: q.retests })) };
  }, [p, seconds] as const);

test.describe('HARMAN Smart Router', () => {
  test('opens without errors: panel, scenario table, reach table', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/harman-smart-router/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await page.evaluate(() => { const a = (window as unknown as Win).__router; for (let i = 0; i < 30 * 300; i++) a.cell.step(1 / 30); a.panel(); });
    await expect(page.locator('#k-boards')).not.toHaveText('—');
    await expect(page.locator('#pair-rows tr')).toHaveCount(3);
    await expect(page.locator('#trace-rows tr').first()).toBeVisible();
    await page.click('#tab-cen');
    await expect(page.locator('#scen-rows tr:not(.group)')).toHaveCount(22);
    await expect(page.locator('#reach-rows tr')).toHaveCount(7);
    await expect(page.locator('#cen-robot')).toContainText('KR 20 R3100');
    await expect(page.locator('#reach-rows tr .met')).toHaveCount(1);
    await page.click('#b-cage');
    await expect(page.locator('#b-cage')).toHaveAttribute('aria-pressed', 'false');
    expect(errors).toEqual([]);
  });

  test('throughput matches the reference; the robot reaches every point and touches nothing', async ({ page }) => {
    await page.goto(`/projetos/harman-smart-router/?bench=${REFERENCE.minutes}`);
    const r = (await page.waitForFunction(() => (window as unknown as { __routerBench?: Bench }).__routerBench, null, { timeout: 180_000 }).then(h => h.jsonValue())) as Bench;
    console.log(`router: placas ${r.boards.join('/')}, unidades ${r.units.join('/')}, ${r.nok} NOK, robô ${r.robotUse}, IK ${r.maxIkErr} m, folga mínima ${r.minClear} m (${r.minClearAt}), ${r.accesses} acessos às caixas (${r.zoneBreach} com o robô na zona), juntas ${r.qMin.map((l, j) => `A${j + 1} ${l}…${r.qMax[j]}°`).join(', ')} (${r.ms} ms)`);
    expect({ minutes: r.minutes, boards: r.boards, nok: r.nok }).toEqual(REFERENCE);
    expect(r.maxIkErr).toBeLessThan(0.01);
    expect(r.minClear, `o robô encostou em: ${r.minClearAt}`).toBeGreaterThan(0);
    // the operator swapped boxes through the curtain, and the robot never was in that zone meanwhile
    expect(r.accesses).toBeGreaterThan(0);
    expect(r.zoneBreach).toBe(0);
  });

  // many failures (NOK box, re-seats), cut panels carried one and two at a time: every path of the gripper
  for (const [name, p] of [
    ['muitas falhas', { firstFail: 0.35, realShare: 0.5 }],
    ['2 placas por corte, 1 por viagem', { cut: { wcm: 2, r1: 2, toyota: 2, ladcm: 2 }, perTrip: 1 }],
    ['3 placas por corte, 2 por viagem', { pairs: ['ladcm', 'wcm', 'r1'], cut: { wcm: 3, r1: 2, toyota: 1, ladcm: 3 }, perTrip: 2 }],
  ] as const) test(`${name}: joints inside the KUKA limits, no contact`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/projetos/harman-smart-router/');
    const r = await runWith(page, p, 1200);
    console.log(`${name}: ` + r.lo.map((l, j) => `A${j + 1} ${Math.round(l)}…${Math.round(r.hi[j])}°`).join(', '));
    console.log(`${name}: placas ${r.pairs.map(q => q.boards).join('/')}, NOK ${r.pairs.map(q => q.nok).join('/')}, IK ${r.s.maxIkErr.toFixed(4)} m, folga ${r.s.minClear.toFixed(3)} m (${r.s.minClearAt})`);
    r.limits.forEach(([min, max], j) => {
      expect(r.lo[j], `A${j + 1} abaixo de ${min}°`).toBeGreaterThan(min);
      expect(r.hi[j], `A${j + 1} acima de ${max}°`).toBeLessThan(max);
    });
    for (const q of r.pairs) expect(q.boards).toBeGreaterThan(5);
    if ('firstFail' in p) expect(r.pairs.reduce((a, q) => a + q.nok, 0)).toBeGreaterThan(0);
    expect(r.s.maxIkErr).toBeLessThan(0.01);
    expect(r.s.minClear, `o robô encostou em: ${r.s.minClearAt}`).toBeGreaterThan(0);
  });
});
