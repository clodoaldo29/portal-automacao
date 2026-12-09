// Grid E-parts · Denso (DNAZ): numbers of the vertical warehouse (pure functions, no three.js).
//
// Sources (project folder "DENSO - PROJETO"): pre-kickoff, "Comparativo Proposta 1 × Proposta 2", "Posição de
// armazenagem e peso", "Operação e Funcionamento do Sistema", R&D "Vertical Warehouse". Recommended layout:
// Proposta 1, hives (colmeias) on every tray: small reels Ø177 × 12 mm standing, 21 × 4 cells × 18 reels; large reels
// Ø330–380 × 30 mm lying, 10 × 2 cells × 4 reels. 30 trays for small reels, 22 for large ones.
// PROVISIONAL: machine footprint, lift speed and handling times are typical values, to be confirmed with SSI Schäfer.

/** LOGIMAT tray: usable 4025 × 1323 mm (tray depth of the machine bought), 180 mm high, 400 kg. */
export const TRAY = { w: 4.025, d: 1.323, h: 0.18, maxKg: 400 };
/** Machine: 7.95 m high, one access opening. Footprint estimated: a front and a rear tray column with the lift shaft
 *  between them, each one tray deep (3 × 1323 mm plus the frame). */
export const MACHINE = { w: 4.65, d: 4.4, h: 7.95 };
/** Electronics warehouse today: 130 shelves in 31.45 × 14.66 m (R&D "Vertical Warehouse"). */
export const TODAY = { shelves: 130, small: 9889, large: 1360, area: 31.45 * 14.66 };
/** Reels the operation needs to store ("Posição de armazenagem e peso"). */
export const NEED = { small: 45020, large: 8620 };

export type Kind = 'small' | 'large';

export interface Layout {
  trays: Record<Kind, number>;
  /** Cells across the tray width (x) and depth (z), and reels per cell. */
  cols: Record<Kind, number>;
  rows: Record<Kind, number>;
  perCell: Record<Kind, number>;
  /** Average reel weight and the hive (divider) weight per tray, kg. */
  reelKg: Record<Kind, number>;
  hiveKg: Record<Kind, number>;
}

export const PROPOSTA_1: Layout = {
  trays: { small: 30, large: 22 },
  cols: { small: 21, large: 10 },
  rows: { small: 4, large: 2 },
  perCell: { small: 18, large: 4 },
  reelKg: { small: 0.5, large: 2 },
  hiveKg: { small: 87.37, large: 68.82 },
};

export const cellsPerTray = (l: Layout, k: Kind) => l.cols[k] * l.rows[k];
export const reelsPerTray = (l: Layout, k: Kind) => cellsPerTray(l, k) * l.perCell[k];
export const capacity = (l: Layout, k: Kind) => reelsPerTray(l, k) * l.trays[k];
/** Share of the need that fits (1 = all of it). */
export const coverage = (l: Layout, k: Kind) => capacity(l, k) / NEED[k];
/** Weight of a full tray: reels + hive, kg (the tray itself is not counted in the 400 kg payload). */
export const fullTrayKg = (l: Layout, k: Kind) => reelsPerTray(l, k) * l.reelKg[k] + l.hiveKg[k];
/** Reels a tray may hold within its payload. */
export const reelsWithinPayload = (l: Layout, k: Kind) => Math.max(0, Math.floor((TRAY.maxKg - l.hiveKg[k]) / l.reelKg[k]));
/** Capacity when every tray is limited to its payload. */
export const capacityByWeight = (l: Layout, k: Kind) => Math.min(reelsPerTray(l, k), reelsWithinPayload(l, k)) * l.trays[k];

/** Lift travel time (s) over dy metres: trapezoidal profile with the given top speed and acceleration. */
export function liftTime(dy: number, speed: number, accel = 1.5): number {
  const d = Math.abs(dy);
  if (d < 1e-6) return 0;
  const dAcc = (speed * speed) / accel; // distance to reach top speed and stop again
  return d <= dAcc ? 2 * Math.sqrt(d / accel) : d / speed + speed / accel;
}
