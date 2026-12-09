import { describe, expect, it } from 'vitest';
import { LAYOUT, OPEN, PITCH, TRAYS_TOTAL, ZONES, allocateSlots, boxesPerTray, capacity, fullTrayKg, liftTime, reelsPerTray, splitTrays } from '../../src/projects/grid-eparts/model';

describe('Grid E-parts · trays, boxes and positions', () => {
  it('splits the 52 trays 80/20: 42 with KB-02 boxes, 10 with KB-04 boxes', () => {
    expect(splitTrays()).toEqual({ small: 42, large: 10 });
    expect(LAYOUT.trays.small + LAYOUT.trays.large).toBe(TRAYS_TOTAL);
  });

  it('boxes per tray follow from the box size, reels per box from the box drawing (12 × 7″, 5 × 13″/15″)', () => {
    expect(LAYOUT.perBox).toEqual({ small: 12, large: 5 });
    expect(reelsPerTray(LAYOUT, 'small')).toBe(boxesPerTray(LAYOUT, 'small') * 12);
    expect(capacity(LAYOUT, 'large')).toBe(10 * reelsPerTray(LAYOUT, 'large'));
    expect(fullTrayKg(LAYOUT, 'small')).toBeLessThan(400);
  });

  it('every tray has its own place, out of the opening window, without overlapping', () => {
    const slots = allocateSlots(LAYOUT);
    expect(slots).toHaveLength(52);
    expect(slots.filter(s => s.kind === 'small')).toHaveLength(42);
    for (const z of new Set(slots.map(s => s.z))) {
      const col = slots.filter(s => s.z === z).sort((a, b) => a.y - b.y);
      for (let i = 1; i < col.length; i++) expect(col[i].y - col[i - 1].y).toBeGreaterThanOrEqual(PITCH[col[i - 1].kind] - 1e-6);
      for (const s of col) {
        const top = s.y + PITCH[s.kind];
        expect(top <= OPEN.y0 + 1e-6 || s.y >= ZONES.upper[0] - 1e-6).toBe(true);
        expect(top).toBeLessThanOrEqual(ZONES.upper[1] + 1e-6);
      }
    }
  });

  it('lift time: triangular profile on short moves, trapezoidal on long ones', () => {
    expect(liftTime(0, 1)).toBe(0);
    expect(liftTime(0.3, 1, 1.5)).toBeCloseTo(2 * Math.sqrt(0.3 / 1.5), 6);
    expect(liftTime(6, 1, 1.5)).toBeCloseTo(6 + 1 / 1.5, 6);
  });
});
