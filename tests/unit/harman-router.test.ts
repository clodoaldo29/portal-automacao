import { describe, expect, it } from 'vitest';
import {
  BOX_SLOTS, NOK_SLOTS, CANDIDATES, DEFAULT_PARAMS, FACE_LEN, FACES, HALF, LAYOUT, MOTION, PEDESTAL, PRODUCTS, STATION_ORDER, STATION_START, contactRate, createCore,
  facePoint, farthestPoint, pairLimit, reachVerdict, runScenario, scenarioList, slotPlace, stationPoint, type RouterParams,
} from '../../src/projects/harman-router/logic';
import { OPERATOR_RING } from '../../src/projects/harman-router/operator';

// HARMAN Smart Router: the pure model behind the 3D page and the scenario table.
// Scenario reference (KUKA KR 20 R3100 move times, default failures, 1 board per panel): units per hour after 10 minutes.
// When the cell logic, the layout or the move times change on purpose, re-measure and update in the same commit.
// Measured 23/12/2026 (pinwheel layout with 300 mm conveyors, worst-case machine sizes, Routers with two trays, OK and NOK boxes lengthwise
// side by side, KR 20 R3100 speeds from KUKA's data sheet).
const REFERENCE: Record<string, Record<string, number>> = {
  'WCM BOT · 1 par': { wcm: 99 },
  'R1 · 1 par': { r1: 55 },
  'WCM BOT · 2 pares': { wcm: 166 },
  'R1 · 3 pares': { r1: 56 },
  'Toyota TAS 700 · 3 pares': { toyota: 51 },
  'LA DCM · 2 pares': { ladcm: 99 },
  'WCM BOT + R1 + Toyota TAS 700': { wcm: 56, r1: 20, toyota: 15 },
};

