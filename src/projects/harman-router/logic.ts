// HARMAN Smart Router · ICT + Router cell: the pure model (no three.js), shared by the 3D page and the scenario table.
//
// One robot in the middle of a U serves three pairs, each with one ICT and one Router (SCHUNK depaneler). The supply
// is at the open side of the U: one post per pair with the magazine loader (it lifts the next board to the top), the
// output box (boards standing in slots) and a red NOK box. Flow of each board (HARMAN's initial vision document):
// magazine → ICT (retest by re-seating the board, as many times as allowed) → OK: Router → output box; NOK: NOK box.
// Boards without an ICT step (LA DCM; Main and Connector of the Toyota TAS 700) go from the magazine straight to the Router.
//
// Times: machine times of HARMAN's line balance sheets (BL-007, BL-009, BL-011, BL-013), per board. A panel with N
// boards (editable, per product) takes N times as long in the ICT and the Router and gives N boards; the robot carries
// up to `perTrip` cut boards to the box per trip. The manual times of the sheets are what the robot replaces.
// PROVISIONAL: failure rates, retest rule, board sizes, the machines' sizes and the robot's move times.
import { createRng, type Rng } from '../../sim/des';

// ---------- products (HARMAN line balance sheets) ----------
export type ProductId = 'wcm' | 'r1' | 'toyota' | 'ladcm';
export interface BoardType {
  name: string;
  /** ICT machine time (s), or null when the board has no ICT step. */
  ict: number | null;
  /** Router machine time (s). */
  router: number;
}
export interface Product {
  id: ProductId; name: string; sheet: string;
  /** Line capacity in the sheet (units per hour): the demand used here. */
  target: number;
  /** Boards of one unit, in the order the Router cuts them. */
  boards: BoardType[];
  /** Panel size (m) and a colour tag (product mix on the screens and in the boxes). */
  size: [number, number]; color: number;
}
export const PRODUCTS: Record<ProductId, Product> = {
  wcm: { id: 'wcm', name: 'WCM BOT', sheet: 'BL-009', target: 209.0, size: [0.16, 0.1], color: 0x2563eb,
    boards: [{ name: 'WCM BOT', ict: 23.08, router: 26.42 }] },
  r1: { id: 'r1', name: 'R1', sheet: 'BL-013', target: 125.3, size: [0.18, 0.12], color: 0x16a34a,
    boards: [{ name: 'R1 Front (9090)', ict: 9.28, router: 6.15 }, { name: 'R1 Main (4010)', ict: 6.89, router: 13.86 }, { name: 'R1 Back (4040)', ict: 4.97, router: 11.3 }] },
  toyota: { id: 'toyota', name: 'Toyota TAS 700', sheet: 'BL-007', target: 67.5, size: [0.17, 0.11], color: 0xdc2626,
    boards: [{ name: 'Main', ict: null, router: 19.0 }, { name: 'Frontal T286', ict: 50.9, router: 24.94 }, { name: 'Conectora', ict: null, router: 17.88 }, { name: 'Frontal T285', ict: 50.9, router: 18.0 }] },
  ladcm: { id: 'ladcm', name: 'LA DCM', sheet: 'BL-011', target: 86.4, size: [0.2, 0.13], color: 0xd97706,
    boards: [{ name: 'LA DCM', ict: null, router: 71.5 }] },
};
export const PRODUCT_IDS = Object.keys(PRODUCTS) as ProductId[];
export type Recipe = ProductId | 'off';

// ---------- parameters ----------
export interface RouterParams {
  /** Recipe of pairs 01, 02 and 03 ('off': pair stopped). */
  pairs: Recipe[];
  /** Share of panels that fail the first ICT test (0–1). */
  firstFail: number;
  /** Share of the first failures that are real defects (0–1); the rest fail by contact and pass when re-seated. */
  realShare: number;
  /** Retests allowed after a failure (the robot re-seats the board in the same ICT). */
  retests: number;
  /** Boards per panel (= boards cut per Router cycle), per product. */
  cut: Record<ProductId, number>;
  /** Cut boards the gripper takes to the box per trip. */
  perTrip: number;
}
export const DEFAULT_PARAMS: RouterParams = {
  pairs: ['wcm', 'toyota', 'r1'], firstFail: 0.05, realShare: 0.3, retests: 1,
  cut: { wcm: 1, r1: 1, toyota: 1, ladcm: 1 }, perTrip: 1,
};
/** Slots of an output box; when it is full the operator swaps it (outside the cage). */
export const BOX_SLOTS = 24;

