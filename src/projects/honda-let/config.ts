// Honda LET · overhead transporter of the LET consoles on assembly line 6 (MDE T-D1102-98-9999-P00Y21-EA).
// Every measure here comes from the MDE unless marked "estimativa" (to be confirmed with Honda).
// World: the assembly line runs along X, the motorcycles move toward −X (the "avanço" of figure B); +Z is the
// operators' side. Lengths in metres, times in seconds.

/** Assembly line (MDE item C.a, G.1): pitch 2380 mm, tact 19 to 100 s. */
export const LINE = {
  pitch: 2.38,
  tactMin: 19,
  tactMax: 100,
  /** Top of the slat conveyor the motorcycles stand on (estimativa: not in the MDE). */
  top: 0.32,
  /** Width of the slat conveyor (estimativa). */
  width: 1.0,
  /** Conveyor drawn from x0 to x1 (the line is longer; this is the stretch under the transporter). */
  x0: 9.5,
  x1: -9.5,
  /** Daily regime of the MDE section F: 17 h a day, 230 days a year. */
  hoursPerDay: 17,
  daysPerYear: 230,
};

/** Overhead oval monorail (MDE items 24, 38–40, section F and figure B). */
export const OVAL = {
  /** Straight stretch of each side (item 24 and figure B: 8 m). */
  straight: 8.0,
  /** Distance between the two straights (item 39: 500 mm), so the curves have a 250 mm radius. */
  width: 0.5,
  /** Useful travel of the consoles while following the motorcycle (item 38: 6000 mm). */
  useful: 6.0,
  /** Floor to the bottom of the console (item 40: 2100 mm). */
  consoleBottom: 2.1,
  /** Lift of the console at the end of the process (figure A: "subida do box"; estimativa). */
  lift: 0.25,
  /** Rail height (axis of the rail profile; estimativa from the console and trolley heights). */
  railY: 3.12,
  /** Advance straight over the motorcycles (z = 0); the return straight is on the far side (−Z). */
  zAdvance: 0,
  /** Number of motorised trolleys (item 26). */
  boxes: 6,
  /** Trolley + console length along the rail (estimativa) and the smallest gap kept between two of them. */
  boxLen: 0.5,
  minGap: 0.3,
};
export const R_CURVE = OVAL.width / 2;
export const Z_RETURN = OVAL.zAdvance - OVAL.width;
/** Centre of the oval along X: the straights go from −straight/2 to +straight/2. */
export const X_END = OVAL.straight / 2;

/** Times and speeds of the cycle (MDE figure B and its "memória de cálculo"). */
export const CYCLE = {
  /** LET process (connected), figure B: 13,56 + 17,96 + 11,47 = 42,99 s. */
  test: 42.99,
  /** Return speed of the memória de cálculo: 400 mm/s. */
  returnSpeed: 0.4,
  /** Speed on the two 250 mm curves (estimativa: a trolley does not take a 250 mm radius at full speed). */
  curveSpeed: 0.2,
  /** Console up at the end and down at the start (estimativa). */
  liftTime: 3,
  /** Inside the 42,99 s: the operator pulls the cables and connects (the box already follows), estimativa. */
  connect: 4,
  /** Inside the 42,99 s: the LET signals the end, the operator disconnects and puts the cables back, estimativa. */
  disconnect: 4,
  /** Cycle total of figure B: 42,99 s connected + 12,90 s return = 55,89 s. */
  mdeReturn: 12.9,
  mdeTotal: 55.89,
  /** Distances of figure B, mm: 1627 + 2155 + 1376 = 5158. */
  mdeAdvance: 5.158,
};

/** Line speed for a tact (m/s): one pitch per tact. 19 s → 125,3 mm/s, as in the MDE text. */
export const lineSpeed = (tact: number) => LINE.pitch / tact;

/** Perimeter of the oval: two straights and two half circles. */
export const ovalLength = () => 2 * OVAL.straight + 2 * Math.PI * R_CURVE;

/** Parameters a user can change on the page (the defaults are the MDE values and the estimates above). */
export interface LetParams {
  tact: number;
  /** Connected time per motorcycle (figure B: 42,99 s, connection and disconnection included). */
  test: number;
  returnSpeed: number;
  curveSpeed: number;
  liftTime: number;
  /** Boxes on the rail (the others are off at the set-up station). */
  boxes: number;
}
export const DEFAULT_PARAMS: LetParams = { tact: 19, test: CYCLE.test, returnSpeed: CYCLE.returnSpeed, curveSpeed: CYCLE.curveSpeed, liftTime: CYCLE.liftTime, boxes: OVAL.boxes };
const withTact = (tact: number): LetParams => ({ ...DEFAULT_PARAMS, tact });

/** Distance the console travels connected to the motorcycle. */
export const processDistance = (tact: number, test = CYCLE.test) => lineSpeed(tact) * test;

/** What is left of the useful travel when the process ends: how late the operator may still disconnect. */
export function endMargin(tact: number, test = CYCLE.test) {
  const d = OVAL.useful - processDistance(tact, test);
  return { metres: d, seconds: d / lineSpeed(tact) };
}

/**
 * Real way back on the oval, from where the process ends to the start position: the rest of the advance straight,
 * the first curve, the return straight and the second curve (the figure B counts only 5158 mm).
 */
export function returnPath(p: LetParams) {
  const curves = 2 * Math.PI * R_CURVE;
  const straights = ovalLength() - curves - processDistance(p.tact, p.test);
  return { metres: straights + curves, seconds: straights / p.returnSpeed + curves / p.curveSpeed };
}

/** Full cycle of one console (connected, up, back, down) and how many must circulate so one is ready every tact. */
export function cycleOf(p: LetParams | number) {
  const q = typeof p === 'number' ? withTact(p) : p;
  const back = returnPath(q);
  const total = q.test + q.liftTime + back.seconds + q.liftTime;
  return { total, back, need: Math.ceil(total / q.tact), connectedMax: Math.ceil(q.test / q.tact) };
}

/** Motorcycles per hour and per day at a tact. */
export const perHour = (tact: number) => 3600 / tact;
export const perDay = (tact: number) => perHour(tact) * LINE.hoursPerDay;

/**
 * Generic motorcycles (no real model is copied): the MDE lists K3H, K1S, K99, OFF160, GB350 and GB500,
 * from 150 cc street bikes to 500 cc classic ones. Sizes are estimates.
 */
export const MOTOS = [
  { id: 'street', label: 'Street 150–160 cc', wheelbase: 1.3, wheel: 0.3, color: 0xc8202a },
  { id: 'trail', label: 'Trail 160 cc', wheelbase: 1.36, wheel: 0.33, color: 0xe8e8e8 },
  { id: 'classic', label: 'Clássica 350–500 cc', wheelbase: 1.44, wheel: 0.33, color: 0x1d3c63 },
] as const;
export type MotoKind = (typeof MOTOS)[number]['id'];

/** Honda colours of the MDE (Munsell to sRGB, approximate). */
export const COLORS = {
  /** Fixed parts, Verde Nilo 10GY 6/6. */
  fixed: 0x4c7d48,
  /** Electrical panel, Verde segurança 10GY 6/6 as in the figures (brighter green). */
  panel: 0x1f9a3e,
  /** Guards, amarelo segurança 5Y 8/12. */
  guard: 0xf2cf1d,
  /** Moving parts, laranja segurança 2.5YR 6/14. */
  moving: 0xef6c23,
  /** Charging cabinet, RAL 7004. */
  cabinet: 0x9b9b9b,
};
