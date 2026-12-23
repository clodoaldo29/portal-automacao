// HARMAN Smart Router · ICT + Router cell: the pure model (no three.js), shared by the 3D page and the scenario table.
//
// One robot in the middle serves three pairs laid out as a pinwheel around it (HARMAN's sketch of 23/12/2026): each
// side holds one pair in the order of its flow — magazine loader and conveyor, ICT, Router (SCHUNK SAR-1300, two
// trays), OK box, NOK box — and the operator works behind the machines, out of the robot's reach. Flow of each board:
// end of the conveyor → ICT (retest by re-seating the board, as many times as allowed) → OK: Router → OK box; NOK: NOK
// box. Boards without an ICT step (LA DCM; Main and Connector of the Toyota TAS
// 700) go from the conveyor straight to the Router. The Router cuts on one tray while the robot unloads and loads the
// other.
//
// Times: machine times of HARMAN's line balance sheets (BL-007, BL-009, BL-011, BL-013), per board. A panel with N
// boards (editable, per product) takes N times as long in the ICT and the Router and gives N boards; the robot carries
// up to `perTrip` cut boards to the box per trip. The manual times of the sheets are what the robot replaces.
// PROVISIONAL: failure rates, retest rule, board sizes and the robot's move times. Sizes: the worst case of what is
// published (see LAYOUT).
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
  ladcm: { id: 'ladcm', name: 'LA DCM', sheet: 'BL-011', target: 86.4, size: [0.18, 0.13], color: 0xd97706,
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
/**
 * OK and NOK boxes (KLT 600 × 400 with the PCBA insert, as in HARMAN's photo): the box stands lengthwise (600 mm going
 * out from the side's line), the insert has two channels along it, the boards stand across them (long side along the
 * side) in the slots (the same insert in both, 20 slots per channel; the robot reaches all of them). Both fill each channel from the outer slot inward, the board in the outer head: head A in the OK box;
 * in the NOK box the board is in head B, and the gripper turns 180° there so that head B is the outer one.
 */
export const BOX_COLS = 2, BOX_PER_COL = 20, BOX_SLOTS = BOX_COLS * BOX_PER_COL;
export const NOK_PER_COL = 20, NOK_SLOTS = BOX_COLS * NOK_PER_COL;

// ---------- layout (shared with the 3D cell) ----------
/**
 * Pinwheel (HARMAN's sketch): one pair on each of three sides of a square around the robot, each side starting where
 * the previous one ends. Pair 01 on the west side (its flow runs north), pair 02 on the north side (runs east), pair 03
 * on the east side (runs south); the south side is open, closed by the cage door. Along each side, in the order of the
 * flow: conveyor (fed by the magazine loader behind it), ICT, Router, OK box, NOK box. The operator works behind the
 * machines: feeds the loader, uses the Router's console (behind the machine) and swaps the boxes. Robot axis at the
 * origin (x east, z south).
 *
 * WORST CASE of the published sizes (what HARMAN has not confirmed yet):
 * - Magazine loader for boards up to 460 mm (ETA MLD-L / Manncorp BL-460 class): 1250 (along the flow) × 845 × 1250 mm,
 *   magazine 460 × 400 × 563 mm; SMEMA output at 950 mm onto the conveyor (1200 × 300 mm, estimated: only
 *   its working part, the two rails; the loader, wider than it, starts behind the ICT).
 * - ICT Teradyne TestStation LH: 889 × 1105 mm footprint (data sheet, 43.5 × 35 in); fixture top 1.00 m (not published:
 *   the highest estimate from the photos).
 * - Router SCHUNK SAR-1300 (both generations): body 1325 wide × 1386 deep (the newer one, the deeper) + the double
 *   shuttle 730 mm in front (the older one, the longer); 1930 high + 350 stack light; trays at 930 mm (the newer one).
 *   Two trays side by side: one cuts while the other is unloaded and loaded. The console (565 mm, the older one's) stands
 *   behind the machine, on the operator's side.
 * - OK and NOK boxes, side by side: KLT 600 × 400 × 220 mm lengthwise on stands (rim at 950 mm), the PCBA insert with
 *   two channels; the operator takes them out from behind, through a light curtain (KUKA SafeOperation keeps the robot
 *   out of the boxes' zone while it is interrupted).
 * Each station is described along its side: `w` along it, `d` from the side's line outward, `s`/`dd` of the point the
 * robot works at.
 */
const KLT_BOX = { w: 0.45, d: 0.65, rim: 0.95, klt: [0.4, 0.6, 0.22] as const, colS: [0.13, 0.32] as const, pitch: 0.025, floorDepth: 0.05 };
export const LAYOUT = {
  gap: 0.05,
  feed: { w: 0.3, d: 1.2, s: 0.15, dd: 0.25, y: 0.95, rail: 0.1, loader: { w: 0.845, d: 1.25, h: 1.25 }, magazine: [0.46, 0.4, 0.563] as const },
  ict: { w: 0.889, d: 1.105, top: 0.95, s: 0.4445, dd: 0.3, jigY: 1.0 },
  router: { body: 1.325, w: 1.325, console: [0.8, 0.565] as const, shuttle: 0.73, depth: 1.386, h: 1.93, lampH: 0.35, trayS: [0.3625, 0.9625], dd: 0.35, trayW: 0.45, trayL: 0.5, trayY: 0.93, run: 0.85 },
  /** Slots from the outer one (dd0) inward. */
  box: { ...KLT_BOX, dd0: 0.575 },
  nok: { ...KLT_BOX, dd0: 0.575 },
} as const;
export type At = 'feed' | 'ict' | 'router' | 'box' | 'nok';
export const STATION_ORDER: At[] = ['feed', 'ict', 'router', 'box', 'nok'];
/** Where each station starts along its side (m from the side's first end). */
export const STATION_START: Record<At, number> = (() => {
  const out = {} as Record<At, number>;
  let s = 0;
  for (const at of STATION_ORDER) { out[at] = s; s += LAYOUT[at].w + LAYOUT.gap; }
  return out;
})();
export const FACE_LEN = STATION_START.nok + LAYOUT.nok.w;
/** Distance from the robot axis to each side's line (the square's half side; a gap at each corner). */
export const HALF = (FACE_LEN + LAYOUT.gap) / 2;
/** Sides of the pinwheel: the first end of the side's line (o), the flow direction along it (t) and the outward normal (n). */
export interface Face { name: string; o: [number, number]; t: [number, number]; n: [number, number] }
export const FACES: Face[] = [
  { name: 'oeste', o: [-HALF, HALF], t: [0, -1], n: [-1, 0] },
  { name: 'norte', o: [-HALF, -HALF], t: [1, 0], n: [0, -1] },
  { name: 'leste', o: [HALF, -HALF], t: [0, 1], n: [1, 0] },
];
/** World point of face `f` at `s` along it and `dd` behind its line, at height y. */
export function facePoint(f: number, s: number, dd: number, y: number) {
  const F = FACES[f];
  return { x: F.o[0] + F.t[0] * s + F.n[0] * dd, y, z: F.o[1] + F.t[1] * s + F.n[1] * dd };
}
/** The robot's base turn never crosses this angle (rad): south, the open side. */
export const BASE_CUT = (270 * Math.PI) / 180;
/** Station of a pair; `k`: the Router tray (0, 1) or the box slot. */
export interface Station { pair: number; at: At; k?: number }
/** The OK and NOK boxes: the board stands upright in a slot. */
export const isBox = (at: At) => at === 'box' || at === 'nok';
/** Slot n of the OK box (`box`) or of the NOK box: its channel (along the side) and its depth. Each channel fills
 *  from the outer slot inward (the other head, on the inner side, passes over slots not filled yet). */
export function slotPlace(n: number, at: 'box' | 'nok' = 'box') {
  const B = LAYOUT[at], per = at === 'box' ? BOX_PER_COL : NOK_PER_COL, col = Math.floor(n / per) % BOX_COLS, k = n % per;
  return { s: STATION_START[at] + B.colS[col], dd: B.dd0 - k * B.pitch };
}
/**
 * Point where a board is put or taken, and the gripper's yaw there (Ry(ψ): its x along the board's long side, heads A
 * and B along its z). Everywhere the board's long side runs along the face and head A is the outer one (in the box the
 * board stands upright, turned by the head's swivel).
 */
export function stationPoint(s: Station) {
  const L = LAYOUT, F = FACES[s.pair], at = s.at, s0 = STATION_START[at];
  const flat = Math.atan2(F.n[0], F.n[1]);
  if (at === 'box' || at === 'nok') {
    const sp = slotPlace(s.k ?? 0, at);
    return { ...facePoint(s.pair, sp.s, sp.dd, L[at].rim - L[at].floorDepth), psi: flat };
  }
  if (at === 'router') return { ...facePoint(s.pair, s0 + L.router.trayS[s.k ?? 0], L.router.dd, L.router.trayY + 0.018), psi: flat };
  if (at === 'ict') return { ...facePoint(s.pair, s0 + L.ict.s, L.ict.dd, L.ict.jigY), psi: flat };
  return { ...facePoint(s.pair, s0 + L.feed.s, L.feed.dd, L.feed.y), psi: flat };
}
/** World point (robot axis at the origin) at angle φ (deg, from the east toward the north), distance r, height y. */
export const polar = (deg: number, r: number, y: number) => { const a = (deg * Math.PI) / 180; return { x: r * Math.cos(a), y, z: -r * Math.sin(a) }; };

// ---------- the cell's state ----------
export type Loc = 'feed' | 'ict' | 'router' | 'A' | 'B' | 'box' | 'nok';
export type Head = 'A' | 'B';
export interface Unit {
  id: number; sn: string; pair: number; type: number; product: ProductId;
  /** Boards in the panel; where each one is (the same place until the cut), its box slot, and the Router tray. */
  n: number; loc: Loc[]; slot: number[]; box: number[]; tray: number;
  defect: boolean; tests: number; pass: boolean | null; cut: boolean;
}
export interface Machine {
  unit: Unit | null; state: 'empty' | 'run' | 'done'; t: number; dur: number;
  /** Since when it waits for the robot (empty, or done), and the time it ran / waited (statistics). */
  since: number; runT: number; waitT: number;
}
/** A Router tray: loaded and queued (`wait`), cutting (`run`), cut and back in front (`done`). */
export interface Tray { unit: Unit | null; state: 'empty' | 'wait' | 'run' | 'done'; t: number; dur: number; since: number }
export interface RouterState {
  trays: Tray[];
  /** Spindle time cutting and idle (statistics); since when it is idle with nothing queued. */
  runT: number; waitT: number; idleSince: number;
}
export interface PairState {
  i: number; product: Product | null; ict: Machine; router: RouterState;
  /** Next board type the Router expects (index in the product's sequence), and ICT boards fed so far. */
  rptr: number; iptr: number;
  boards: number; nok: number; firstTests: number; firstFails: number; retests: number; recovered: number;
  /** Boards in the current OK box, OK boxes filled; the same for the NOK box. */
  boxFill: number; boxes: number; nokFill: number; nokBoxes: number;
}
export interface Op {
  st: Station;
  /** pick / place: tool down, the board flat; boxPut: tool down, the board turned upright (the head's swivel) into its
   *  slot (OK and NOK boxes); wait: stay over the station (head ready) until `until` holds. */
  kind: 'pick' | 'place' | 'boxPut' | 'wait';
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
const tray = (): Tray => ({ unit: null, state: 'empty', t: 0, dur: 0, since: 0 });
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
    i, product: r === 'off' ? null : PRODUCTS[r], ict: machine(), router: { trays: [tray(), tray()], runT: 0, waitT: 0, idleSince: 0 }, rptr: 0, iptr: 0,
    boards: 0, nok: 0, firstTests: 0, firstFails: 0, retests: 0, recovered: 0, boxFill: 0, boxes: 0, nokFill: 0, nokBoxes: 0,
  }));
  /** Boards in the cell (from the conveyor pick until the operator swaps their box). */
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
      loc: Array(n).fill('feed'), slot: Array(n).fill(-1), box: Array(n).fill(-1), tray: -1,
      defect: rng() < params.firstFail * params.realShare, tests: 0, pass: null, cut: false,
    };
    units.push(u);
    return u;
  }
  const grab = (h: Head, u: Unit, idx: number[]) => { idx.forEach(i => { u.loc[i] = h; }); held[h] = { u, idx }; };
  const release = (h: Head) => { const c = held[h]!; held[h] = null; return c; };
  const free = (m: Machine) => { m.unit = null; m.state = 'empty'; m.since = t; };
  function finish(u: Unit, dest: 'OK' | 'NOK') {
    const p = pairs[u.pair], b = p.product!.boards[u.type];
    trace.unshift({ sn: u.sn, pair: u.pair, board: b.name, ict: b.ict == null ? '—' : `${u.pass ? 'PASS' : 'FAIL'}${u.tests > 1 ? ` (${u.tests}ª)` : ''}`, dest, t });
    if (trace.length > 12) trace.length = 12;
  }

  const op = (st: Station, kind: Op['kind'], head: Head, eff: () => void): Op => ({ st, kind, head, eff });
  /** Take the next board for the ICT (types in order) or a given Router-only type from the end of the conveyor. */
  const pickFeed = (p: PairState, h: Head, type: number | 'ict') => op({ pair: p.i, at: 'feed' }, 'pick', h, () => {
    const types = ictTypes(p), ty = type === 'ict' ? types[p.iptr++ % types.length] : type;
    const u = newUnit(p, ty);
    grab(h, u, u.loc.map((_, i) => i));
  });
  const ictTake = (p: PairState, h: Head) => op({ pair: p.i, at: 'ict' }, 'pick', h, () => { const u = p.ict.unit!; free(p.ict); grab(h, u, u.loc.map((_, i) => i)); });
  const startIct = (p: PairState, u: Unit) => {
    const m = p.ict;
    m.unit = u; m.state = 'run'; m.t = 0; m.dur = p.product!.boards[u.type].ict! * u.n; u.loc.fill('ict');
  };
  const ictPut = (p: PairState, h: Head) => op({ pair: p.i, at: 'ict' }, 'place', h, () => startIct(p, release(h).u));
  const reseatPut = (p: PairState, h: Head) => op({ pair: p.i, at: 'ict' }, 'place', h, () => { startIct(p, release(h).u); p.retests++; });
  /** Load tray k: it queues for the spindle (it starts at once when the other tray is not cutting). */
  const routerPut = (p: PairState, k: number, h: Head) => op({ pair: p.i, at: 'router', k }, 'place', h, () => {
    const { u } = release(h), tr = p.router.trays[k];
    tr.unit = u; tr.state = 'wait'; tr.t = 0; tr.dur = p.product!.boards[u.type].router * u.n; tr.since = t;
    u.loc.fill('router'); u.tray = k;
    p.rptr++;
  });
  /** Take up to perTrip cut boards from tray k (the last ones free it). */
  const routerTake = (p: PairState, k: number, h: Head, n: number) => op({ pair: p.i, at: 'router', k }, 'pick', h, () => {
    const tr = p.router.trays[k], u = tr.unit!, left = u.loc.map((l, i) => (l === 'router' ? i : -1)).filter(i => i >= 0);
    const idx = left.slice(0, n);
    grab(h, u, idx);
    if (left.length === idx.length) { tr.unit = null; tr.state = 'empty'; tr.since = t; }
  });
  /** Into the next free slot (the station carries it, so the 3D page goes to the right one). */
  const boxPut = (p: PairState, h: Head): Op => {
    const o = op({ pair: p.i, at: 'box', k: p.boxFill % BOX_SLOTS }, 'boxPut', h, () => {
      const { u, idx } = release(h);
      if (p.boxFill >= BOX_SLOTS) { p.boxes++; p.boxFill = 0; } // full: the operator swaps it (prune() lets the old one go)
      const slot = p.boxFill++;
      for (const i of idx) { u.loc[i] = 'box'; u.slot[i] = slot; u.box[i] = p.boxes; p.boards++; }
      if (u.loc.every(l => l === 'box')) finish(u, 'OK');
      prune();
    });
    return o;
  };
  /** Into the next free slot of the NOK box. */
  const nokPut = (p: PairState, h: Head) => op({ pair: p.i, at: 'nok', k: p.nokFill % NOK_SLOTS }, 'boxPut', h, () => {
    const { u, idx } = release(h);
    if (p.nokFill >= NOK_SLOTS) { p.nokBoxes++; p.nokFill = 0; } // full: the operator swaps it
    const slot = p.nokFill++;
    idx.forEach(i => { u.loc[i] = 'nok'; u.slot[i] = slot; u.box[i] = p.nokBoxes; });
    p.nok += u.n;
    finish(u, 'NOK');
    prune();
  });
  /** Boards that left the cell: in a box (OK or NOK) the operator already swapped. */
  function prune() {
    for (let k = units.length - 1; k >= 0; k--) {
      const u = units[k], p = pairs[u.pair];
      if (u.loc.every((l, i) => (l === 'nok' && u.box[i] < p.nokBoxes) || (l === 'box' && u.box[i] < p.boxes))) units.splice(k, 1);
    }
  }
  const waitAt = (st: Station, head: Head, until: () => boolean): Op => ({ st, kind: 'wait', head, until, eff: () => {} });

  // ---------- Router trays ----------
  const trayLeft = (tr: Tray) => (tr.state === 'run' ? tr.dur - tr.t : tr.state === 'wait' ? tr.dur : 0);
  /** Tray to serve next: a cut one (the longest waiting), else an empty one, else the one that frees first. */
  function chooseTray(p: PairState) {
    const T = p.router.trays, idx = [0, 1];
    const done = idx.filter(k => T[k].state === 'done').sort((a, b) => T[a].since - T[b].since);
    if (done.length) return done[0];
    const empty = idx.find(k => T[k].state === 'empty');
    if (empty !== undefined) return empty;
    return idx.sort((a, b) => trayLeft(T[a]) + (T[a].state === 'wait' ? 1e6 : 0) - (trayLeft(T[b]) + (T[b].state === 'wait' ? 1e6 : 0)))[0];
  }
  const trayFree = (tr: Tray) => tr.state === 'empty' || tr.state === 'done';
  /**
   * How long the Router has waited for the robot (s; negative: in how many seconds it will). The spindle waits when no
   * tray is queued and the cutting one finishes; with a tray queued nothing is urgent.
   */
  function routerWait(p: PairState) {
    const T = p.router.trays, run = T.find(x => x.state === 'run'), queued = T.find(x => x.state === 'wait');
    if (!T.some(trayFree)) return -Infinity;
    if (queued) return -((run ? trayLeft(run) : 0) + queued.dur);
    if (run) return -trayLeft(run);
    return t - p.router.idleSince;
  }

  // ---------- jobs: decided step by step (each step sees what the previous ones did) ----------
  const perTrip = () => Math.max(1, Math.round(params.perTrip));
  /** Holding the board for the Router (head h): wait for a tray, empty it (box trips while more boards are left than
   *  the gripper takes), load it, and take the last cut boards to the box. */
  function* toRouter(p: PairState, h: Head): Job {
    const k = chooseTray(p), tr = p.router.trays[k], st: Station = { pair: p.i, at: 'router', k };
    yield waitAt(st, 'A', () => trayFree(tr));
    let carry = false;
    while (tr.state === 'done') {
      yield routerTake(p, k, 'A', perTrip());
      carry = true;
      if (tr.state === 'done') { yield boxPut(p, 'A'); carry = false; }
    }
    yield routerPut(p, k, h);
    if (carry) yield boxPut(p, 'A');
  }
  /** Next ICT board from the conveyor, swap it with the tested one (retest or NOK on a failure), then the Router. */
  function* chain(p: PairState): Job {
    yield pickFeed(p, 'A', 'ict');
    for (;;) {
      yield waitAt({ pair: p.i, at: 'ict' }, 'B', () => p.ict.state === 'done');
      const u = p.ict.unit!;
      if (u.pass) break;
      yield ictTake(p, 'B');
      if (u.tests <= params.retests) { yield reseatPut(p, 'B'); continue; }
      yield ictPut(p, 'A');
      yield nokPut(p, 'B');
      return;
    }
    yield ictTake(p, 'B');
    yield ictPut(p, 'A');
    yield* toRouter(p, 'B');
  }
  function* direct(p: PairState, type: number): Job { yield pickFeed(p, 'B', type); yield* toRouter(p, 'B'); }
  function* unload(p: PairState, k: number): Job {
    const tr = p.router.trays[k];
    while (tr.state === 'done') { yield routerTake(p, k, 'A', perTrip()); yield boxPut(p, 'A'); }
  }
  function* load(p: PairState): Job { yield pickFeed(p, 'A', 'ict'); yield ictPut(p, 'A'); }
  function* fail(p: PairState): Job {
    const u = p.ict.unit!;
    if (u.tests <= params.retests) { yield ictTake(p, 'A'); yield reseatPut(p, 'A'); return; }
    yield pickFeed(p, 'A', 'ict'); yield ictTake(p, 'B'); yield ictPut(p, 'A'); yield nokPut(p, 'B');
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
      const ict = p.ict, seqB = p.product.boards, hasIct = ictTypes(p).length > 0;
      const need = seqB[p.rptr % seqB.length], rWait = routerWait(p);
      const done = p.router.trays.map((x, k) => (x.state === 'done' ? k : -1)).filter(k => k >= 0);
      const unloadScore = done.length ? (t - Math.min(...done.map(k => p.router.trays[k].since))) * 0.5 : -Infinity;
      if (ict.state === 'done' && ict.unit && !ict.unit.pass) offer(t - ict.since + 5, () => fail(p));
      if (need.ict == null) {
        if (rWait > -LEAD) offer(rWait + 1, () => direct(p, p.rptr % seqB.length));
        else if (done.length) offer(unloadScore, () => unload(p, done[0]));
      } else if (ict.unit && (ict.state === 'run' || ict.unit.pass)) {
        const iWait = ict.state === 'run' ? -left(ict) : t - ict.since;
        if (iWait > -LEAD && rWait > -LEAD) offer(Math.min(iWait, rWait) + 2, () => chain(p));
        else if (done.length) offer(unloadScore, () => unload(p, done[0]));
      } else if (done.length) offer(unloadScore, () => unload(p, done[0]));
      if (ict.state === 'empty' && hasIct) offer(t - ict.since, () => load(p));
    }
    return best ? (best as { job: () => Job }).job() : null;
  }

  // ---------- machines ----------
  function step(dt: number) {
    t += dt;
    for (const p of pairs) {
      if (!p.product) continue;
      const m = p.ict;
      if (m.state === 'run') {
        m.t += dt; m.runT += dt;
        if (m.t >= m.dur) {
          const u = m.unit!, pass = !u.defect && rng() >= contact;
          m.state = 'done'; m.since = t;
          u.tests++;
          if (u.tests === 1) { p.firstTests++; if (!pass) p.firstFails++; } else if (pass) p.recovered++;
          u.pass = pass;
        }
      } else if (ictTypes(p).length) m.waitT += dt;
      // Router: one spindle, two trays; a queued tray goes in as soon as the spindle is free
      const R = p.router;
      let run = R.trays.find(x => x.state === 'run');
      if (!run) {
        const q = R.trays.filter(x => x.state === 'wait').sort((a, b) => a.since - b.since)[0];
        if (q) { q.state = 'run'; q.t = 0; run = q; }
      }
      if (run) {
        run.t += dt; R.runT += dt;
        if (run.t >= run.dur) {
          run.state = 'done'; run.since = t; run.unit!.cut = true;
          if (!R.trays.some(x => x.state === 'wait')) R.idleSince = t;
        }
      } else R.waitT += dt;
    }
  }

  return {
    params, pairs, units, held, trace, nextJob, step,
    /** The operator swapped the full OK box (`box`) or NOK box of pair i for an empty one: its boards leave the cell. */
    swap(i: number, at: 'box' | 'nok') {
      const p = pairs[i];
      if (at === 'box') { p.boxes++; p.boxFill = 0; } else { p.nokBoxes++; p.nokFill = 0; }
      prune();
    },
    get t() { return t; },
    /** Units of each pair's product per hour (boards out / boards per unit), from `from` (s) on. */
    unitsPerHour(p: PairState, boards: number, seconds: number) { return p.product && seconds > 0 ? (boards / p.product.boards.length / seconds) * 3600 : 0; },
  };
}
export type Core = ReturnType<typeof createCore>;