// ---------- layout (shared with the 3D cell) ----------
/**
 * Plan angles (degrees, from the east toward the north, as the robot's base turn) and distances from the robot axis.
 * Pairs: 01 on the west side, 02 at the back (north), 03 on the east side; the supply posts close the open side (south).
 * ICT: cabinet 0.75 × 0.70 m with the fixture on top; Router: SCHUNK depaneler 1.33 × 1.30 × 1.87 m with the loading
 * tray in front (estimated from HARMAN's drawing and photos).
 */
export const LAYOUT = {
  ict: { deg: [230, 75, -20], a: 1.24, w: 0.75, d: 0.7, top: 0.92, jigIn: 0.22, jigY: 0.958 },
  router: { deg: [182.5, 122.5, 27.5], a: 1.18, w: 1.33, d: 1.3, h: 1.87, trayU: [0.3, -0.3, -0.3], trayOut: 0.42, trayW: 0.5, trayY: 0.95, boardY: 0.968 },
  supply: { deg: [260, 285, 310], a: 1.0, w: 0.42, d: 0.78,
    box: { u0: -0.21, u1: 0.08, v0: 0.04, v1: 0.36, floor: 0.735, top: 0.8 },
    nok: { u0: 0.1, u1: 0.2, v0: 0.06, v1: 0.3, top: 1.06 }, // a tall bin: the gripper bar stays above the loader when it drops
    mag: { v0: 0.42, v1: 0.76, top: 1.1, pickV: 0.5, boardY: 1.103 } },
} as const;
/** The robot's base turn never crosses this angle (rad): the gap between Router 02 and Router 01 (north-west). */
export const BASE_CUT = (152.5 * Math.PI) / 180;
export type At = 'mag' | 'ict' | 'router' | 'box' | 'nok';
export interface Station { pair: number; at: At }
/** World point (robot axis at the origin; x east, z south, y up) at angle φ (deg), distance r, height y. */
export const polar = (deg: number, r: number, y: number) => { const a = (deg * Math.PI) / 180; return { x: r * Math.cos(a), y, z: -r * Math.sin(a) }; };
/** Plan angle of a station's post (deg) and the point where a board is put or taken (box: the box centre). */
export function stationPoint(s: Station) {
  const L = LAYOUT, p = s.pair;
  if (s.at === 'ict') return { deg: L.ict.deg[p], u: 0, ...polar(L.ict.deg[p], L.ict.a + L.ict.jigIn, L.ict.jigY) };
  if (s.at === 'router') return { deg: L.router.deg[p], u: L.router.trayU[p], ...along(L.router.deg[p], L.router.a - L.router.trayOut / 2, L.router.trayU[p], L.router.boardY) };
  const S = L.supply, deg = S.deg[p];
  if (s.at === 'mag') return { deg, u: 0, ...polar(deg, S.a + S.mag.pickV, S.mag.boardY) };
  if (s.at === 'box') return { deg, u: (S.box.u0 + S.box.u1) / 2, ...along(deg, S.a + (S.box.v0 + S.box.v1) / 2, (S.box.u0 + S.box.u1) / 2, S.box.top) };
  return { deg, u: (S.nok.u0 + S.nok.u1) / 2, ...along(deg, S.a + (S.nok.v0 + S.nok.v1) / 2, (S.nok.u0 + S.nok.u1) / 2, S.nok.top) };
}
/** Point at distance r along the post direction φ, shifted u sideways (toward larger φ), at height y. */
export function along(deg: number, r: number, u: number, y: number) {
  const a = (deg * Math.PI) / 180, ex = Math.cos(a), ez = -Math.sin(a), tx = -Math.sin(a), tz = -Math.cos(a);
  return { x: ex * r + tx * u, y, z: ez * r + tz * u };
}

