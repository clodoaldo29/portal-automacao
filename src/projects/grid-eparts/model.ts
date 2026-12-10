// Grid E-parts · Denso (DNAZ): numbers of the vertical warehouse (pure functions, no three.js).
//
// LOGIMAT with 52 trays of 4025 × 1323 mm and two access openings: the warehouse side (front, +z) stores the reels,
// the production side (rear, -z) takes them out to the SMD lines (Denso concept: both positions of the lift, reels
// standing). The trays carry blue boxes: 80% of the trays only KB-02 boxes (12 reels of 7″), 20% only KB-04 boxes
// (5 reels of 13″ or 15″); never both on one tray.
// Sources (project folder "DENSO - PROJETO"): base 4616 × 4570 mm, opening 1093 mm and 844 mm from the tray to the
// top ("Estudo das bandejas"), camera 675 mm over the tray ("Automação câmera"; the client asked for two fixed cameras per opening), 185 mm
// per tray, reel diameters ("Pontos críticos"), reel weights ("Dimensionamento"), need ("Posição e peso"), the
// box drawing and the photos of the installed machine.
// Box sizes measured on the client's KB-02 and KB-04 (sketch and photos). PROVISIONAL: lift speed and handling times.

/** LOGIMAT tray: usable 4025 × 1323 mm, 400 kg payload, 185 mm product height. */
export const TRAY = { w: 4.025, d: 1.323, maxKg: 400, product: 0.185 };
/** Machine: base 4616 × 4570 mm, 7.95 m high; a front and a rear tray column with the lift between them. */
export const MACHINE = { w: 4.616, d: 4.57, h: 7.95 };
/** Electronics warehouse today: 130 shelves in 31.45 × 14.66 m (R&D "Vertical Warehouse"). */
export const TODAY = { shelves: 130, small: 9889, large: 1360, area: 31.45 * 14.66 };
/** Reels the operation needs to store ("Posição de armazenagem e peso"). */
export const NEED = { small: 45020, large: 8620 };
export const TRAYS_TOTAL = 52;

export type Kind = 'small' | 'large';
export const KINDS: Kind[] = ['small', 'large'];

/**
 * Denso boxes on the trays (outer size, m, measured on the client's boxes): KB-02 280 × 235 × 95 mm, KB-04
 * 473 × 280 × 175 mm. x runs along the tray width (the reel axis), z along its depth: the reels stand on their edge,
 * so the depth must take the reel diameter (KB-04: 473 mm for the 13″/15″ reels, the 280 mm side along x). On the
 * tray the boxes stand side by side from the front edge, the spare depth at the back: KB-02 17 × 4, KB-04 14 × 2.
 */
export const BOX: Record<Kind, { name: string; w: number; d: number; h: number; kg: number; reels: number }> = {
  small: { name: 'KB-02', w: 0.235, d: 0.28, h: 0.095, kg: 0.3, reels: 12 },
  large: { name: 'KB-04', w: 0.28, d: 0.473, h: 0.175, kg: 0.6, reels: 5 },
};
/** Colour of the Denso boxes: light blue polypropylene. */
export const BOX_COLOR = 0x7fbbe8;
/** Reels: 7″ (Ø180) and 13″ (Ø330; 15″ is Ø374), average weight. */
export const REEL: Record<Kind, { d: number; kg: number; label: string }> = {
  small: { d: 0.18, kg: 0.3, label: '7″' },
  large: { d: 0.33, kg: 2.2, label: '13″ / 15″' },
};

export interface Layout {
  trays: Record<Kind, number>;
  /** Boxes across the tray width (x) and depth (z), and reels per box. */
  cols: Record<Kind, number>;
  rows: Record<Kind, number>;
  perBox: Record<Kind, number>;
}

/** Small and large trays from the share of small ones (80%): 42 and 10 of 52. */
export function splitTrays(total = TRAYS_TOTAL, smallShare = 0.8): Record<Kind, number> {
  const small = Math.round(total * smallShare);
  return { small, large: total - small };
}
const fit = (len: number, box: number) => Math.floor(len / box + 1e-6);

export const LAYOUT: Layout = {
  trays: splitTrays(),
  cols: { small: fit(TRAY.w, BOX.small.w), large: fit(TRAY.w, BOX.large.w) },
  rows: { small: fit(TRAY.d, BOX.small.d), large: fit(TRAY.d, BOX.large.d) },
  perBox: { small: BOX.small.reels, large: BOX.large.reels },
};