// ---------- robot move times (the scenario table; the 3D page animates the same moves) ----------
/**
 * How the robot moves: `move` scales every move (as on the other HARMAN pages: KUKA KR 10 R1440-2 0.42, UR20 0.8);
 * `tuck` is the tool radius while the base turns, `safe` the flange height then (m above the floor), `shoulder` the
 * planner's shoulder height (0.74 m above the pedestal).
 * KUKA KR 20 R3100 (KR IONTEC, 3.1 m), data sheet 0000-334-944 V6.1: speeds with the rated payload A1 180, A2 165,
 * A3 160, A4 360, A5 360, A6 630 °/s. As on the other HARMAN pages, the scale comes from the main axes against the
 * UR10e's (120/120/180 °/s, scale 0.75): 1.25 × as fast → 0.6. PROVISIONAL: real cycle times depend on the programmed
 * speeds and accelerations.
 */
export interface Motion { move: number; tuck: number; safe: number; shoulder: number }
export type RobotId = 'kr20';
export const PEDESTAL: Record<RobotId, number> = { kr20: 0.8 };
export const MOTION: Record<RobotId, Motion> = {
  kr20: { move: 0.6, tuck: 0.95, safe: 1.9, shoulder: PEDESTAL.kr20 + 0.74 },
};
/** Gripper: flange → grip point (a flat board); how high the tool comes down from; the two heads 0.2 m apart; the
 *  board turned upright hangs from 0.18 m under the flange (its top edge). */