// ---------- the cell's state ----------
export type Loc = 'mag' | 'ict' | 'router' | 'A' | 'B' | 'box' | 'nok';
export type Head = 'A' | 'B';
export interface Unit {
  id: number; sn: string; pair: number; type: number; product: ProductId;
  /** Boards in the panel; where each one is (the same place until the cut) and its slot in the output box. */
  n: number; loc: Loc[]; slot: number[]; box: number[];
  defect: boolean; tests: number; pass: boolean | null; cut: boolean;
}
export interface Machine {
  unit: Unit | null; state: 'empty' | 'run' | 'done'; t: number; dur: number;
  /** Since when it waits for the robot (empty, or done), and the time it ran / waited (statistics). */
  since: number; runT: number; waitT: number;
}
export interface PairState {
  i: number; product: Product | null; ict: Machine; router: Machine;
  /** Next board type the Router expects (index in the product's sequence), and ICT boards fed so far. */
  rptr: number; iptr: number;
  boards: number; nok: number; firstTests: number; firstFails: number; retests: number; recovered: number;
  /** Boards in the current output box, boxes filled. */
  boxFill: number; boxes: number;
}
export interface Op {
  st: Station;
  /** pick / place with the tool down; boxPut with the tool level (boards stand in the slots); drop into the NOK box;
   *  wait: stay over the station (head ready) until `until` holds. */
  kind: 'pick' | 'place' | 'boxPut' | 'drop' | 'wait';
  head: Head;
  /** Applied when the gripper closes or opens. */
  eff: () => void;
  until?: () => boolean;
}
/** A robot job: its steps come one at a time, each decided after the previous one is done. */
export type Job = Generator<Op, void, void>;
/** The robot sets off this many seconds before a machine finishes (it carries the next board and waits there). */
export const LEAD = 8;
export interface TraceRow { sn: string; pair: number; board: string; ict: string; dest: 'OK' | 'NOK'; t: number }

const machine = (): Machine => ({ unit: null, state: 'empty', t: 0, dur: 0, since: 0, runT: 0, waitT: 0 });
/** Chance that a good board fails one ICT test by contact, so that the first-test failure rate is `firstFail`. */
export function contactRate(p: Pick<RouterParams, 'firstFail' | 'realShare'>) {
  const real = p.firstFail * p.realShare;
  return real >= 1 ? 0 : (p.firstFail - real) / (1 - real);
}

/**
 * The cell's logic: machines, boards and the robot's job choice. The 3D page and the scenario table drive the same
 * object; only how long each robot move takes differs (animated there, estimated here).
 */
