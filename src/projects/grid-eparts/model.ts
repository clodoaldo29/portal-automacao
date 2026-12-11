// Grid E-parts · Denso (DNAZ): numbers of the vertical warehouse (pure functions, no three.js).
//
// LOGIMAT with 52 trays of 4025 × 1323 mm and two access openings: the warehouse side (front, +z) stores the reels,
// the production side (rear, -z) takes them out to the SMD lines (Denso concept: both positions of the lift, reels
// standing). The trays carry blue boxes: 80% of the trays only KB-02 boxes (12 reels of 7″), 20% only KB-04 boxes
// (5 reels of 13″ or 15″); never both on one tray.
// Sources (project folder "DENSO - PROJETO"): base 4616 × 4570 mm, opening 1093 mm and 844 mm from the tray to the
// top ("Estudo das bandejas"), camera 675 mm over the tray ("Automação câmera"; the client asked for two fixed cameras per opening;
// the test at Denso placed them 1.5 m from the side walls, crossed, with the ZLKC VM0828MP10 lens), 185 mm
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
 * side by side along x, so the depth must take the reel diameter. KB-02: the 280 mm side along x (the row of 7″ reels),
 * 235 mm in depth, as on the photo of the installed machine; KB-04: 473 mm in depth for the 13″/15″ reels. On the tray
 * the boxes stand side by side from the front edge, the spare depth at the back: KB-02 14 × 4 (photo; a fifth row would
 * fit), KB-04 14 × 2. Box weights (kg) are estimates.
 */
export const BOX: Record<Kind, { name: string; w: number; d: number; h: number; kg: number; reels: number }> = {
  small: { name: 'KB-02', w: 0.28, d: 0.235, h: 0.095, kg: 0.3, reels: 12 },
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
  // KB-02: 4 rows as on the photo of the installed machine (5 would fit in the 1323 mm)
  rows: { small: Math.min(4, fit(TRAY.d, BOX.small.d)), large: fit(TRAY.d, BOX.large.d) },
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
/** Inner side walls of the access bay, measured from the centre of the tray. */
export const BAY_X = TRAY.w / 2 + 0.11;
/** Lens of the cameras (ZLKC VM0828MP10 datasheet): 8 mm, F2.8–16, 10 MP, 2/3″; angle of view on 2/3″, in degrees. */
export const LENS = { model: 'ZLKC VM0828MP10', focal: 8, sensor: '2/3″', hfov: 58.5, vfov: 45.5, distortion: -0.81 };
/**
 * Cameras of an opening, as in the test at Denso: inside the bay, 675 mm over the product (860 mm over the tray) and
 * 1.5 m from each inner side wall, crossed: the right camera watches the left half of the tray and the left camera
 * the right half. Aim (degrees): 37° down and 8° turned towards the boxes, the best cover of the half with this lens
 * (see cameraCover); landscape image, the length of the tray going up the picture, as on the test image.
 */
export const CAMERA = { overTray: 0.675, fromWall: 1.5, pitch: 37, yaw: 8 };
/** Camera height over the tray and distance from the centre of the tray, along its width. */
export const CAM_H = TRAY.product + CAMERA.overTray;
export const CAM_X = BAY_X - CAMERA.fromWall;
/** Camera distance from the machine centre, along the depth (the tray at the opening is at ACCESS_Z). */
export const CAM_Z = COL_Z + 0.25;

/** Box pitch on the tray: the boxes stand side by side, 1 mm apart. */
export const boxPitch = (k: Kind) => ({ w: BOX[k].w + 0.001, d: BOX[k].d + 0.001 });
/** Box centre in tray coordinates: centred along the width (x), pushed to the front edge (+z), the spare depth at the back. */
export function boxXZ(l: Layout, k: Kind, c: number, r: number) {
  const p = boxPitch(k);
  return { x: -l.cols[k] * p.w / 2 + (c + 0.5) * p.w, z: TRAY.d / 2 - 0.004 - l.rows[k] * p.d + (r + 0.5) * p.d };
}

export type V3 = [number, number, number];
/** Camera that watches a box at x (tray coordinates): the one on the other side of the centre (+1: the camera at +x). */
export const cameraFor = (x: number): 1 | -1 => (x < 0 ? 1 : -1);
/**
 * Camera at sx (+1 or -1) of the opening on side (+1 front, -1 rear), in tray coordinates (y up from the tray). The
 * boxes are not mirrored between the sides, so the aim towards the boxes (+z) is the same on both.
 */
export function cameraPose(sx: 1 | -1, side: 1 | -1) {
  const p = (CAMERA.pitch * Math.PI) / 180, y = (CAMERA.yaw * Math.PI) / 180;
  const pos: V3 = [sx * CAM_X, CAM_H, side * (CAM_Z - ACCESS_Z)];
  const dir: V3 = [-sx * Math.cos(p) * Math.cos(y), -Math.sin(p), Math.cos(p) * Math.sin(y)];
  // image axes: right = dir × up, up = right × dir
  const n = Math.hypot(dir[2], dir[0]);
  const right: V3 = [-dir[2] / n, 0, dir[0] / n];
  const up: V3 = [right[1] * dir[2] - right[2] * dir[1], right[2] * dir[0] - right[0] * dir[2], right[0] * dir[1] - right[1] * dir[0]];
  return { pos, dir, right, up };
}
export type CameraPose = ReturnType<typeof cameraPose>;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Point on the image of a camera: [-1…1 left to right, -1…1 bottom to top]; null behind the camera. */
export function project(c: CameraPose, pt: V3): [number, number] | null {
  const q: V3 = [pt[0] - c.pos[0], pt[1] - c.pos[1], pt[2] - c.pos[2]];
  const d = dot(q, c.dir);
  if (d <= 1e-6) return null;
  const th = Math.tan((LENS.hfov * Math.PI) / 360), tv = Math.tan((LENS.vfov * Math.PI) / 360);
  return [dot(q, c.right) / d / th, dot(q, c.up) / d / tv];
}
const inside = (p: [number, number] | null) => !!p && Math.abs(p[0]) <= 1 && Math.abs(p[1]) <= 1;

/**
 * How the cameras of an opening see the boxes of a tray: each box is watched by the camera across the centre. center:
 * the middle of the box opening is on the image (where the hand goes in); full: the whole opening is.
 */
export function cameraCover(l: Layout, k: Kind, side: 1 | -1) {
  let boxes = 0, full = 0, center = 0;
  for (let c = 0; c < l.cols[k]; c++) for (let r = 0; r < l.rows[k]; r++) {
    const b = boxXZ(l, k, c, r), cam = cameraPose(cameraFor(b.x), side), h = BOX[k].h;
    boxes++;
    if (inside(project(cam, [b.x, h, b.z]))) center++;
    const corners: V3[] = [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, e]) => [b.x + (a * BOX[k].w) / 2, h, b.z + (e * BOX[k].d) / 2]);
    if (corners.every(q => inside(project(cam, q)))) full++;
  }
  return { boxes, full, center };
}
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
