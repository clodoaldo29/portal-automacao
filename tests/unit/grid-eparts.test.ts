import { describe, expect, it } from 'vitest';
import { NEED, PROPOSTA_1, capacity, capacityByWeight, coverage, fullTrayKg, liftTime, reelsPerTray, reelsWithinPayload } from '../../src/projects/grid-eparts/model';

describe('Grid E-parts · capacity and weight (Proposta 1, colmeias)', () => {
  it('matches the comparison study: 1,512 small reels per tray, 45,360 in 30 trays; 80 large per tray, 1,760 in 22', () => {
    expect(reelsPerTray(PROPOSTA_1, 'small')).toBe(1512);
    expect(capacity(PROPOSTA_1, 'small')).toBe(45360);
    expect(reelsPerTray(PROPOSTA_1, 'large')).toBe(80);
    expect(capacity(PROPOSTA_1, 'large')).toBe(1760);
    expect(coverage(PROPOSTA_1, 'small')).toBeCloseTo(45360 / NEED.small, 6); // 100.76%
  });

  it('flags the small-reel tray over the 400 kg payload, as in the weight study (625 reels fit)', () => {
    expect(fullTrayKg(PROPOSTA_1, 'small')).toBeGreaterThan(400);
    expect(fullTrayKg(PROPOSTA_1, 'large')).toBeLessThan(400);
    expect(reelsWithinPayload(PROPOSTA_1, 'small')).toBe(625);
    expect(capacityByWeight(PROPOSTA_1, 'small')).toBe(625 * 30);
    expect(capacityByWeight(PROPOSTA_1, 'large')).toBe(1760);
  });

  it('lift time: triangular profile on short moves, trapezoidal on long ones', () => {
    expect(liftTime(0, 1)).toBe(0);
    expect(liftTime(0.3, 1, 1.5)).toBeCloseTo(2 * Math.sqrt(0.3 / 1.5), 6);
    expect(liftTime(6, 1, 1.5)).toBeCloseTo(6 + 1 / 1.5, 6);
    expect(liftTime(-6, 1, 1.5)).toBeCloseTo(liftTime(6, 1, 1.5), 9);
  });
});
