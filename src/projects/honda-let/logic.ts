// Honda LET · the transporter logic, without any 3D: the line, the motorcycles and the boxes on the oval.
//
// Positions are distances along the oval (s, metres, 0 at the start of the advance straight, see createOval).
// Each box waits at the start position; when a motorcycle arrives the operator pulls the cables and the box follows
// the line (synchronised by the encoder) for the whole process (figure B: 42,99 s, connection and disconnection
// included). Then the console goes up, the box returns at the return speed (slower on the 250 mm curves) and goes
// down again at the start position. A box never gets closer than OVAL.minGap to the one ahead (anticolisão): on the
// return it waits behind, which forms the queue for re-entry.
import { CYCLE, DEFAULT_PARAMS, LINE, OVAL, R_CURVE, X_END, lineSpeed, ovalLength, type LetParams } from './config';

/** Start position of the boxes: 0,4 m into the advance straight. */
export const S_HOME = 0.4;
/** End of the useful travel (LS) and the warning before it (sinal sonoro, item 36). */
export const S_LS = S_HOME + OVAL.useful;
export const S_WARN = S_LS - 0.6;
export const L = ovalLength();
const CURVE = Math.PI * R_CURVE;
/** The two curves along s: [8, 8 + πR] and [16 + πR, L]. */
export const onCurve = (s: number) => (s >= OVAL.straight && s < OVAL.straight + CURVE) || s >= 2 * OVAL.straight + CURVE;
/** x of the start position and the line distance a motorcycle has run when it reaches it. */
export const X_HOME = X_END - S_HOME;
const U_HOME = LINE.x0 - X_HOME;
/** Smallest distance between the centres of two boxes. */
const SPACING = OVAL.boxLen + OVAL.minGap;

export type BoxState = 'home' | 'descend' | 'process' | 'lift' | 'return' | 'off';
export type Phase = 'connect' | 'test' | 'disconnect';
export interface Box {
  id: number;
  s: number;
  /** Console height above its working height (0 = down, OVAL.lift = up). */
  lift: number;
  state: BoxState;
  /** Motorcycle it is connected to, and the time since the cables were pulled. */
  moto: number | null;
  tp: number;
  /** Time in the current state (home, descend, lift). */
  t: number;
  /** Blocked by the box ahead (in the queue). */
  waiting: boolean;
  cycles: number;
  lastDepart: number | null;
  connectedT: number;
}

export interface LetStats {
  t: number;
  /** Motorcycles that reached the start position, and those that found no box there. */
  motos: number;
  missed: number;
  departs: number[];
  /** Sum of the cycles of each box (departure to its next departure) and how many. */
  cycleSum: number;
  cycleN: number;
  /** Time boxes waited at the start position (reserve), summed over departures. */
  homeWaitSum: number;
  /** Smallest gap between two boxes seen (m). */
  minGap: number;
  /** Smallest margin to the LS when a process ended (m). */
  minLsMargin: number;
  /** Times a connected box reached the LS. */
  lsHits: number;
  /** Most boxes connected at once. */
  maxConnected: number;
}

export interface LogLine { t: number; text: string; ok: boolean }

const mod = (x: number) => ((x % L) + L) % L;

