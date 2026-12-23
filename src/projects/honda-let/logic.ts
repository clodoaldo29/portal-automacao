// Honda LET · the transporter logic, without any 3D: the line, the motorcycles and the boxes on the oval.
//
// Positions are distances along the oval (s, metres, 0 at the start of the advance straight, see createOval).
// Each box waits at the start position; when a motorcycle arrives the operator pulls the cables and the box follows
// the line (synchronised by the encoder) for the whole process (figure B: 42,99 s, connection and disconnection
// included). Then the console goes up, the box returns at the return speed (slower on the 250 mm curves) and goes
// down again at the start position. A box never gets closer than OVAL.minGap to the one ahead (anticolisão): on the
// return it waits behind, which forms the queue for re-entry.
//
// Events of the MDE (sections F, G.2, G.3 and the safety items):
// - cable still connected near the end: buzzer; at the LS the line is stopped until the operator disconnects and
//   lets the box return, then the line restarts by itself;
// - the line stops: the boxes connected stop with it (encoder) and restart with it;
// - trolley fault: the box leaves the rail at the set-up station (quick change) and a spare goes back in;
// - fire signal (sprinklers): the energised rail is switched off; back only after the signal clears and a manual
//   rearm;
// - emergency stop: everything stops; back after the button is released and a rearm (reset + preparativo).
import { CYCLE, DEFAULT_PARAMS, LINE, OVAL, R_CURVE, X_END, lineSpeed, ovalLength, type LetParams } from './config';

/** Start position of the boxes: 0,4 m into the advance straight. */
export const S_HOME = 0.4;
/** End of the useful travel (LS) and the warning before it (sinal sonoro, item 36). */
export const S_LS = S_HOME + OVAL.useful;
export const S_WARN = S_LS - 0.6;
export const L = ovalLength();
const CURVE = Math.PI * R_CURVE;
/** Set-up station: 1 m into the return straight. */
export const S_SETUP = OVAL.straight + CURVE + 1.0;
/** The two curves along s: [8, 8 + πR] and [16 + πR, L]. */
export const onCurve = (s: number) => (s >= OVAL.straight && s < OVAL.straight + CURVE) || s >= 2 * OVAL.straight + CURVE;
/** x of the start position and the line distance a motorcycle has run when it reaches it. */
export const X_HOME = X_END - S_HOME;
const U_HOME = LINE.x0 - X_HOME;
/** Smallest distance between the centres of two boxes. */
const SPACING = OVAL.boxLen + OVAL.minGap;
/** After the LS: the operator disconnects, puts the cables back and lets the box return (estimativa). */
export const LS_RELEASE = CYCLE.disconnect + 2;
/** Quick change of a faulty trolley at the set-up station (estimativa). */
export const SWAP_TIME = 90;

export type BoxState = 'home' | 'descend' | 'process' | 'lift' | 'return' | 'swap' | 'off';
export type Phase = 'connect' | 'test' | 'disconnect' | 'late';
export interface Box {
  id: number;
  s: number;
  /** Console height above its working height (0 = down, OVAL.lift = up). */
  lift: number;
  state: BoxState;
  /** Motorcycle it is connected to, and the time since the cables were pulled. */
  moto: number | null;
  tp: number;
  /** Time in the current state (home, descend, lift, swap) or since the LS. */
  t: number;
  /** Blocked by the box ahead (in the queue). */
  waiting: boolean;
  /** The operator will not disconnect in time (cable still connected at the end). */
  late: boolean;
  /** Trolley fault: leaves the rail at the set-up station. */
  fault: boolean;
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
  /** Smallest margin to the LS when a process ended normally (m). */
  minLsMargin: number;
  /** Times a connected box reached the LS. */
  lsHits: number;
  /** Most boxes connected at once. */
  maxConnected: number;
  /** Time the line stood still, all causes, and the part caused by the transporter (LS, fire, emergency). */
  lineStopT: number;
  stopByLetT: number;
  swaps: number;
}

export interface LogLine { t: number; text: string; ok: boolean }

/** Signals of the transporter: what the tower, the buzzer and the panel show. */
export interface Signals {
  lineRunning: boolean;
  /** Why the line is stopped ('' when it runs). */
  lineWhy: string;
  railPower: boolean;
  buzzer: boolean;
  /** A fault is active (red). */
  fault: boolean;
  /** Manual or set-up (amber): a trolley being changed, or waiting for the rearm. */
  setup: boolean;
  /** Running in automatic (white). */
  auto: boolean;
}

const mod = (x: number) => ((x % L) + L) % L;