export const GRIP_D = 0.2, ABOVE = 0.12, HEAD_DZ = 0.1, UPRIGHT_TOP = 0.18;
/** Pose [φ, r, height above the shoulder] of the flange over a station, ready to come down. */
export function abovePose(s: Station, m: Motion) {
  const p = stationPoint(s), w = 0.13;
  const y = isBox(s.at) ? p.y + w + UPRIGHT_TOP + ABOVE : p.y + GRIP_D + ABOVE;
  return [Math.atan2(-p.z, p.x), Math.hypot(p.x, p.z), y - m.shoulder];
}
/** Base angle kept inside one turn that never crosses BASE_CUT. */
export const unwrap = (a: number) => { let x = a; while (x > BASE_CUT) x -= 2 * Math.PI; while (x <= BASE_CUT - 2 * Math.PI) x += 2 * Math.PI; return x; };
/** Pull in, turn, reach out (the 3D page's travel); a short move at the same station (another tray or slot). */
export function travelTime(a: number[] | null, b: number[], m: Motion, same = false) {
  if (same) return m.move * 0.35;
  if (a && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9) return 0;
  const safe = m.safe - m.shoulder, out = (p: number[]) => Math.hypot(p[1] - m.tuck, p[2] - safe);
  const from = a ?? [b[0], m.tuck, safe];
  return m.move * (0.25 + out(from) * 1.5) + m.move * (0.3 + Math.abs(unwrap(b[0]) - unwrap(from[0])) * 0.4) + m.move * (0.3 + out(b) * 1.5);
}
/** Come down, close or open the fingers, go up (the 3D page's steps). */
export function actionTime(kind: Op['kind'], m: Motion) {
  const shift = m.move * 0.3; // the other head over the same point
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
  let job: Job | null = null, left = 0, cur: Op | null = null, pose: number[] | null = null, busy = 0, waiting = false, key = '';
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
        const b = abovePose(cur.st, m), k = `${cur.st.pair}:${cur.st.at}`;
        left = travelTime(pose, b, m, k === key) + (cur.kind === 'wait' ? 0 : actionTime(cur.kind, m));
        pose = b; key = k; waiting = false;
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
  { id: 'ur30', name: 'UR30', reach: 1.3, payload: 30, kind: 'cobot', sim: false },
  { id: 'ur20', name: 'UR20', reach: 1.75, payload: 20, kind: 'cobot', sim: false },
  { id: 'kr6', name: 'KUKA KR 6 R1840-2', reach: 1.84, payload: 6, kind: 'industrial', sim: false },
  { id: 'kr16', name: 'KUKA KR 16 R2010-2', reach: 2.013, payload: 16, kind: 'industrial', sim: false },
  { id: 'kr30', name: 'KUKA KR 30 R2100', reach: 2.101, payload: 30, kind: 'industrial', sim: false },
  { id: 'kr50', name: 'KUKA KR 50 R2500', reach: 2.501, payload: 50, kind: 'industrial', sim: false },
  { id: 'kr20r3100', name: 'KUKA KR 20 R3100', reach: 3.101, payload: 20, kind: 'industrial', sim: true },
] as const;
/**
 * Farthest point the flange reaches (horizontal distance from the robot axis; the wrist centre is right above it with
 * the tool down) and where. The boards go into the boxes in the outer head; elsewhere head B (inner) also works, with
 * the flange 0.1 m farther out.
 */
