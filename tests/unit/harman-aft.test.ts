import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/sim/des';
import { DEFAULT_AFT, contactRate, firstTesters, maxFirstTests, newUnit, other, testPasses } from '../../src/projects/harman-aft/logic';

describe('AFT DUO test and retest rules', () => {
  it('fails the first test at the set rate, with the set share of real defects', () => {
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

  it('retests on the other tester, and keeps one socket for a retest when both testers do first tests', () => {
    expect(other('A')).toBe('B');
    expect(other('B')).toBe('A');
    expect(firstTesters('dedicado')).toEqual(['A']);
    expect(firstTesters('compartilhado')).toEqual(['A', 'B']);
    expect(maxFirstTests('dedicado', 2)).toBe(2);
    expect(maxFirstTests('compartilhado', 2)).toBe(3);
    expect(maxFirstTests('compartilhado', 1)).toBe(1);
  });
});