export function createCore(params: RouterParams, seed = 11) {
  const rng: Rng = createRng(seed);
  let t = 0, nextId = 0;
  const pairs: PairState[] = params.pairs.map((r, i) => ({
    i, product: r === 'off' ? null : PRODUCTS[r], ict: machine(), router: machine(), rptr: 0, iptr: 0,
    boards: 0, nok: 0, firstTests: 0, firstFails: 0, retests: 0, recovered: 0, boxFill: 0, boxes: 0,
  }));
  /** Boards in the cell (from the magazine pick until the box is swapped or the NOK box takes them). */
  const units: Unit[] = [];
  const held: Record<Head, { u: Unit; idx: number[] } | null> = { A: null, B: null };
  const trace: TraceRow[] = [];
  const contact = contactRate(params);
  const ictTypes = (p: PairState) => p.product!.boards.map((b, i) => (b.ict != null ? i : -1)).filter(i => i >= 0);
  const nOf = (p: PairState) => Math.max(1, Math.round(params.cut[p.product!.id]));

  // ---------- effects (when the gripper closes or opens) ----------
  function newUnit(p: PairState, type: number): Unit {
    const n = nOf(p), id = nextId++;
    const u: Unit = {
      id, sn: `HB26-${String(41000 + id).padStart(6, '0')}`, pair: p.i, type, product: p.product!.id, n,
      loc: Array(n).fill('mag'), slot: Array(n).fill(-1), box: Array(n).fill(-1),
      defect: rng() < params.firstFail * params.realShare, tests: 0, pass: null, cut: false,
    };
    units.push(u);
    return u;
  }
  const grab = (h: Head, u: Unit, idx: number[]) => { idx.forEach(i => { u.loc[i] = h; }); held[h] = { u, idx }; };
  const release = (h: Head) => { const c = held[h]!; held[h] = null; return c; };
  const startMachine = (m: Machine, u: Unit, dur: number, at: 'ict' | 'router') => {
    m.unit = u; m.state = 'run'; m.t = 0; m.dur = dur; u.loc.fill(at);
  };
  const free = (m: Machine) => { m.unit = null; m.state = 'empty'; m.since = t; };
  function finish(u: Unit, dest: 'OK' | 'NOK') {
    const p = pairs[u.pair], b = p.product!.boards[u.type];
    trace.unshift({ sn: u.sn, pair: u.pair, board: b.name, ict: b.ict == null ? '—' : `${u.pass ? 'PASS' : 'FAIL'}${u.tests > 1 ? ` (${u.tests}ª)` : ''}`, dest, t });
    if (trace.length > 12) trace.length = 12;
  }

  const op = (pair: number, at: At, kind: Op['kind'], head: Head, eff: () => void): Op => ({ st: { pair, at }, kind, head, eff });
  /** Take the next board for the ICT (types in order) or a given Router-only type from the magazine. */
  const pickMag = (p: PairState, h: Head, type: number | 'ict') => op(p.i, 'mag', 'pick', h, () => {
    const types = ictTypes(p), ty = type === 'ict' ? types[p.iptr++ % types.length] : type;
    const u = newUnit(p, ty);
    grab(h, u, u.loc.map((_, i) => i));
  });
  const ictTake = (p: PairState, h: Head) => op(p.i, 'ict', 'pick', h, () => { const u = p.ict.unit!; free(p.ict); grab(h, u, u.loc.map((_, i) => i)); });
  const ictPut = (p: PairState, h: Head) => op(p.i, 'ict', 'place', h, () => {
    const { u } = release(h), b = p.product!.boards[u.type];
    startMachine(p.ict, u, b.ict! * u.n, 'ict');
  });
  const routerPut = (p: PairState, h: Head) => op(p.i, 'router', 'place', h, () => {
    const { u } = release(h), b = p.product!.boards[u.type];
    startMachine(p.router, u, b.router * u.n, 'router');
    p.rptr++;
  });
  /** Take up to perTrip cut boards from the Router tray (the last ones free the tray). */
  const routerTake = (p: PairState, h: Head, k: number) => op(p.i, 'router', 'pick', h, () => {
    const u = p.router.unit!, left = u.loc.map((l, i) => (l === 'router' ? i : -1)).filter(i => i >= 0);
    const idx = left.slice(0, k);
    grab(h, u, idx);
    if (left.length === idx.length) free(p.router);
  });
  const boxPut = (p: PairState, h: Head) => op(p.i, 'box', 'boxPut', h, () => {
    const { u, idx } = release(h);
    for (const i of idx) {
      if (p.boxFill >= BOX_SLOTS) { p.boxes++; p.boxFill = 0; } // full: the operator swaps it (prune() lets the old one go)
      u.loc[i] = 'box'; u.slot[i] = p.boxFill++; u.box[i] = p.boxes;
      p.boards++;
    }
    if (u.loc.every(l => l === 'box')) finish(u, 'OK');
    prune();
  });
  const nokDrop = (p: PairState, h: Head) => op(p.i, 'nok', 'drop', h, () => {
    const { u, idx } = release(h);
    idx.forEach(i => { u.loc[i] = 'nok'; });
    p.nok += u.n;
    finish(u, 'NOK');
    prune();
  });
  /** Boards that left the cell: in the NOK box, or in a box the operator already swapped. */
  function prune() {
    for (let k = units.length - 1; k >= 0; k--) {
      const u = units[k], p = pairs[u.pair];
      if (u.loc.every((l, i) => l === 'nok' || (l === 'box' && u.box[i] < p.boxes))) units.splice(k, 1);
    }
  }
  const reseatPut = (p: PairState, h: Head) => op(p.i, 'ict', 'place', h, () => {
    const { u } = release(h);
    startMachine(p.ict, u, p.product!.boards[u.type].ict! * u.n, 'ict');
    p.retests++;
  });
  const waitAt = (p: PairState, at: At, head: Head, until: () => boolean): Op => ({ st: { pair: p.i, at }, kind: 'wait', head, until, eff: () => {} });

  // ---------- jobs: decided step by step (each step sees what the previous ones did) ----------
  const perTrip = () => Math.max(1, Math.round(params.perTrip));
  /** Holding the board for the Router (head h): wait for the Router, empty it (box trips while more boards are left
   *  than the gripper takes), load it, and take the last cut boards to the box. */
  function* toRouter(p: PairState, h: Head): Job {
    yield waitAt(p, 'router', 'A', () => p.router.state !== 'run');
    let carry = false;
    while (p.router.state === 'done') {
      yield routerTake(p, 'A', perTrip());
      carry = true;
      if (p.router.state === 'done') { yield boxPut(p, 'A'); carry = false; }
    }
    yield routerPut(p, h);
    if (carry) yield boxPut(p, 'A');
  }
  /** Next ICT board from the magazine, swap it with the tested one (retest or NOK on a failure), then the Router. */
  function* chain(p: PairState): Job {
    yield pickMag(p, 'A', 'ict');
    for (;;) {
      yield waitAt(p, 'ict', 'B', () => p.ict.state === 'done');
      const u = p.ict.unit!;
      if (u.pass) break;
      yield ictTake(p, 'B');
      if (u.tests <= params.retests) { yield reseatPut(p, 'B'); continue; }
      yield ictPut(p, 'A');
      yield nokDrop(p, 'B');
      return;
    }
    yield ictTake(p, 'B');
    yield ictPut(p, 'A');
    yield* toRouter(p, 'B');
  }
  function* direct(p: PairState, type: number): Job { yield pickMag(p, 'B', type); yield* toRouter(p, 'B'); }
  function* unload(p: PairState): Job {
    while (p.router.state === 'done') { yield routerTake(p, 'A', perTrip()); yield boxPut(p, 'A'); }
  }
  function* load(p: PairState): Job { yield pickMag(p, 'A', 'ict'); yield ictPut(p, 'A'); }
  function* fail(p: PairState): Job {
    const u = p.ict.unit!;
    if (u.tests <= params.retests) { yield ictTake(p, 'A'); yield reseatPut(p, 'A'); return; }
    yield pickMag(p, 'A', 'ict'); yield ictTake(p, 'B'); yield ictPut(p, 'A'); yield nokDrop(p, 'B');
  }

  /** Seconds left of a machine's cycle (0 when it waits). */
  const left = (m: Machine) => (m.state === 'run' ? m.dur - m.t : 0);
  /**
   * The robot is free (holds nothing): the job of the pair whose machine has waited longest. With nothing waiting, it
   * sets off for the machine that finishes first (within LEAD s) with the next board, and waits there.
   */
  function nextJob(): Job | null {
    let best: { score: number; job: () => Job } | null = null;
    const offer = (score: number, job: () => Job) => { if (!best || score > best.score) best = { score, job }; };
    for (const p of pairs) {
      if (!p.product) continue;
      const ict = p.ict, rt = p.router, seqB = p.product.boards, hasIct = ictTypes(p).length > 0;
      const need = seqB[p.rptr % seqB.length], rWait = rt.state === 'run' ? -left(rt) : t - rt.since;
      if (ict.state === 'done' && ict.unit && !ict.unit.pass) offer(t - ict.since + 5, () => fail(p));
      if (need.ict == null) {
        if (rWait > -LEAD) offer(rWait + 1, () => direct(p, p.rptr % seqB.length));
      } else if (ict.unit && (ict.state === 'run' || ict.unit.pass)) {
        const iWait = ict.state === 'run' ? -left(ict) : t - ict.since;
        if (iWait > -LEAD && rWait > -LEAD) offer(Math.min(iWait, rWait) + 2, () => chain(p));
        else if (rt.state === 'done') offer(rWait * 0.5, () => unload(p));
      } else if (rt.state === 'done') offer(rWait * 0.5, () => unload(p));
      if (ict.state === 'empty' && hasIct) offer(t - ict.since, () => load(p));
    }
    return best ? (best as { job: () => Job }).job() : null;
  }

  // ---------- machines ----------
  function step(dt: number) {
    t += dt;
    for (const p of pairs) {
      if (!p.product) continue;
      for (const [m, kind] of [[p.ict, 'ict'], [p.router, 'router']] as const) {
        if (m.state === 'run') {
          m.t += dt; m.runT += dt;
          if (m.t >= m.dur) {
            const u = m.unit!;
            m.state = 'done'; m.since = t;
            if (kind === 'ict') {
              const pass = !u.defect && rng() >= contact;
              u.tests++;
              if (u.tests === 1) { p.firstTests++; if (!pass) p.firstFails++; } else if (pass) p.recovered++;
              u.pass = pass;
            } else u.cut = true;
          }
        } else if (kind === 'router' || ictTypes(p).length) m.waitT += dt;
      }
    }
  }

  return {
    params, pairs, units, held, trace, nextJob, step,
    get t() { return t; },
    /** Units of each pair's product per hour (boards out / boards per unit), from `from` (s) on. */
    unitsPerHour(p: PairState, boards: number, seconds: number) { return p.product && seconds > 0 ? (boards / p.product.boards.length / seconds) * 3600 : 0; },
  };
}
export type Core = ReturnType<typeof createCore>;

