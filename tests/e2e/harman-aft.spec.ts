import { expect, test } from '@playwright/test';

// HARMAN Run-in + AFT reference: 60 simulated minutes from the start (Run-in full, at spread-out times), default
// (provisional) parameters: Run-in 30 min (1% fail), AFT test 60 s, 5% first failures (30% of them real defects).
// The fixed robot must reach every point (IK error under 1 cm) and never touch anything: the collision check
// (src/sim/robots/collision.ts) must report a positive clearance during the whole run.
// When the cell logic or its defaults change on purpose, re-measure and update in the same commit.
const REFERENCE = { minutes: 60, ok: 39, nok: 0 };

type Stats = { ok: number; nok: number; nokRunin: number; retests: number; recovered: number; realNok: number; falseNok: number; robotT: number; t: number; minClear: number; minClearAt: string; maxIkErr: number };
type Cell = {
  step: (dt: number) => void;
  params: Record<string, number>;
  reset: () => void;
  setCage: (on: boolean) => void;
  stats: Stats;
  trace: { sn: string; ri: string; a1: string; a2: string; dest: string }[];
};
type Win = { __aft: { cell: Cell; panel: () => void }; __quality: (h: boolean) => void };
const run = (page: import('@playwright/test').Page, seconds: number) =>
  page.evaluate(s => { const a = (window as unknown as Win).__aft; for (let i = 0; i < 30 * s; i++) a.cell.step(1 / 30); a.panel(); }, seconds);
const setup = (page: import('@playwright/test').Page, p: Record<string, number>, cage = true) =>
  page.evaluate(([p, cage]) => { const c = (window as unknown as Win).__aft.cell; Object.assign(c.params, p); c.setCage(cage as boolean); c.reset(); }, [p, cage] as const);
const result = (page: import('@playwright/test').Page) =>
  page.evaluate(() => { const c = (window as unknown as Win).__aft.cell; return { s: { ...c.stats }, trace: c.trace.slice() }; });

