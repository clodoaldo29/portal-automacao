import { describe, expect, it } from 'vitest';
import {
  CANDIDATES, DEFAULT_PARAMS, LAYOUT, MOTION, PRODUCTS, contactRate, createCore, farthestPoint, pairLimit, polar, reachVerdict,
  runScenario, scenarioList, type RouterParams,
} from '../../src/projects/harman-router/logic';

// HARMAN Smart Router: the pure model behind the 3D page and the scenario table.
// Scenario reference (KUKA KR 6 R1840-2 move times, default failures, 1 board per panel): units per hour after 10 minutes.
// When the cell logic, the layout or the move times change on purpose, re-measure and update in the same commit.
const REFERENCE: Record<string, Record<string, number>> = {
  'WCM BOT · 1 par': { wcm: 121 },
  'R1 · 1 par': { r1: 88 },
  'WCM BOT · 2 pares': { wcm: 223 },
  'R1 · 3 pares': { r1: 107 },
  'Toyota TAS 700 · 3 pares': { toyota: 81 },
  'LA DCM · 2 pares': { ladcm: 98 },
  'WCM BOT + R1 + Toyota TAS 700': { wcm: 92, r1: 51, toyota: 23 },
};

/** Plan footprint of a post: `w` across, from `a` to `a + d` along its angle. */
function rect(deg: number, a: number, w: number, d: number) {
  const c = polar(deg, a + d / 2, 0), t = (deg * Math.PI) / 180;
  const ex = [Math.cos(t), -Math.sin(t)], ez = [-Math.sin(t), -Math.cos(t)];
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([s, k]) => [c.x + ex[0] * s * d / 2 + ez[0] * k * w / 2, c.z + ex[1] * s * d / 2 + ez[1] * k * w / 2]);
}
/** Gap between two convex polygons (> 0: apart), by separating axes. */
function separated(p: number[][], q: number[][]) {
  let best = -Infinity;
  for (const poly of [p, q]) for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length], n = [z1 - z0, x0 - x1], l = Math.hypot(n[0], n[1]);
    const pr = (pts: number[][]) => pts.map(([x, z]) => (x * n[0] + z * n[1]) / l);
    const a = pr(p), b = pr(q);
    best = Math.max(best, Math.min(...b) - Math.max(...a), Math.min(...a) - Math.max(...b));
  }
  return best;
}

describe('HARMAN Smart Router', () => {
  it('products follow the HARMAN line balance sheets', () => {
    expect(PRODUCTS.wcm.target).toBe(209);
    expect(PRODUCTS.wcm.boards).toEqual([{ name: 'WCM BOT', ict: 23.08, router: 26.42 }]);
    expect(PRODUCTS.r1.target).toBe(125.3);
    expect(PRODUCTS.r1.boards.map(b => [b.ict, b.router])).toEqual([[9.28, 6.15], [6.89, 13.86], [4.97, 11.3]]);
    expect(PRODUCTS.toyota.target).toBe(67.5);
    expect(PRODUCTS.toyota.boards.map(b => b.ict)).toEqual([null, 50.9, null, 50.9]);
    expect(PRODUCTS.ladcm.boards).toEqual([{ name: 'LA DCM', ict: null, router: 71.5 }]);
    // a pair alone can never beat its slower machine
    expect(pairLimit(PRODUCTS.wcm)).toBeCloseTo(3600 / 26.42, 3);
    expect(pairLimit(PRODUCTS.toyota)).toBeCloseTo(3600 / 101.8, 3);
  });

  it('first failures split into real defects and contact failures', () => {
    expect(contactRate({ firstFail: 0.05, realShare: 0.3 })).toBeGreaterThan(0);
    expect(contactRate({ firstFail: 0, realShare: 0.3 })).toBe(0);
  });

  it('machines, supply posts and the robot pedestal do not overlap in plan', () => {
    const L = LAYOUT, posts: { name: string; r: number[][] }[] = [];
    for (let i = 0; i < 3; i++) {
      posts.push({ name: `ICT ${i + 1}`, r: rect(L.ict.deg[i], L.ict.a, L.ict.w, L.ict.d) });
      posts.push({ name: `Router ${i + 1}`, r: rect(L.router.deg[i], L.router.a, L.router.w, L.router.d) });
      posts.push({ name: `abastecimento ${i + 1}`, r: rect(L.supply.deg[i], L.supply.a, L.supply.w, L.supply.d) });
    }
    const ped = rect(0, -0.25, 0.5, 0.5);
    for (let i = 0; i < posts.length; i++) {
      expect(separated(posts[i].r, ped), `${posts[i].name} × pedestal`).toBeGreaterThan(0.2);
      for (let j = i + 1; j < posts.length; j++) expect(separated(posts[i].r, posts[j].r), `${posts[i].name} × ${posts[j].name}`).toBeGreaterThan(0);
    }
  });

  it('every pair runs: boards go ICT → Router → box, and N boards per panel give N boards per cycle', () => {
    const p: RouterParams = { ...DEFAULT_PARAMS, pairs: ['wcm', 'off', 'off'], firstFail: 0, cut: { ...DEFAULT_PARAMS.cut, wcm: 2 } };
    const one = runScenario({ ...p, cut: DEFAULT_PARAMS.cut }, MOTION.kr6), two = runScenario(p, MOTION.kr6);
    // two boards per panel: both machines take twice as long per panel, so the units per hour stay about the same
    expect(two.byProduct.wcm!).toBeGreaterThan(one.byProduct.wcm! * 0.85);
    expect(two.byProduct.wcm!).toBeLessThan(one.byProduct.wcm! * 1.1);
    const core = createCore({ ...p, pairs: ['r1', 'off', 'off'] });
    expect(core.pairs[0].product?.id).toBe('r1');
    expect(core.pairs[1].product).toBeNull();
  });

  it('scenario table matches the reference', () => {
    const list = scenarioList();
    expect(list).toHaveLength(22);
    for (const [label, ref] of Object.entries(REFERENCE)) {
      const sc = list.find(s => s.label === label)!;
      const r = runScenario({ ...DEFAULT_PARAMS, pairs: sc.pairs }, MOTION.kr6);
      const got = Object.fromEntries(Object.entries(r.byProduct).map(([k, v]) => [k, Math.round(v!)]));
      expect(got, label).toEqual(ref);
    }
  });

  it('reach: the KR 10 does not reach the farthest point, the KR 6 R1840-2 does', () => {
    const need = farthestPoint().r;
    const v = (id: string) => reachVerdict(CANDIDATES.find(c => c.id === id)!.reach, need).ok;
    expect(v('kr10')).toBe('não alcança');
    expect(v('kr6')).toBe('atende');
    expect(v('ur10e')).toBe('não alcança');
  });
});