// ---------- robot move times (the scenario table; the 3D page animates the same moves) ----------
/**
 * How the robot moves, per model: `move` scales every move (from the joint speeds of the data sheets, as on the other
 * HARMAN pages: KUKA KR 10 R1440-2 0.42, UR20 0.8); `tuck` is the tool radius while the base turns, `safe` the flange
 * height then (m above the floor), `shoulder` the planner's shoulder height.
 */
export interface Motion { move: number; tuck: number; safe: number; shoulder: number }
/**
 * Robots drawn in the 3D page. `ped`: pedestal height; the planner's shoulder is 0.74 m above it. KUKA KR 6 R1840-2:
 * the joint speeds of its family (KR CYBERTECH nano) with the longer arms → a little slower than the KR 10 (0.45).
 * PROVISIONAL: real cycle times depend on the programmed speeds and accelerations.
 */
export const ROBOT_IDS = ['kr6', 'ur20'] as const;
export type RobotId = (typeof ROBOT_IDS)[number];
export const PEDESTAL: Record<RobotId, number> = { kr6: 0.45, ur20: 0.85 };
export const MOTION: Record<RobotId, Motion> = {
  kr6: { move: 0.45, tuck: 0.62, safe: 1.45, shoulder: PEDESTAL.kr6 + 0.74 },
  ur20: { move: 0.8, tuck: 0.62, safe: 1.45, shoulder: PEDESTAL.ur20 + 0.74 },
};
/** Gripper: flange → grip point; how high the tool comes down from; the two heads 0.2 m apart. */
export const GRIP_D = 0.2, ABOVE = 0.12, HEAD_DZ = 0.1;
/** Pose [φ, r, height above the shoulder] of the flange over a station, ready to come down. */
export function abovePose(s: Station, m: Motion) {
  const p = stationPoint(s), tilt = s.at === 'box';
  const r = Math.hypot(p.x, p.z) - (tilt ? GRIP_D : 0), y = p.y + (tilt ? HEAD_DZ + 0.12 : GRIP_D + ABOVE);
  return [Math.atan2(-p.z, p.x), r, y - m.shoulder];
}
/** Base angle kept inside one turn that never crosses BASE_CUT. */
export const unwrap = (a: number) => { let x = a; while (x > BASE_CUT) x -= 2 * Math.PI; while (x <= BASE_CUT - 2 * Math.PI) x += 2 * Math.PI; return x; };
/** Pull in, turn, reach out (the 3D page's travel); nothing when the robot stays at the same station. */
export function travelTime(a: number[] | null, b: number[], m: Motion) {
  if (a && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9) return 0;
  const safe = m.safe - m.shoulder, out = (p: number[]) => Math.hypot(p[1] - m.tuck, p[2] - safe);
  const from = a ?? [b[0], m.tuck, safe];
  return m.move * (0.25 + out(from) * 1.5) + m.move * (0.3 + Math.abs(unwrap(b[0]) - unwrap(from[0])) * 0.4) + m.move * (0.3 + out(b) * 1.5);
}
/** Come down, close or open the fingers, go up (the 3D page's steps). */
export function actionTime(kind: Op['kind'], m: Motion) {
  const shift = m.move * 0.3; // the other head over the same point
  if (kind === 'boxPut') return m.move * (0.45 + 0.4) + 0.25 + shift;
  if (kind === 'drop') return m.move * 0.6 + 0.25;
  return m.move * (0.45 + 0.4) + 0.25 + shift;
}

