import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/sim/des';
import { DEFAULT_AFT, aftCapacity, contactRate, maxFirstTests, newUnit, runinCapacity, testPasses } from '../../src/projects/harman-aft/logic';

describe('HARMAN Run-in + AFT rules', () => {
  it('fails the first AFT test at the set rate, with the set share of real defects', () => {
    const p = { ...DEFAULT_AFT, firstFail: 0.1, realShare: 0.3 }, rng = createRng(3), n = 40000;
    let fails = 0, real = 0;
    for (let i = 0; i < n; i++) {
      const u = newUnit(rng, p);
      if (!testPasses(rng, p, u)) { fails++; if (u.defect) real++; }
    }
    expect(fails / n).toBeCloseTo(0.1, 2);
    expect(real / fails).toBeGreaterThan(0.27);
    expect(real / fails).toBeLessThan(0.33);
  });

  it('a real defect never passes; a good module fails only by contact', () => {
    const p = { ...DEFAULT_AFT, firstFail: 0.2, realShare: 0.5 }, rng = createRng(9);
    for (let i = 0; i < 500; i++) expect(testPasses(rng, p, { defect: true })).toBe(false);
    expect(contactRate(p)).toBeCloseTo((0.2 - 0.1) / (1 - 0.1), 6);
    expect(contactRate({ firstFail: 0, realShare: 0.3 })).toBe(0);
  });

  it('fails Run-in at the set rate', () => {
    const p = { ...DEFAULT_AFT, runinFail: 0.05 }, rng = createRng(5), n = 20000;
    let f = 0;
    for (let i = 0; i < n; i++) if (newUnit(rng, p).runinFail) f++;
    expect(f / n).toBeCloseTo(0.05, 2);
  });

  it('keeps one AFT socket for a retest; stage capacities', () => {
    expect(maxFirstTests(6)).toBe(5);
    expect(runinCapacity({ ...DEFAULT_AFT, runinMin: 30 }, 20)).toBe(40);
    expect(aftCapacity({ ...DEFAULT_AFT, testS: 60, firstFail: 0 }, 6)).toBe(360);
  });
});
