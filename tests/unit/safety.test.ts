import { describe, expect, it } from 'vitest';
import { BODY_GAP, STOP_MARGIN, cageSize, cageStudy, cageWithoutLimits, meshGap, metres, wallDistances } from '../../src/sim/safety';

const now = { xw: -2.05, xe: 2.05, zn: -1.65, zs: 1.6 };
const base = { x: 0, z: 0 };

describe('cage study', () => {
  it('measures the walls from the base and the cage size', () => {
    const d = wallDistances(now, { x: 0.5, z: -0.5 }), want = { xw: 2.55, xe: 1.55, zn: 1.15, zs: 2.1 };
    for (const k of Object.keys(want) as (keyof typeof want)[]) expect(d[k]).toBeCloseTo(want[k], 9);
    const s = cageSize(now);
    expect(s.w).toBeCloseTo(4.1, 9);
    expect(s.d).toBeCloseTo(3.25, 9);
    expect(s.area).toBeCloseTo(13.325, 9);
  });

  it('moves every mesh wall to the radius + 0.5 m, never closer, and never a machine face', () => {
    const c = cageWithoutLimits(now, base, 1.83);
    expect(c.xw).toBeCloseTo(-2.33, 9); expect(c.xe).toBeCloseTo(2.33, 9);
    expect(c.zn).toBeCloseTo(-2.33, 9); expect(c.zs).toBeCloseTo(2.33, 9);
    // a small robot leaves the walls already farther away where they are
    const small = cageWithoutLimits(now, base, 1.2);
    expect(small.xw).toBe(-2.05); expect(small.xe).toBe(2.05); expect(small.zn).toBeCloseTo(-1.7, 9); expect(small.zs).toBeCloseTo(1.7, 9);
    // machine faces (fixed) stay
    const w = cageWithoutLimits({ xw: -1.5, xe: 1.05, zn: -1.75, zs: 1.05 }, base, 1.78, ['xe', 'zs']);
    expect(w.xe).toBe(1.05); expect(w.zs).toBe(1.05);
    expect(w.xw).toBeCloseTo(-2.28, 9); expect(w.zn).toBeCloseTo(-2.28, 9);
  });

  it('gives the smallest gap to the mesh walls, and a cage with no limit leaves exactly the body gap', () => {
    expect(meshGap(now, base, 1.2)).toBeCloseTo(0.4, 9);
    expect(meshGap({ xw: -1.5, xe: 1.05, zn: -1.75, zs: 1.05 }, base, 1.23, ['xe', 'zs'])).toBeCloseTo(0.27, 9);
    const st = cageStudy({ base, reach: 1.54, tool: 0.29, used: 1.2, now });
    expect(st.restricted).toBeCloseTo(1.83, 9);
    expect(st.limited).toBeCloseTo(1.2 + STOP_MARGIN, 9);
    expect(meshGap(st.noLimits, base, st.restricted)).toBeCloseTo(BODY_GAP, 9);
  });

  it('writes metres the Brazilian way', () => {
    expect(metres(1.5)).toBe('1,50 m');
    expect(metres(13.325, 1)).toBe('13,3 m');
  });
});