export interface ScenarioResult {
  pairs: { product: ProductId | null; uph: number; ict: number; router: number }[];
  robot: number;
  /** Units per hour per product (pairs with the same product added). */
  byProduct: Partial<Record<ProductId, number>>;
}
/**
 * Runs the cell for `warm` + `seconds` simulated seconds with the estimated move times (steps of `dt`), and measures
 * after the warm-up: units per hour of each pair, the share of time each machine and the robot are busy.
 */
export function runScenario(params: RouterParams, m: Motion, seconds = 3600, warm = 600, dt = 0.05): ScenarioResult {
  const core = createCore(params);
  let job: Job | null = null, left = 0, cur: Op | null = null, pose: number[] | null = null, busy = 0, waiting = false;
  const marks = { boards: [0, 0, 0], ict: [0, 0, 0], router: [0, 0, 0], busy: 0 };
  const total = warm + seconds;
  for (let k = 0, n = Math.round(total / dt); k < n; k++) {
    if (Math.abs(core.t - warm) < dt / 2) {
      core.pairs.forEach((p, i) => { marks.boards[i] = p.boards; marks.ict[i] = p.ict.runT; marks.router[i] = p.router.runT; });
      marks.busy = busy;
    }
    core.step(dt);
    let d = dt;
    while (d > 0) {
      if (!cur) {
        if (!job) { job = core.nextJob(); if (!job) break; }
        const nx = job.next();
        if (nx.done) { job = null; continue; }
        cur = nx.value;
        const b = abovePose(cur.st, m);
        left = travelTime(pose, b, m) + (cur.kind === 'wait' ? 0 : actionTime(cur.kind, m));
        pose = b; waiting = false;
      }
      if (left <= 1e-9 && cur.until && !cur.until()) { waiting = true; break; }
      const s = Math.min(d, left);
      left -= s; d -= s; if (!waiting) busy += s;
      if (left <= 1e-9 && (!cur.until || cur.until())) { cur.eff(); cur = null; }
    }
  }
  const byProduct: Partial<Record<ProductId, number>> = {};
  const res = core.pairs.map((p, i) => {
    const uph = core.unitsPerHour(p, p.boards - marks.boards[i], seconds);
    if (p.product) byProduct[p.product.id] = (byProduct[p.product.id] ?? 0) + uph;
    return { product: p.product?.id ?? null, uph, ict: (p.ict.runT - marks.ict[i]) / seconds, router: (p.router.runT - marks.router[i]) / seconds };
  });
  return { pairs: res, robot: (busy - marks.busy) / seconds, byProduct };
}