test.describe('HARMAN Run-in + AFT', () => {
  test('opens without errors and tests modules', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/projetos/harman-runin-aft/');
    await expect(page.locator('#stage canvas')).toBeVisible();
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await run(page, 600);
    await expect(page.locator('#k-uph')).not.toHaveText('—');
    await expect(page.locator('#cap-rows tr')).toHaveCount(3);
    await expect(page.locator('#trace-rows tr').first()).toBeVisible();
    // the cage button hides the cage
    await page.click('#b-cage');
    await expect(page.locator('#b-cage')).toHaveAttribute('aria-pressed', 'false');
    expect(errors).toEqual([]);
  });

  test('Run-in, then AFT; a first AFT failure is retested on another tester; failures never reach the OK belt', async ({ page }) => {
    await page.goto('/projetos/harman-runin-aft/');
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    // short Run-in and many failures, so that every path shows up
    await setup(page, { runinMin: 3, runinFail: 0.1, firstFail: 0.4, realShare: 0.5 });
    await run(page, 1500);
    const { s, trace } = await result(page);
    console.log(`run-in + aft (muitas falhas): ${s.ok} OK, ${s.nok} NOK (${s.nokRunin} no Run-in), ${s.retests} retestes, robô ${Math.round((s.robotT / s.t) * 100)}%, folga mínima ${s.minClear.toFixed(3)} m (${s.minClearAt})`);
    expect(s.retests).toBeGreaterThan(0);
    expect(s.recovered).toBeGreaterThan(0);
    expect(s.nokRunin).toBeGreaterThan(0);
    expect(s.nokRunin + s.realNok + s.falseNok).toBe(s.nok);
    for (const t of trace) {
      if (t.a2 !== '—') expect(t.a1[0], `reteste de ${t.sn} no mesmo testador`).not.toBe(t.a2[0]);
      const bad = t.ri.endsWith('FAIL') || (t.a1.endsWith('FAIL') && t.a2.endsWith('FAIL'));
      expect(t.dest).toBe(bad ? 'NOK' : 'OK');
      if (t.ri.endsWith('FAIL')) expect(t.a1).toBe('—');
    }
    expect(s.maxIkErr).toBeLessThan(0.01);
    expect(s.minClear, `o robô encostou em: ${s.minClearAt}`).toBeGreaterThan(0);
  });

  test('with a short Run-in the robot works every position and still touches nothing (cage off too)', async ({ page }) => {
    await page.goto('/projetos/harman-runin-aft/');
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await setup(page, { runinMin: 1, firstFail: 0.2 }, false);
    await run(page, 1800);
    const { s } = await result(page);
    console.log(`run-in + aft (Run-in curto, sem gaiola): ${s.ok} OK, ${s.nok} NOK, robô ${Math.round((s.robotT / s.t) * 100)}%, folga mínima ${s.minClear.toFixed(3)} m (${s.minClearAt})`);
    expect(s.ok + s.nok).toBeGreaterThan(40);
    expect(s.maxIkErr).toBeLessThan(0.01);
    expect(s.minClear, `o robô encostou em: ${s.minClearAt}`).toBeGreaterThan(0);
  });

  test('throughput matches the reference; the robot reaches every point and touches nothing', async ({ page }) => {
    await page.goto(`/projetos/harman-runin-aft/?bench=${REFERENCE.minutes}`);
    const r = await page.waitForFunction(() => window.__aftBench, null, { timeout: 180_000 }).then(h => h.jsonValue());
    console.log(`run-in + aft: ${r!.ok} OK, ${r!.nok} NOK, ${r!.retests} retestes, robô ${r!.robotUse}, IK ${r!.maxIkErr} m, folga mínima ${r!.minClear} m (${r!.minClearAt}) (${r!.ms} ms)`);
    expect({ minutes: r!.minutes, ok: r!.ok, nok: r!.nok }).toEqual(REFERENCE);
    expect(r!.maxIkErr).toBeLessThan(0.01);
    expect(r!.minClear, `o robô encostou em: ${r!.minClearAt}`).toBeGreaterThan(0);
  });

  // Each robot keeps every joint inside its data-sheet range (UR10e/UR20 ±360°; KUKA KR 10 A1 ±170°, A6 ±350°…),
  // with many failures so that every move (NOK box included) shows up.
  for (const robo of ['ur10e', 'ur20', 'kuka']) test(`${robo}: joints stay inside the data-sheet limits`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`/projetos/harman-runin-aft/?robo=${robo}`);
    await page.evaluate(() => (window as unknown as Win).__quality(false));
    await setup(page, { runinMin: 2, firstFail: 0.3, runinFail: 0.1 });
    const r = await page.evaluate(() => {
      const c = (window as unknown as { __aft: { cell: Cell & { arm: { ur: { q: number[] } }; limits: [number, number][]; armRadius: () => number; study: { used: number } } } }).__aft.cell;
      const lo = c.limits.map(() => Infinity), hi = c.limits.map(() => -Infinity);
      let radius = 0;
      for (let i = 0; i < 30 * 1200; i++) {
        c.step(1 / 30);
        c.arm.ur.q.forEach((x, j) => { const d = x * 180 / Math.PI; lo[j] = Math.min(lo[j], d); hi[j] = Math.max(hi[j], d); });
        if (i % 3 === 0) radius = Math.max(radius, c.armRadius());
      }
      return { lo, hi, limits: c.limits, s: { ...c.stats }, radius, used: c.study.used };
    });
    console.log(`${robo}: ` + r.lo.map((l, j) => `J${j + 1} ${Math.round(l)}…${Math.round(r.hi[j])}°`).join(', '));
    // the operating space drawn by the Segurança button (and used in the cage study) covers what the robot really uses
    console.log(`${robo}: espaço usado ${r.radius.toFixed(3)} m (declarado ${r.used} m)`);
    expect(r.radius).toBeLessThanOrEqual(r.used + 0.005);
    r.limits.forEach(([min, max], j) => {
      expect(r.lo[j], `J${j + 1} abaixo de ${min}°`).toBeGreaterThan(min);
      expect(r.hi[j], `J${j + 1} acima de ${max}°`).toBeLessThan(max);
    });
    expect(r.s.ok + r.s.nok).toBeGreaterThan(30);
    expect(r.s.maxIkErr).toBeLessThan(0.01);
    expect(r.s.minClear, `o robô encostou em: ${r.s.minClearAt}`).toBeGreaterThan(0);
  });

  // Cage sized for the robot with no software limit (?gaiola=nr12): every mesh wall at reach + tool + 0.5 m from the base,
  // the robot still touches nothing; the Segurança button draws the study and the panel shows both cages.
  for (const robo of ['kuka', 'ur20']) test(`${robo}: NR-12 cage with no software limit`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`/projetos/harman-runin-aft/?robo=${robo}&gaiola=nr12`);
    type Rect = { xw: number; xe: number; zn: number; zs: number };
    const r = await page.evaluate(() => {
      const c = (window as unknown as { __aft: { cell: { params: Record<string, number>; reset: () => void; step: (dt: number) => void; cageRect: Rect; study: { base: { x: number; z: number }; restricted: number; noLimits: Rect; fixed: string[] }; stats: { ok: number; nok: number; maxIkErr: number; minClear: number; minClearAt: string } } } }).__aft.cell;
      Object.assign(c.params, { runinMin: 2, firstFail: 0.3, runinFail: 0.1 }); c.reset();
      for (let i = 0; i < 30 * 900; i++) c.step(1 / 30);
      const st = c.study, R = c.cageRect, b = st.base;
      const d = { xw: b.x - R.xw, xe: R.xe - b.x, zn: b.z - R.zn, zs: R.zs - b.z };
      const gaps = (Object.keys(d) as (keyof typeof d)[]).filter(k => !st.fixed.includes(k)).map(k => d[k] - st.restricted);
      return { same: JSON.stringify(R) === JSON.stringify(st.noLimits), gap: Math.min(...gaps), s: { ...c.stats } };
    });
    console.log(`${robo} gaiola NR-12: folga mínima ${r.gap.toFixed(3)} m até a tela, ${r.s.ok} OK, colisão ${r.s.minClear.toFixed(3)} m (${r.s.minClearAt})`);
    expect(r.same).toBe(true);
    expect(r.gap).toBeGreaterThanOrEqual(0.5 - 1e-9);
    expect(r.s.ok + r.s.nok).toBeGreaterThan(10);
    expect(r.s.maxIkErr).toBeLessThan(0.01);
    expect(r.s.minClear, `o robô encostou em: ${r.s.minClearAt}`).toBeGreaterThan(0);
    await expect(page.locator('#safe-rows tr')).toHaveCount(5);
    await expect(page.locator('#safe-col-nr12')).toHaveClass(/on/);
    await expect(page.locator('#p-gaiola')).toHaveValue('nr12');
    await page.click('#b-safety');
    await expect(page.locator('#b-safety')).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
  });
});
