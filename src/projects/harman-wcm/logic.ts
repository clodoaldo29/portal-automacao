// HARMAN WCM (FA-03) · process rules (pure functions, no three.js).
//
// The robot takes each module from the infeed (coming from Screw WCM 2 / FA02) through AFT (4 test boxes), Laser Mark +
// label and CSL, and hands it to the manual packing. AFT: a module either has a real defect or not; a real defect fails
// every test, a good module fails only by contact, with the same chance in any box. On the first AFT failure the module
// is retested in ANOTHER box (HARMAN instruction for AFT); a second failure sends it to NOK.
//
// Times from HARMAN's line balance (OP4–OP7): AFT 141 s per module in each of the 4 boxes, Laser Mark + label 31 s,
// CSL 24.5 s of machine time. PROVISIONAL: failure rates and the real/contact split until HARMAN sends the logs.
import type { Rng } from '../../sim/des';

export interface WcmParams {
  /** Seconds of one AFT test, per box. */
  aftS: number;
  /** Seconds of Laser Mark + label. */
  laserS: number;
  /** Seconds of the CSL machine. */
  cslS: number;
  /** Share of modules that fail the first AFT test (0–1). */
  firstFail: number;
  /** Share of the first AFT failures that are real defects (0–1); the rest are contact failures. */
  realShare: number;
}
export const DEFAULT_WCM: WcmParams = { aftS: 141, laserS: 31, cslS: 24.5, firstFail: 0.05, realShare: 0.3 };

/** HARMAN's line balance today (manual): stage, operators, capacity per hour (3600 / cycle). */
export const TODAY = [
  { stage: 'AFT · 4 caixas', ops: 1, perHour: 102 },
  { stage: 'Laser Mark + etiqueta', ops: 1 / 3, perHour: 116 },
  { stage: 'CSL', ops: 1 / 3, perHour: 106 },
  { stage: 'Embalagem', ops: 1 / 3, perHour: 203 },
] as const;
/** Operators today on OP4–OP7, and with the cell (packing stays manual: one operator, as today a third of one). */
export const OPS_TODAY = TODAY.reduce((a, s) => a + s.ops, 0);

/** Chance that a good module fails one AFT test by contact, so that the first-test failure rate is `firstFail`. */
export function contactRate(p: Pick<WcmParams, 'firstFail' | 'realShare'>) {
  const real = p.firstFail * p.realShare;
  return real >= 1 ? 0 : (p.firstFail - real) / (1 - real);
}
/** A new module: whether it carries a real defect that the AFT finds. */
export const newUnit = (rng: Rng, p: WcmParams) => ({ defect: rng() < p.firstFail * p.realShare });
/** Result of one AFT test (true = pass). */
export const testPasses = (rng: Rng, p: WcmParams, u: { defect: boolean }) => !u.defect && rng() >= contactRate(p);

/** Theoretical capacities (modules per hour) of each machine, without the robot. */
export const aftCapacity = (p: WcmParams, boxes: number) => (boxes * 3600) / (p.aftS * (1 + p.firstFail));
export const laserCapacity = (p: WcmParams) => 3600 / p.laserS;
export const cslCapacity = (p: WcmParams) => 3600 / p.cslS;