/** Plan footprint (axis-aligned: the faces are) of a part of a station: from s0 to s1 along face f, dd0 to dd1 behind it. */
function rect(f: number, s0: number, s1: number, dd0: number, dd1: number) {
  const a = facePoint(f, s0, dd0, 0), b = facePoint(f, s1, dd1, 0);
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
}
type Rect = ReturnType<typeof rect>;
/** Gap between two rectangles (> 0: apart). */
const gap = (p: Rect, q: Rect) => Math.max(q.x0 - p.x1, p.x0 - q.x1, q.z0 - p.z1, p.z0 - q.z1);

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

  it('worst-case sizes: loader 460 class, Teradyne TestStation LH, SCHUNK SAR-1300 (both generations), KLT 600 × 400 lengthwise', () => {
    expect([LAYOUT.feed.loader.d, LAYOUT.feed.loader.w, LAYOUT.feed.loader.h]).toEqual([1.25, 0.845, 1.25]);
    expect([LAYOUT.ict.w, LAYOUT.ict.d]).toEqual([0.889, 1.105]);
    expect(LAYOUT.router.w).toBe(LAYOUT.router.body);
    expect(LAYOUT.router.shuttle + LAYOUT.router.depth).toBeCloseTo(2.116, 6);
    expect(LAYOUT.router.trayS).toHaveLength(2);
    expect(FACE_LEN).toBeCloseTo(3.614, 6);
  });

  it('the pinwheel: pair 01 west, 02 north, 03 east, each in the order of its flow; nothing overlaps in plan', () => {
    expect(FACES.map(f => f.name)).toEqual(['oeste', 'norte', 'leste']);
    expect(STATION_ORDER).toEqual(['feed', 'ict', 'router', 'box', 'nok']);
    // each side starts where the previous one ends (a gap at the corner), all at the same distance from the robot
    for (let f = 0; f < 3; f++) {
      const a = facePoint(f, 0, 0, 0), b = facePoint(f, FACE_LEN, 0, 0);
      expect(Math.abs(b.x * FACES[f].n[0] + b.z * FACES[f].n[1])).toBeCloseTo(HALF, 6);
      expect(Math.abs(a.x * FACES[f].n[0] + a.z * FACES[f].n[1])).toBeCloseTo(HALF, 6);
    }
    const L = LAYOUT, S = STATION_START, parts: { name: string; r: Rect }[] = [];
    for (let f = 0; f < 3; f++) {
      const c = S.feed + L.feed.s, R = L.router, rd = R.shuttle + R.depth;
      parts.push({ name: `esteira ${f + 1}`, r: rect(f, S.feed, S.feed + L.feed.w, 0, L.feed.d) });
      parts.push({ name: `loader ${f + 1}`, r: rect(f, c - L.feed.loader.w / 2, c + L.feed.loader.w / 2, L.feed.d + 0.001, L.feed.d + L.feed.loader.d) });
      parts.push({ name: `ICT ${f + 1}`, r: rect(f, S.ict, S.ict + L.ict.w, 0, L.ict.d) });
      parts.push({ name: `Router ${f + 1}`, r: rect(f, S.router, S.router + R.body, 0, rd) });
      parts.push({ name: `console ${f + 1}`, r: rect(f, S.router + (R.body - R.console[0]) / 2, S.router + (R.body + R.console[0]) / 2, rd + L.gap, rd + L.gap + R.console[1]) });
      parts.push({ name: `caixa NOK ${f + 1}`, r: rect(f, S.nok, S.nok + L.nok.w, 0, L.nok.d) });
      parts.push({ name: `caixa OK ${f + 1}`, r: rect(f, S.box, S.box + L.box.w, 0, L.box.d) });
    }
    const half = 0.375, ped = { x0: -half, x1: half, z0: -half, z1: half };
    for (let i = 0; i < parts.length; i++) {
      expect(gap(parts[i].r, ped), `${parts[i].name} × pedestal`).toBeGreaterThan(0.5);
      for (let j = i + 1; j < parts.length; j++) expect(gap(parts[i].r, parts[j].r), `${parts[i].name} × ${parts[j].name}`).toBeGreaterThan(0);
    }
    // the slots of both boxes stay inside the KLT (lengthwise: 400 along the side, 600 going out)
    for (const at of ['box', 'nok'] as const) for (let n = 0; n < (at === 'box' ? BOX_SLOTS : NOK_SLOTS); n++) {
      const B = L[at], sp = slotPlace(n, at), s = sp.s - STATION_START[at];
      expect([B.klt[0], B.klt[1]]).toEqual([0.4, 0.6]);
      expect(s - 0.09).toBeGreaterThan((B.w - B.klt[0]) / 2 + 0.012);
      expect(s + 0.09).toBeLessThan((B.w + B.klt[0]) / 2 - 0.012);
      expect(sp.dd).toBeGreaterThan((B.d - B.klt[1]) / 2 + 0.03);
      expect(sp.dd).toBeLessThan((B.d + B.klt[1]) / 2 - 0.03);
    }
    // both boxes fill from the outer slot inward, on the insert's pitch
    expect(slotPlace(1).dd).toBeLessThan(slotPlace(0).dd);
    expect(slotPlace(1, 'nok').dd).toBeLessThan(slotPlace(0, 'nok').dd);
    // the gripper's yaw puts head A on the outer side of every face
    for (let f = 0; f < 3; f++) {
      const p = stationPoint({ pair: f, at: 'ict' });
      expect(Math.sin(p.psi)).toBeCloseTo(FACES[f].n[0], 6);
      expect(Math.cos(p.psi)).toBeCloseTo(FACES[f].n[1], 6);
    }
  });

  it('every pair runs: boards go ICT → Router → box, and N boards per panel give N boards per cycle', () => {
    const p: RouterParams = { ...DEFAULT_PARAMS, pairs: ['wcm', 'off', 'off'], firstFail: 0, cut: { ...DEFAULT_PARAMS.cut, wcm: 2 } };
    const one = runScenario({ ...p, cut: DEFAULT_PARAMS.cut }, MOTION.kr20), two = runScenario(p, MOTION.kr20);
    // two boards per panel: both machines take twice as long per panel, so the units per hour stay about the same
    expect(two.byProduct.wcm!).toBeGreaterThan(one.byProduct.wcm! * 0.85);
    expect(two.byProduct.wcm!).toBeLessThan(one.byProduct.wcm! * 1.15);
    const core = createCore({ ...p, pairs: ['r1', 'off', 'off'] });
    expect(core.pairs[0].product?.id).toBe('r1');
    expect(core.pairs[1].product).toBeNull();
    expect(core.pairs[0].router.trays).toHaveLength(2);
  });

  it('two trays: the Router cuts on one while the robot unloads and loads the other', () => {
    // LA DCM (Router only, 71.5 s per board): the spindle never waits for the robot
    const r = runScenario({ ...DEFAULT_PARAMS, pairs: ['ladcm', 'off', 'off'] }, MOTION.kr20);
    expect(r.pairs[0].router).toBeGreaterThan(0.95);
    expect(r.byProduct.ladcm!).toBeGreaterThan(pairLimit(PRODUCTS.ladcm) * 0.95);
  });

  it('scenario table matches the reference', () => {
    const list = scenarioList();
    expect(list).toHaveLength(22);
    for (const [label, ref] of Object.entries(REFERENCE)) {
      const sc = list.find(s => s.label === label)!;
      const r = runScenario({ ...DEFAULT_PARAMS, pairs: sc.pairs }, MOTION.kr20);
      const got = Object.fromEntries(Object.entries(r.byProduct).map(([k, v]) => [k, Math.round(v!)]));
      expect(got, label).toEqual(ref);
    }
  });

  it('reach in the worst case: no UR and no KUKA up to the KR 50 R2500; the KR 20 R3100 does', () => {
    const need = farthestPoint();
    console.log(`alcance: ${need.r.toFixed(3)} m (${need.where})`);
    expect(need.r).toBeGreaterThan(2.7);
    expect(need.r).toBeLessThan(2.951);
    const v = (id: string) => reachVerdict(CANDIDATES.find(c => c.id === id)!.reach, need.r).ok;
    for (const id of ['ur30', 'ur20', 'kr6', 'kr16', 'kr30', 'kr50']) expect(v(id), id).toBe('não alcança');
    expect(v('kr20r3100')).toBe('atende');
    expect(PEDESTAL.kr20).toBe(0.8);
  });

  it("the operator's aisle stays 0.3 m or more from every machine, the cage and the room's walls", () => {
    // footprints (face s and dd ranges): loader, conveyor with its hood, ICT with the swept circle of its monitor and
    // keyboard (axis 1.45 m out, radius 0.395 m), Router with its console, the boxes up to the curtain
    const F = LAYOUT.feed, R = LAYOUT.router, sc = STATION_START.feed + F.s;
    const parts: [string, number, number, number, number][] = [
      ['loader', sc - F.loader.w / 2, sc + F.loader.w / 2, F.d, F.d + F.loader.d],
      ['esteira', STATION_START.feed, STATION_START.feed + F.w, 0, F.d],
      ['ICT e monitor', STATION_START.ict, STATION_START.ict + LAYOUT.ict.w + 0.2, 0, 1.45 + 0.395],
      ['Router e console', STATION_START.router, STATION_START.router + R.w, 0, R.shuttle + R.depth + LAYOUT.gap + R.console[1]],
      ['caixas e cortina', STATION_START.box, FACE_LEN, 0, 0.8],
    ];
    const rects = FACES.flatMap((_, f) => parts.map(([name, s0, s1, d0, d1]) => {
      const a = facePoint(f, s0, d0, 0), b = facePoint(f, s1, d1, 0);
      return { name: `${name} ${f + 1}`, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
    }));
    // the south side's fence: from the end of pair 03 (at the curtain) down to HALF + 0.6, across to pair 01's start
    const e = facePoint(2, FACE_LEN, 0.75, 0), w = facePoint(0, 0, 1.0, 0);
    rects.push({ name: 'cerca sul', x0: Math.min(e.x, w.x), x1: Math.max(e.x, w.x), z0: e.z, z1: HALF + 0.6 });
    let worst = Infinity;
    OPERATOR_RING.forEach((a, n) => {
      const b = OPERATOR_RING[(n + 1) % OPERATOR_RING.length], steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.02);
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps, z = a.z + ((b.z - a.z) * k) / steps;
        for (const r of rects) {
          const d = Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));
          worst = Math.min(worst, d);
          expect(d, `${r.name} em (${x.toFixed(2)}, ${z.toFixed(2)})`).toBeGreaterThan(0.3);
        }
        expect(Math.abs(x)).toBeLessThan(5.9 - 0.3); // room 11.8 x 9.8 m, centred on z = -1.0
        expect(z).toBeGreaterThan(-5.9 + 0.3);
        expect(z).toBeLessThan(3.9 - 0.3);
      }
    });
    expect(worst).toBeGreaterThan(0.3);
  });
});
