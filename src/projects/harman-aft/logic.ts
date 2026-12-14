// HARMAN Run-in + AFT · process rules (pure functions, no three.js).
//
// Every module first goes through Run-in (burn-in in one of the 20 positions of the two cabinets), then through the
// AFT functional test (3 testers, 2 sockets each). A module that fails Run-in goes straight to NOK.
// AFT: a module either has a real defect or not. A real defect fails every test. A good module fails a test only by a
// contact (seating) failure, with the same chance on any socket. The rates are set so that the share of modules that
// fail the FIRST AFT test is `firstFail`, and `realShare` of those failures are real defects (the rest: contact).
// On the first AFT failure the module is retested on ANOTHER tester (instruction of the FA-05 post); a second failure
// sends it to NOK.
//
// PROVISIONAL: Run-in time, test time, failure rates and the real/contact split are placeholders until HARMAN sends
// the data.
import type { Rng } from '../../sim/des';

export interface AftParams {
  /** Minutes of Run-in per module. */
  runinMin: number;
  /** Share of modules that fail Run-in (0–1); they go to NOK. */
  runinFail: number;
  /** Seconds of one AFT test (from the start signal to the result). */
  testS: number;
  /** Share of modules that fail the first AFT test (0–1). */
  firstFail: number;
  /** Share of the first AFT failures that are real defects (0–1); the rest are contact failures. */
  realShare: number;
}
export const DEFAULT_AFT: AftParams = { runinMin: 30, runinFail: 0.01, testS: 60, firstFail: 0.05, realShare: 0.3 };

/** Chance that a good module fails one AFT test by contact, so that the first-test failure rate is `firstFail`. */
export function contactRate(p: Pick<AftParams, 'firstFail' | 'realShare'>) {
  const real = p.firstFail * p.realShare;
  return real >= 1 ? 0 : (p.firstFail - real) / (1 - real);
}

/** A new module: whether it fails Run-in, and whether it carries a real defect that the AFT finds. */
export const newUnit = (rng: Rng, p: AftParams) => ({ runinFail: rng() < p.runinFail, defect: rng() < p.firstFail * p.realShare });

/** Result of one AFT test (true = pass). */
export const testPasses = (rng: Rng, p: AftParams, u: { defect: boolean }) => !u.defect && rng() >= contactRate(p);

/**
 * Most modules on their first AFT test (or waiting for the retest) the sockets may hold at once: one socket is kept for
 * a retest, otherwise every socket could hold a failed module waiting for another tester and nothing could move.
 */
export const maxFirstTests = (sockets: number) => sockets - 1;

/** Theoretical capacities (modules per hour) of each stage, without the robot. */
export const runinCapacity = (p: AftParams, positions: number) => (positions * 60) / p.runinMin;
export const aftCapacity = (p: AftParams, sockets: number) => (sockets * 3600) / (p.testS * (1 + p.firstFail));