export const boxesPerTray = (l: Layout, k: Kind) => l.cols[k] * l.rows[k];
export const reelsPerTray = (l: Layout, k: Kind) => boxesPerTray(l, k) * l.perBox[k];
export const capacity = (l: Layout, k: Kind) => reelsPerTray(l, k) * l.trays[k];
/** Share of the need that fits (1 = all of it). */
export const coverage = (l: Layout, k: Kind) => capacity(l, k) / NEED[k];
/** Load of a full tray: reels + boxes, kg (the tray itself is not part of the payload). */
export const fullTrayKg = (l: Layout, k: Kind) => reelsPerTray(l, k) * REEL[k].kg + boxesPerTray(l, k) * BOX[k].kg;
/** Reels a tray may hold within its payload. */
export const reelsWithinPayload = (l: Layout, k: Kind) => Math.max(0, Math.floor((TRAY.maxKg - boxesPerTray(l, k) * BOX[k].kg) / REEL[k].kg));
/** Capacity when every tray is limited to its payload. */
export const capacityByWeight = (l: Layout, k: Kind) => Math.min(reelsPerTray(l, k), reelsWithinPayload(l, k)) * l.trays[k];

// ---------- tray positions in the machine ----------
/** Tray column centres (rear at -COL_Z, front at +COL_Z); the lift runs between them. */
export const COL_Z = TRAY.d + 0.05;
/** Tray at an opening: it comes all the way out, its front edge 20 mm from the face of the machine. */
export const ACCESS_Z = MACHINE.d / 2 - TRAY.d / 2 - 0.02;
/**
 * Access openings (both sides at the same height): tray base at y, window from y0 to y1 with the dark housing
 * hanging from the top; 844 mm from the tray to the housing, 1093 mm of clear opening.
 */
export const OPEN = { y: 0.9, y0: 0.86, y1: 2.12, hoodH: 0.17 };
/** Each camera: 675 mm over the tray (CA-LHR8 lens, about 820 × 800 mm of view tilted 20°). */
export const CAMERA = { overTray: 0.675 };
/** Height one stored tray takes: 7″ reels standing (185 mm product height), 13″/15″ reels standing. */
export const PITCH: Record<Kind, number> = { small: 0.19, large: 0.4 };
/** Storage zones of each column: under the opening and above it, up to the top of the machine. */
export const ZONES = { lower: [0.17, OPEN.y0], upper: [2.15, 7.7] } as const;

export interface Slot { kind: Kind; y: number; z: number }

/**
 * Place the trays in the columns: large trays first (rear column, above the opening), then the small ones, filling
 * rear-upper, front-upper, rear-lower and front-lower. Throws when they do not fit.
 */
export function allocateSlots(l: Layout): Slot[] {
  const zones = [
    { z: -COL_Z, a: ZONES.upper[0], b: ZONES.upper[1] },
    { z: COL_Z, a: ZONES.upper[0], b: ZONES.upper[1] },
    { z: -COL_Z, a: ZONES.lower[0], b: ZONES.lower[1] },
    { z: COL_Z, a: ZONES.lower[0], b: ZONES.lower[1] },
  ];
  const left = { ...l.trays };
  const out: Slot[] = [];
  for (const zn of zones) {
    let y = zn.a;
    for (const k of ['large', 'small'] as Kind[]) {
      while (left[k] > 0 && y + PITCH[k] <= zn.b + 1e-9) {
        out.push({ kind: k, y: Math.round(y * 1000) / 1000, z: zn.z });
        y += PITCH[k];
        left[k]--;
      }
    }
  }
  if (left.small || left.large) throw new Error(`bandejas sem lugar: ${left.small} P, ${left.large} G`);
  return out;
}

/** Lift travel time (s) over dy metres: trapezoidal profile with the given top speed and acceleration. */
export function liftTime(dy: number, speed: number, accel = 1.5): number {
  const d = Math.abs(dy);
  if (d < 1e-6) return 0;
  const dAcc = (speed * speed) / accel; // distance to reach top speed and stop again
  return d <= dAcc ? 2 * Math.sqrt(d / accel) : d / speed + speed / accel;
}