/** Capacity of a pair if the robot were always there in time: the slower of its ICT and its Router per unit. */
export function pairLimit(pr: Product) {
  const ict = pr.boards.reduce((a, b) => a + (b.ict ?? 0), 0), rt = pr.boards.reduce((a, b) => a + b.router, 0);
  return 3600 / Math.max(ict, rt);
}

/** Scenarios of the table: one product alone, the same product in 2 and 3 pairs, two and three different products. */
export function scenarioList(): { label: string; pairs: Recipe[] }[] {
  const out: { label: string; pairs: Recipe[] }[] = [];
  const name = (id: ProductId) => PRODUCTS[id].name;
  for (const id of PRODUCT_IDS) out.push({ label: `${name(id)} · 1 par`, pairs: [id, 'off', 'off'] });
  for (const id of PRODUCT_IDS) out.push({ label: `${name(id)} · 2 pares`, pairs: [id, id, 'off'] });
  for (const id of PRODUCT_IDS) out.push({ label: `${name(id)} · 3 pares`, pairs: [id, id, id] });
  for (let i = 0; i < PRODUCT_IDS.length; i++) for (let j = i + 1; j < PRODUCT_IDS.length; j++) out.push({ label: `${name(PRODUCT_IDS[i])} + ${name(PRODUCT_IDS[j])}`, pairs: [PRODUCT_IDS[i], PRODUCT_IDS[j], 'off'] });
  for (let i = 0; i < PRODUCT_IDS.length; i++) {
    const three = PRODUCT_IDS.filter((_, k) => k !== i);
    out.push({ label: three.map(name).join(' + '), pairs: three });
  }
  return out;
}