export function createLetSim(params: Partial<LetParams> = {}) {
  const p: LetParams = { ...DEFAULT_PARAMS, ...params };
  const v = () => lineSpeed(p.tact);
  /** Line distance run (m) and whether the line is moving. */
  let d = 0;
  const line = { running: true };
  let nextMoto = 0;
  const boxes: Box[] = Array.from({ length: OVAL.boxes }, (_, i) => ({
    id: i, s: 0, lift: OVAL.lift, state: i < p.boxes ? 'return' : 'off', moto: null, tp: 0, t: 0, waiting: false, cycles: 0, lastDepart: null, connectedT: 0,
  } as Box));
  // all boxes start in a row at the start position: the first one down and ready, the others queued behind it
  boxes.filter(b => b.state !== 'off').forEach((b, i) => {
    b.s = mod(S_HOME - i * SPACING);
    if (i === 0) { b.state = 'home'; b.lift = 0; }
  });
  const active = () => boxes.filter(b => b.state !== 'off');

  const fresh = (): LetStats => ({ t: 0, motos: 0, missed: 0, departs: [], cycleSum: 0, cycleN: 0, homeWaitSum: 0, minGap: Infinity, minLsMargin: Infinity, lsHits: 0, maxConnected: 0 });
  let stats = fresh();
  const log: LogLine[] = [];
  const note = (text: string, ok = true) => { log.unshift({ t: stats.t, text, ok }); if (log.length > 8) log.pop(); };

  /** Box ahead of b on the oval and the distance between their centres. */
  function ahead(b: Box) {
    let best: Box | null = null, bd = Infinity;
    for (const o of boxes) {
      if (o === b || o.state === 'off') continue;
      const ds = mod(o.s - b.s);
      if (ds > 1e-9 && ds < bd) { bd = ds; best = o; }
    }
    return { box: best, ds: best ? bd : Infinity };
  }
  /** How far b may move without coming closer than the minimum gap to the box ahead. */
  const room = (b: Box) => { const a = ahead(b); return a.box ? Math.max(0, a.ds - SPACING) : Infinity; };

  /** x of motorcycle n on the line. */
  const motoX = (n: number) => LINE.x0 - (d - n * LINE.pitch);
  const phaseOf = (b: Box): Phase | null => b.state !== 'process' ? null : b.tp < CYCLE.connect ? 'connect' : b.tp < p.test - CYCLE.disconnect ? 'test' : 'disconnect';

  function step(dt: number) {
    stats.t += dt;
    const dl = line.running ? v() * dt : 0;
    d += dl;

    // motorcycles reaching the start position: the box there (down, or still going down) takes it
    while (d >= U_HOME + nextMoto * LINE.pitch) {
      const n = nextMoto++;
      stats.motos++;
      const b = boxes.find(x => x.state === 'home' || x.state === 'descend');
      if (!b) { stats.missed++; note(`Moto #${n + 1} passou sem box`, false); continue; }
      if (b.lastDepart !== null) { stats.cycleSum += stats.t - b.lastDepart; stats.cycleN++; }
      if (b.state === 'home') stats.homeWaitSum += b.t;
      b.lastDepart = stats.t;
      stats.departs.push(stats.t);
      if (stats.departs.length > 50) stats.departs.shift();
      b.state = 'process'; b.moto = n; b.tp = (d - U_HOME - n * LINE.pitch) / v(); b.t = 0;
      b.s = S_HOME + (d - U_HOME - n * LINE.pitch);
      note(`Box ${b.id + 1} conectado à moto #${n + 1}`);
    }

    // boxes, front to back along the oval so each sees where the one ahead already is
    const order = active().sort((a, b) => b.s - a.s);
    for (const b of order) {
      b.t += dt;
      switch (b.state) {
        case 'process': {
          b.tp += line.running ? dt : 0;
          b.connectedT += dt;
          b.s = S_HOME + (d - U_HOME - b.moto! * LINE.pitch);
          b.lift = 0;
          if (b.s >= S_LS) { stats.lsHits++; b.s = S_LS; }
          if (b.tp >= p.test) {
            stats.minLsMargin = Math.min(stats.minLsMargin, S_LS - b.s);
            b.state = 'lift'; b.t = 0; b.cycles++;
            note(`Box ${b.id + 1} liberado (moto #${b.moto! + 1})`);
            b.moto = null;
          }
          break;
        }
        case 'lift':
          b.lift = Math.min(OVAL.lift, (b.t / p.liftTime) * OVAL.lift);
          if (b.t >= p.liftTime) { b.state = 'return'; b.t = 0; }
          break;
        case 'return': {
          const toHome = mod(S_HOME - b.s);
          const vmax = onCurve(b.s) ? p.curveSpeed : p.returnSpeed;
          const r = room(b), want = vmax * dt, mv = Math.min(want, toHome, r);
          b.waiting = mv < want * 0.5 && toHome > 1e-6;
          b.s = mod(b.s + mv);
          if (toHome - mv <= 1e-6) { b.s = S_HOME; b.state = 'descend'; b.t = 0; b.waiting = false; }
          break;
        }
        case 'descend':
          b.lift = Math.max(0, OVAL.lift * (1 - b.t / p.liftTime));
          if (b.t >= p.liftTime) { b.state = 'home'; b.t = 0; b.lift = 0; }
          break;
        default:
          break;
      }
    }
    // gaps and boxes connected
    for (const b of active()) { const a = ahead(b); if (a.box) stats.minGap = Math.min(stats.minGap, a.ds - OVAL.boxLen); }
    stats.maxConnected = Math.max(stats.maxConnected, boxes.filter(b => b.state === 'process').length);
  }

  return {
    params: p, boxes, line, log, step, phaseOf, motoX, active,
    get d() { return d; },
    get nextMoto() { return nextMoto; },
    get stats() { return stats; },
    resetStats() { stats = fresh(); boxes.forEach(b => { b.cycles = 0; b.connectedT = 0; b.lastDepart = null; }); log.length = 0; },
  };
}
export type LetSim = ReturnType<typeof createLetSim>;

/** Mean interval between two boxes leaving the start position (s), the cadence the line sees. */
export function meanInterval(s: LetStats) {
  const a = s.departs;
  return a.length > 2 ? (a[a.length - 1] - a[0]) / (a.length - 1) : null;
}