export function farthestPoint() {
  let best = { r: 0, where: '' };
  const names: Record<At, string> = { feed: 'fim da esteira', ict: 'dispositivo do ICT', router: 'bandeja da Router', box: 'caixa OK', nok: 'caixa NOK' };
  for (let pair = 0; pair < 3; pair++) for (const at of STATION_ORDER) {
    const ks = at === 'router' ? [0, 1] : at === 'box' ? Array.from({ length: BOX_SLOTS }, (_, k) => k) : at === 'nok' ? Array.from({ length: NOK_SLOTS }, (_, k) => k) : [0];
    const n = FACES[pair].n, out = isBox(at) ? -HEAD_DZ : HEAD_DZ; // the board goes into a box in the outer head
    for (const k of ks) {
      const p = stationPoint({ pair, at, k }), r = Math.hypot(p.x + n[0] * out, p.z + n[1] * out);
      if (r > best.r) best = { r, where: `${names[at]} do par 0${pair + 1}` };
    }
  }
  return best;
}
/** Reach verdict: margin over the farthest point (the reach is horizontal at the shoulder height; less above and below). */
export function reachVerdict(reach: number, need: number) {
  const margin = reach - need;
  return { margin, ok: margin >= 0.15 ? 'atende' : margin >= 0 ? 'no limite' : 'não alcança' } as const;
}
