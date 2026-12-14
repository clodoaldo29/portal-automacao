// HARMAN AFT DUO · test and retest rules (pure functions, no three.js).
//
// Each module either has a real defect or not. A real defect fails every test. A good module fails a test only by a
// contact (seating) failure, with the same chance on any socket. The rates are set so that the share of modules that
// fail the FIRST test is `firstFail`, and `realShare` of those first failures are real defects (the rest: contact).
// On the first failure the module is retested on the OTHER tester (instruction of the FA-05 post); a second failure
// sends it to NOK.
//
// PROVISIONAL: test time, failure rates and the real/contact split are placeholders until HARMAN sends the logs.
import type { Rng } from '../../sim/des';

export type TesterId = 'A' | 'B';
/** 'dedicado': A does the first tests and B only the retests (as in the proposal). 'compartilhado': both testers do
 *  first tests and the retest goes to the opposite one. */
export type AftMode = 'dedicado' | 'compartilhado';

export interface AftParams {
  /** Seconds of one AFT test (from the start signal to the result). */
  testS: number;
  /** Share of modules that fail the first test (0–1). */
  firstFail: number;
  /** Share of the first failures that are real defects (0–1); the rest are contact failures. */
  realShare: number;
  /** Sockets used on each tester (1: the upper one; 2: both). */
  sockets: 1 | 2;
  mode: AftMode;
  /** Seconds between modules arriving on the infeed; 0 = continuous (the belt is always fed). */
  arrivalS: number;
}
export const DEFAULT_AFT: AftParams = { testS: 60, firstFail: 0.05, realShare: 0.3, sockets: 2, mode: 'dedicado', arrivalS: 0 };

/** Chance that a good module fails one test by contact, so that the first-test failure rate is `firstFail`. */
export function contactRate(p: Pick<AftParams, 'firstFail' | 'realShare'>) {
  const real = p.firstFail * p.realShare;
  return real >= 1 ? 0 : (p.firstFail - real) / (1 - real);
}

/** A new module: whether it carries a real defect. */
export const newUnit = (rng: Rng, p: AftParams) => ({ defect: rng() < p.firstFail * p.realShare });

/** Result of one test (true = pass). */
export const testPasses = (rng: Rng, p: AftParams, u: { defect: boolean }) => !u.defect && rng() >= contactRate(p);

export const other = (t: TesterId): TesterId => (t === 'A' ? 'B' : 'A');

/** Testers that may take a FIRST test. */
export const firstTesters = (mode: AftMode): TesterId[] => (mode === 'dedicado' ? ['A'] : ['A', 'B']);

/**
 * Most modules on their first test the sockets may hold at once. With both testers doing first tests, one socket is
 * kept for a retest: if every socket held a failed first test waiting for the other tester, nothing could move.
 */
export const maxFirstTests = (mode: AftMode, sockets: number) => (mode === 'dedicado' ? sockets : 2 * sockets - 1);