export function createLetSim(params: Partial<LetParams> = {}) {
  const p: LetParams = { ...DEFAULT_PARAMS, ...params };
  const v = () => lineSpeed(p.tact);
  /** Line distance run (m). */
  let d = 0;
  let nextMoto = 0;
  /** Commands from the page: external line stop, fire signal, emergency button; and the pending one-shot faults. */
  const ctl = { lineHold: false, fire: false, emergency: false, needRearm: false, lateNext: false, faultNext: false };
  let lsBox: Box | null = null;
  const boxes: Box[] = Array.from({ length: OVAL.boxes }, (_, i) => ({
    id: i, s: 0, lift: OVAL.lift, state: i < p.boxes ? 'return' : 'off', moto: null, tp: 0, t: 0, waiting: false, late: false, fault: false, cycles: 0, lastDepart: null, connectedT: 0,
  } as Box));
  // all boxes start in a row at the start position: the first one down and ready, the others queued behind it
  boxes.filter(b => b.state !== 'off').forEach((b, i) => {
    b.s = mod(S_HOME - i * SPACING);
    if (i === 0) { b.state = 'home'; b.lift = 0; }
  });
  /** Boxes on the rail. */
  const active = () => boxes.filter(b => b.state !== 'off' && b.state !== 'swap');

  const fresh = (): LetStats => ({ t: 0, motos: 0, missed: 0, departs: [], cycleSum: 0, cycleN: 0, homeWaitSum: 0, minGap: Infinity, minLsMargin: Infinity, lsHits: 0, maxConnected: 0, lineStopT: 0, stopByLetT: 0, swaps: 0 });
  let stats = fresh();
  const log: LogLine[] = [];
  const note = (text: string, ok = true) => { log.unshift({ t: stats.t, text, ok }); if (log.length > 8) log.pop(); };

  /** Box ahead of b on the oval and the distance between their centres. */
  function ahead(b: Box) {
    let best: Box | null = null, bd = Infinity;
    for (const o of boxes) {
      if (o === b || o.state === 'off' || o.state === 'swap') continue;
      const ds = mod(o.s - b.s);
      if (ds > 1e-9 && ds < bd) { bd = ds; best = o; }
    }
    return { box: best, ds: best ? bd : Infinity };
  }
  /** How far b may move without coming closer than the minimum gap to the box ahead. */
  const room = (b: Box) => { const a = ahead(b); return a.box ? Math.max(0, a.ds - SPACING) : Infinity; };
  /** Free rail around s (for a box going back in at the set-up station). */
  const freeAt = (s: number) => active().every(o => Math.min(mod(o.s - s), mod(s - o.s)) >= SPACING);

  const railPower = () => !ctl.fire && !ctl.emergency && !ctl.needRearm;
  const lineWhy = () => ctl.emergency ? 'Emergência' : ctl.fire ? 'Incêndio · trilho desligado' : ctl.needRearm ? 'Aguardando rearme' : lsBox ? `LS · box ${lsBox.id + 1} ainda conectado` : ctl.lineHold ? 'Parada da esteira (linha)' : '';
  const lineRunning = () => lineWhy() === '';

  /** x of motorcycle n on the line. */
  const motoX = (n: number) => LINE.x0 - (d - n * LINE.pitch);
  const phaseOf = (b: Box): Phase | null => b.state !== 'process' ? null : b.tp < CYCLE.connect ? 'connect' : b.tp < p.test - CYCLE.disconnect ? 'test' : b.tp < p.test ? 'disconnect' : 'late';

  function release(b: Box, why: string, ok = true) {
    b.state = 'lift'; b.t = 0; b.cycles++; b.late = false;
    note(`Box ${b.id + 1} ${why} (moto #${b.moto! + 1})`, ok);
    b.moto = null;
  }

  function step(dt: number) {
    stats.t += dt;
    const running = lineRunning(), power = railPower();
    if (!running) { stats.lineStopT += dt; if (lineWhy() !== 'Parada da esteira (linha)') stats.stopByLetT += dt; }
    if (running) d += v() * dt;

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
    const order = boxes.filter(b => b.state !== 'off').sort((a, b) => b.s - a.s);
    for (const b of order) {
      switch (b.state) {
        case 'process': {
          // the LET test runs on its own clock; the box position comes from the line (encoder)
          b.tp += dt;
          b.connectedT += dt;
          b.s = Math.min(S_LS, S_HOME + (d - U_HOME - b.moto! * LINE.pitch));
          b.lift = 0;
          if (b.late) {
            if (b.s >= S_LS - 1e-9) {
              if (lsBox !== b) { lsBox = b; b.t = 0; stats.lsHits++; note(`LS: box ${b.id + 1} no fim do curso ainda conectado · esteira parada`, false); }
              b.t += dt;
              if (b.t >= LS_RELEASE) { lsBox = null; release(b, 'desconectado no LS e liberado · esteira retoma', false); }
            }
          } else if (b.tp >= p.test) {
            stats.minLsMargin = Math.min(stats.minLsMargin, S_LS - b.s);
            release(b, 'liberado');
          }
          break;
        }
        case 'lift':
          if (!power) break;
          b.t += dt;
          b.lift = Math.min(OVAL.lift, (b.t / p.liftTime) * OVAL.lift);
          if (b.t >= p.liftTime) {
            b.state = 'return'; b.t = 0;
            if (ctl.faultNext) { ctl.faultNext = false; b.fault = true; note(`Box ${b.id + 1}: falha no troller · vai para o set up`, false); }
          }
          break;
        case 'return': {
          if (!power) { b.waiting = false; break; }
          const toHome = mod(S_HOME - b.s);
          const vmax = onCurve(b.s) ? p.curveSpeed : p.returnSpeed;
          const r = room(b), want = vmax * dt;
          // a faulty trolley stops at the set-up station and leaves the rail there
          const toSetup = b.fault ? mod(S_SETUP - b.s) : Infinity;
          const mv = Math.min(want, toHome, r, toSetup);
          b.waiting = mv < want * 0.5 && toHome > 1e-6 && toSetup > 1e-6;
          b.s = mod(b.s + mv);
          if (b.fault && toSetup - mv <= 1e-6) { b.s = S_SETUP; b.state = 'swap'; b.t = 0; b.waiting = false; note(`Box ${b.id + 1} retirado no set up (troca rápida)`, false); break; }
          if (toHome - mv <= 1e-6) { b.s = S_HOME; b.state = 'descend'; b.t = 0; b.waiting = false; }
          break;
        }
        case 'swap':
          b.t += dt;
          if (b.t >= SWAP_TIME && power && freeAt(S_SETUP)) { b.state = 'return'; b.fault = false; b.t = 0; stats.swaps++; note(`Box ${b.id + 1} trocado · de volta ao trilho`); }
          break;
        case 'descend':
          if (!power) break;
          b.t += dt;
          b.lift = Math.max(0, OVAL.lift * (1 - b.t / p.liftTime));
          if (b.t >= p.liftTime) { b.state = 'home'; b.t = 0; b.lift = 0; }
          break;
        case 'home':
          b.t += dt;
          break;
        default:
          break;
      }
    }
    // gaps and boxes connected
    for (const b of active()) { const a = ahead(b); if (a.box) stats.minGap = Math.min(stats.minGap, a.ds - OVAL.boxLen); }
    stats.maxConnected = Math.max(stats.maxConnected, boxes.filter(b => b.state === 'process').length);
  }

  /** Signals for the tower (items 41–44), the buzzer (item 36) and the panel. */
  function signals(): Signals {
    const running = lineRunning(), power = railPower();
    const warn = boxes.some(b => b.state === 'process' && b.late && b.s >= S_WARN);
    const swapping = boxes.some(b => b.state === 'swap' || (b.fault && b.state === 'return'));
    const fault = !!lsBox || ctl.fire || ctl.emergency;
    return { lineRunning: running, lineWhy: lineWhy(), railPower: power, buzzer: warn || !!lsBox, fault, setup: swapping || (ctl.needRearm && !fault), auto: power && !lsBox };
  }

  return {
    params: p, boxes, log, step, phaseOf, motoX, active, signals,
    get d() { return d; },
    get nextMoto() { return nextMoto; },
    get stats() { return stats; },
    get lsBox() { return lsBox; },
    get ctl() { return ctl; },
    /** The next box to end its process keeps the cable connected (the operator is late). */
    cableStuck() {
      const b = boxes.filter(x => x.state === 'process' && !x.late).sort((a, c) => c.tp - a.tp)[0];
      if (!b) return false;
      b.late = true;
      note(`Box ${b.id + 1}: operador atrasado, cabo continua conectado`, false);
      return true;
    },
    /** The next box to start its return has a trolley fault. */
    trolleyFault() { ctl.faultNext = true; },
    /** External stop of the assembly line (another station); the transporter follows it. */
    holdLine(on: boolean) { ctl.lineHold = on; note(on ? 'Esteira parada pela linha · boxes conectados param juntos' : 'Esteira retomou · boxes conectados retomam juntos', !on); },
    /** Fire signal of the building: the rail is switched off; a rearm is needed after it clears. */
    fire(on: boolean) { ctl.fire = on; if (on) ctl.needRearm = true; note(on ? 'Sinal de incêndio: trilho energizado desligado' : 'Sinal de incêndio normalizado · aguardando rearme', !on); },
    emergency(on: boolean) { ctl.emergency = on; if (on) ctl.needRearm = true; note(on ? 'Emergência acionada: tudo parado' : 'Emergência destravada · aguardando rearme', !on); },
    /** Reset + preparativo: only after the emergency is released and the fire signal has cleared. */
    rearm() {
      if (ctl.emergency || ctl.fire || !ctl.needRearm) return false;
      ctl.needRearm = false;
      note('Rearme: reset e preparativo · modo automático');
      return true;
    },
    resetStats() { stats = fresh(); boxes.forEach(b => { b.cycles = 0; b.connectedT = 0; b.lastDepart = null; }); log.length = 0; },
  };
}
export type LetSim = ReturnType<typeof createLetSim>;

/** Mean interval between two boxes leaving the start position (s), the cadence the line sees. */
export function meanInterval(s: LetStats) {
  const a = s.departs;
  return a.length > 2 ? (a[a.length - 1] - a[0]) / (a.length - 1) : null;
}