// ---------- robots and reach ----------
/** Candidates (data sheets: reach to the wrist centre for KUKA, to the flange for UR). `sim`: drawn in the 3D page. */
export const CANDIDATES = [
  { id: 'kr10', name: 'KUKA KR 10 R1440-2', reach: 1.44, payload: 10, kind: 'industrial', sim: false },
  { id: 'kr8', name: 'KUKA KR 8 R1640-2', reach: 1.64, payload: 8, kind: 'industrial', sim: false },
  { id: 'kr6', name: 'KUKA KR 6 R1840-2', reach: 1.84, payload: 6, kind: 'industrial', sim: true },
  { id: 'kr20', name: 'KUKA KR 20 R1810-2', reach: 1.813, payload: 20, kind: 'industrial', sim: false },
  { id: 'kr16', name: 'KUKA KR 16 R2010-2', reach: 2.013, payload: 16, kind: 'industrial', sim: false },
  { id: 'ur10e', name: 'UR10e', reach: 1.3, payload: 12.5, kind: 'cobot', sim: false },
  { id: 'ur20', name: 'UR20', reach: 1.75, payload: 20, kind: 'cobot', sim: true },
] as const;
/** Farthest point the robot works at (horizontal distance from its axis) and where. */
export function farthestPoint() {
  let best = { r: 0, where: '' };
  const names: Record<At, string> = { mag: 'pega no magazine', ict: 'dispositivo do ICT', router: 'bandeja da Router', box: 'caixa de saída', nok: 'caixa NOK' };
  for (let pair = 0; pair < 3; pair++) for (const at of ['mag', 'ict', 'router', 'box', 'nok'] as At[]) {
    const p = stationPoint({ pair, at });
    let r = Math.hypot(p.x, p.z);
    if (at === 'box') r += (LAYOUT.supply.box.v1 - LAYOUT.supply.box.v0) / 2; // the far slots
    if (r > best.r) best = { r, where: names[at] };
  }
  return best;
}
/** Reach verdict: margin over the farthest point (the reach is horizontal at the shoulder height; less above and below). */
export function reachVerdict(reach: number, need: number) {
  const margin = reach - need;
  return { margin, ok: margin >= 0.15 ? 'atende' : margin >= 0 ? 'no limite' : 'não alcança' } as const;
}
