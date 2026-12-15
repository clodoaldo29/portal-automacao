import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/sim/des';
import { DEFAULT_WCM, OPS_TODAY, TODAY, aftCapacity, contactRate, cslCapacity, laserCapacity, newUnit, testPasses } from '../../src/projects/harman-wcm/logic';

describe('HARMAN WCM rules', () => {
  it('fails the first AFT test at the set rate, with the set share of real defects', () => {
    const p = { ...DEFAULT_WCM, firstFail: 0.1, realShare: 0.3 }, rng = createRng(3), n = 40000;
    let fails = 0, real = 0;
    for (let i = 0; i < n; i++) {
      const u = newUnit(rng, p);
      if (!testPasses(rng, p, u)) { fails++; if (u.defect) real++; }
    }
    expect(fails / n).toBeCloseTo(0.1, 2);
    expect(real / fails).toBeGreaterThan(0.27);
    expect(real / fails).toBeLessThan(0.33);
  });

  it('a real defect never passes', () => {
    const p = { ...DEFAULT_WCM, firstFail: 0.2, realShare: 0.5 }, rng = createRng(9);
    for (let i = 0; i < 500; i++) expect(testPasses(rng, p, { defect: true })).toBe(false);
    expect(contactRate({ firstFail: 0, realShare: 0.3 })).toBe(0);
  });

  it('machine capacities match HARMAN\'s line balance (3600 / cycle)', () => {
    const p = { ...DEFAULT_WCM, firstFail: 0 };
    expect(Math.round(aftCapacity(p, 4))).toBe(TODAY[0].perHour);
    expect(Math.round(laserCapacity(p))).toBe(TODAY[1].perHour);
    expect(Math.round(cslCapacity(p))).toBe(147);
    expect(OPS_TODAY).toBeCloseTo(2, 6);
  });
});
