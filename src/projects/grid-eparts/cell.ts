// Grid E-parts · Denso (DNAZ): vertical warehouse for the SMD reels of the electronics stock. REAL SCALE (metres).
//
// One LOGIMAT (7.95 m, 52 trays of 4025 × 1323 mm) with a front and a rear tray column and the lift between them,
// and two access openings: the warehouse side (front, +z) stores reels, the production side (rear, -z) takes them
// out to the SMD lines. One lift serves both: while an operator works on a tray, it returns the other side's tray
// and brings the next one. Every order follows the checks of the project: the WMS (Athina) publishes it, the
// Conecthus gateway turns it into a WAMAS telegram, the LOGIMAT brings the tray (the touch screen shows the box and
// the light bar marks it), the operator scans each reel with the handheld (on the way in and on the way out of the
// machine), two fixed cameras over each opening (four in all) follow the operator's hand into the box and compare it
// with the scanned position (double check), and the confirmation (SDACK) closes the order.
//
// Trays carry blue boxes: small boxes (small reels) on 80% of the trays, large boxes on the other 20%.
// Axes: x along the tray width, z from the production side (-z) to the warehouse side (+z), y up.
// PROVISIONAL: footprint, boxes and reels per box, lift speed and handling times (see model.ts).
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createAndons, type Andon } from '../../sim/andon';
import { createRng } from '../../sim/des';
import { at, box, canvasTex, cyl, glow, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { mergeStatic } from '../../sim/merge';
import { clamp, ease } from '../../sim/math';
import { ACCESS_Z, BAY_X, BOX, BOX_COLOR, CAM_H, CAM_X, COL_Z, LAYOUT, LENS, MACHINE, OPEN, REEL, TRAY, ZONES, allocateSlots, boxPitch, boxesCentreZ, boxXZ as trayBoxXZ, boxesPerTray, cameraFor, cameraPose, liftTime, type Kind, type Layout } from './model';

// ---------- layout ----------
const HW = MACHINE.w / 2, HD = MACHINE.d / 2;
const BASE_T = 0.012;
const WIN_W = 4.2;
/** Roller door of the access bay: time to open or close (s). PROVISIONAL. */
const DOOR_S = 0.8;
/** Height of the QR label on the reel face, as a share of the diameter. */
const QR_Y = 0.3;
/** Operator: hip and shoulder heights (m, the shoulder from the hip), arm segments; cart beside, at the left. */
/** Step towards the opening and the deepest lean: the torso then stays clear of the sill and its light bar. */
const STEP_IN = 0.1, MAX_LEAN = 0.6;
const HIP = 0.85, SHOULDER_Y = 0.55, ARM = { l1: 0.31, l2: 0.3 }, CART = { x: 0.8, z: 0, slot: 0.1 };
/** Operator line in front of each opening; two fixed cameras per opening inside the bay, crossed (see CAMERA in model.ts). */
const OP_D = HD + 0.42, CAM = { y: OPEN.y + CAM_H };
/** Colours of the two cameras of an opening (field of view): the one at -x and the one at +x. */
const CAM_COLOR: Record<1 | -1, number> = { [-1]: 0xf59e0b, 1: 0x38bdf8 } as Record<1 | -1, number>;
/** Infrastructure row (control panel, UPS, batteries, transformer) and the air conditioning, right of the machine. */
export const INFRA_X = HW + 1.4, HVAC_X = HW + 3.0;

export type Side = 1 | -1;
/** Warehouse side (front) stores, production side (rear) takes out. */
export const SIDE_NAME: Record<Side, string> = { 1: 'Armazém', [-1]: 'Linha' } as Record<Side, string>;

export interface GridParams {
  /** Lift top speed (m/s) and time to pull or push a tray between the lift and a column or opening (s). */
  liftSpeed: number;
  extractS: number;
  /** Operator time to take or put one reel, to scan it with the handheld, and the camera check (s). */
  pickS: number;
  scanS: number;
  visionS: number;
  /** Small reels per order (large reels: one per order). */
  reels: number;
  /** Target orders per hour, both sides together (OEE performance). */
  target: number;
  /** Simulate wrong boxes: the operator uses the box next to the right one. */
  wrongPick: boolean;
  /** Trays the orders call: only KB-02 trays, only KB-04 trays, or both (84% of the orders for 7″ reels). */
  trays: TrayChoice;
}
export type TrayChoice = 'pequenas' | 'grandes' | 'ambas';
export const DEFAULT_GRID: GridParams = { liftSpeed: 1.0, extractS: 5, pickS: 5, scanS: 2, visionS: 1, reels: 2, target: 90, wrongPick: false, trays: 'ambas' };
export const WRONG_RATE = 0.12;
/** Share of orders for small reels (small reels are 84% of the reels the operation stores). */
const SMALL_SHARE = 0.84;

export type StepId = 'wms' | 'gateway' | 'wamas' | 'logimat' | 'operador' | 'bipagem' | 'visao' | 'sdack';
export const STEPS: { id: StepId; label: string }[] = [
  { id: 'wms', label: 'WMS (Athina) publica a ordem' },
  { id: 'gateway', label: 'Gateway Conecthus → WAMAS' },
  { id: 'wamas', label: 'WAMAS chama a bandeja' },
  { id: 'logimat', label: 'LOGIMAT traz a bandeja' },
  { id: 'operador', label: 'Operador na caixa indicada' },
  { id: 'bipagem', label: 'Bipagem do carretel (coletor)' },
  { id: 'visao', label: 'Visão confere a mão na caixa' },
  { id: 'sdack', label: 'Confirmação SDACK · saldo' },
];

export interface Order { id: number; side: Side; type: 'retirada' | 'abastecimento'; tray: number; box: number; n: number; wrong: boolean; step: StepId }
export interface LogLine { id: number; text: string; ok: boolean }

export interface SideStats { orders: number; reels: number; opT: number; accessSum: number; accessN: number }
export interface GridStats {
  t: number; orders: number; reels: number; scans: number; checks: number; ng: number;
  liftT: number; visionT: number; side: Record<Side, SideStats>;
}
const newSide = (): SideStats => ({ orders: 0, reels: 0, opT: 0, accessSum: 0, accessN: 0 });
const newStats = (): GridStats => ({ t: 0, orders: 0, reels: 0, scans: 0, checks: 0, ng: 0, liftT: 0, visionT: 0, side: { 1: newSide(), [-1]: newSide() } as Record<Side, SideStats> });
export const ordersPerHour = (s: GridStats) => (s.t > 180 && s.orders >= 3 ? (s.orders / s.t) * 3600 : null);
export const meanAccess = (s: GridStats) => {
  const n = s.side[1].accessN + s.side[-1].accessN;
  return n ? (s.side[1].accessSum + s.side[-1].accessSum) / n : null;
};

interface Tray {
  id: number; kind: Kind; slotY: number; slotZ: number; name: string; busy: boolean;
  g: THREE.Group; reels: THREE.InstancedMesh; fill: number[];
  /** Detailed boxes (ribs, rim, red code) out of the store; plain walls while the tray sits in its slot, hidden by the cladding. */
  detail: THREE.Object3D[]; plain: THREE.Mesh;
}
interface Task { dur: number; start?: () => void; tick?: (u: number) => void; done?: () => void; busy?: 'lift' | 'op' | 'vision' }

/** Sequential task list advanced in simulated time; several run side by side (the lift, each operator). */
/** QR-code-like label: three finder squares and a random module pattern. */
function qrTexture() {
  const c = document.createElement('canvas'), n = 21, px = 6;
  c.width = c.height = n * px + 2 * px;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  const rng = createRng(7);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (rng() < 0.45) g.fillRect(px + x * px, px + y * px, px, px);
  for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    g.fillStyle = '#fff'; g.fillRect(px + (fx - 1) * px, px + (fy - 1) * px, 9 * px, 9 * px);
    g.fillStyle = '#000'; g.fillRect(px + fx * px, px + fy * px, 7 * px, 7 * px);
    g.fillStyle = '#fff'; g.fillRect(px + (fx + 1) * px, px + (fy + 1) * px, 5 * px, 5 * px);
    g.fillStyle = '#000'; g.fillRect(px + (fx + 2) * px, px + (fy + 2) * px, 3 * px, 3 * px);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  return t;
}

function runner() {
  const q: Task[] = [];
  let cur: Task | null = null, t = 0;
  return {
    q,
    get idle() { return !cur && !q.length; },
    /** Advance by dt; onIdle may queue more tasks. Returns the time spent per busy kind. */
    step(dt: number, onIdle: () => void, busy: (k: Task['busy'], s: number) => void) {
      let left = dt;
      for (let guard = 0; left > 1e-12 && guard < 200; guard++) {
        if (!cur) {
          if (!q.length) onIdle();
          if (!q.length) return;
          cur = q.shift()!;
          t = 0;
          cur.start?.();
          cur.tick?.(0);
        }
        const use = Math.min(left, cur.dur - t);
        t += use; left -= use;
        busy(cur.busy, use);
        if (cur.dur > 0) cur.tick?.(Math.min(1, t / cur.dur));
        if (t >= cur.dur - 1e-9) { const c = cur; cur = null; c.done?.(); }
      }
    },
  };
}

/** Reel edge (seen from the side) and face textures, in light tones: the instance colour gives the reel colour. */
function reelTextures() {
  const [ce, ge] = mk(8, 64);
  ge.fillStyle = '#ffffff'; ge.fillRect(0, 0, 8, 64);
  ge.fillStyle = '#3a3f46'; ge.fillRect(0, 10, 8, 44);
  const edge = canvasTex(ce);
  edge.wrapS = edge.wrapT = THREE.RepeatWrapping;
  const [cf, gf] = mk(128, 128);
  const c = (r: number, f: string) => { gf.fillStyle = f; gf.beginPath(); gf.arc(64, 64, r, 0, Math.PI * 2); gf.fill(); };
  c(64, '#ffffff'); c(58, '#eef0f2'); c(50, '#4a5058'); c(26, '#f4f5f6'); c(11, '#b9bec4'); c(5, '#3a3f46');
  gf.fillStyle = '#d6dade';
  for (let i = 0; i < 3; i++) { gf.save(); gf.translate(64, 64); gf.rotate((i * Math.PI * 2) / 3); gf.fillRect(-5, 13, 10, 13); gf.restore(); }
  gf.fillStyle = '#f2d230'; gf.fillRect(78, 30, 16, 10); // yellow traceability label
  return { edge, face: canvasTex(cf) };
}

/** Text panel on a canvas (WAMAS touch screen, Grid E-parts dashboard). */
function screen(w: number, h: number) {
  const [c, g] = mk(w, h);
  const tex = canvasTex(c);
  return { c, g, tex, mat: new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }) };
}

export function createGridCell(scene: THREE.Scene, M: Materials, font: string, layout: Layout = LAYOUT) {
  const params: GridParams = { ...DEFAULT_GRID };
  let stats = newStats();
  const rng = createRng(11);
  const andons = createAndons(M);
  const log: LogLine[] = [];

  const cream = std(0xefebe0, 0.08, 0.55), creamDark = std(0xdcd7c9, 0.1, 0.55), plinth = std(0x24272c, 0.2, 0.6);
  const galv = std(0xb9c0c6, 0.75, 0.35), boxBlue = std(new THREE.Color(BOX_COLOR).convertSRGBToLinear(), 0.0, 0.45), hood = std(0x1d2024, 0.2, 0.5);
  const railMat = std(0xa7afb7, 0.7, 0.35);

  // ---------- machine: frame, cladding (cut away to see inside), plinth and top ----------
  const machine = new THREE.Group();
  scene.add(machine);
  const statics = new THREE.Group();
  machine.add(statics);
  for (const sx of [-1, 1]) for (const z of [-HD + 0.05, 0, HD - 0.05]) statics.add(at(box(0.09, MACHINE.h, 0.09, creamDark), sx * (HW - 0.05), MACHINE.h / 2, z));
  statics.add(at(box(MACHINE.w, 0.16, MACHINE.d, plinth), 0, 0.08, 0));
  statics.add(at(box(MACHINE.w, 0.12, MACHINE.d, creamDark), 0, MACHINE.h - 0.06, 0));
  statics.add(at(box(1.2, 0.35, 0.6, M.dark), 0, MACHINE.h + 0.17, 0)); // lift drive
  // tray supports: one pair of rails per possible slot (every 25 mm grid would be too many to draw)
  const slots = allocateSlots(layout);
  for (const zc of [-COL_Z, COL_Z]) for (const sx of [-1, 1]) {
    // vertical rails of the columns; they stop under the floor of the access bay and start over its ceiling
    for (const [a, b] of [[ZONES.lower[0] - 0.05, OPEN.y - 0.05], [OPEN.y1 + 0.02, ZONES.upper[1] + 0.05]]) for (const dz of [-1, 1]) statics.add(at(box(0.05, b - a, 0.05, railMat), sx * (TRAY.w / 2 + 0.07), (a + b) / 2, zc + dz * (TRAY.d / 2 - 0.05)));
    for (const s of slots) if (s.z === zc) statics.add(at(box(0.05, 0.012, TRAY.d, railMat), sx * (TRAY.w / 2 + 0.045), s.y - 0.006, zc));
    statics.add(at(box(0.05, 0.012, TRAY.d, railMat), sx * (TRAY.w / 2 + 0.045), OPEN.y - 0.006, Math.sign(zc) * ACCESS_Z)); // opening rails
  }
  for (const sx of [-1, 1]) statics.add(at(box(0.12, MACHINE.h - 0.3, 0.16, M.aluDark), sx * (TRAY.w / 2 + 0.17), MACHINE.h / 2, 0)); // lift guides
  shadowify(statics);
  mergeStatic(statics);

  // cladding: the left side stays; the right side and the faces above the openings fade (cutaway)
  const cutMat = std(0xefebe0, 0.08, 0.55, { transparent: true, opacity: 0.1, depthWrite: false });
  const clad = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = at(box(w, h, d, mat), x, y, z);
    if (mat !== cutMat) shadowify(m);
    machine.add(m);
    return m;
  };
  // the cladding runs from the plinth (0.16 m) to the top plate (h - 0.12 m), with no gaps
  const CLAD_Y0 = 0.16, CLAD_Y1 = MACHINE.h - 0.12, TOP_Y = OPEN.y1 + 0.45;
  clad(0.03, CLAD_Y1 - CLAD_Y0, MACHINE.d, -HW, (CLAD_Y0 + CLAD_Y1) / 2, 0, cream);
  clad(0.03, CLAD_Y1 - CLAD_Y0, MACHINE.d, HW, (CLAD_Y0 + CLAD_Y1) / 2, 0, cutMat);
  const hoods: THREE.Object3D[] = [];
  for (const s of [1, -1] as Side[]) {
    const z = s * HD;
    clad(MACHINE.w, OPEN.y0 - CLAD_Y0, 0.03, 0, (OPEN.y0 + CLAD_Y0) / 2, z, cream);
    for (const k of [-1, 1]) clad(HW - WIN_W / 2, OPEN.y1 - OPEN.y0, 0.03, k * (WIN_W / 2 + (HW - WIN_W / 2) / 2), (OPEN.y0 + OPEN.y1) / 2, z, cream);
    clad(MACHINE.w, TOP_Y - OPEN.y1, 0.03, 0, (OPEN.y1 + TOP_Y) / 2, z, cream);
    clad(MACHINE.w, CLAD_Y1 - TOP_Y, 0.03, 0, (TOP_Y + CLAD_Y1) / 2, z, cutMat);
    // the dark housing at the top of the opening (as on the machine), the button strip above it
    const h = at(box(WIN_W, OPEN.hoodH, 0.36, hood), 0, OPEN.y1 - OPEN.hoodH / 2, z - s * 0.18);
    shadowify(h);
    machine.add(h);
    hoods.push(h);
    machine.add(at(box(0.5, 0.05, 0.01, M.dark), s * 1.4, OPEN.y1 + 0.1, z + s * 0.02));
    machine.add(at(cyl(0.022, 0.022, 0.02, M.red, 14), s * 1.4, OPEN.y1 + 0.1, z + s * 0.03).rotateX(Math.PI / 2));
    // window edge and the light bar at its sill
    machine.add(at(box(WIN_W + 0.04, 0.03, 0.05, creamDark), 0, OPEN.y0, z + s * 0.01));
  }

  // access bay: closed box around the tray at each opening (walls, floor, ceiling); from outside only that tray shows.
  // At the back a roller door, between the opening and the lift, opens only while the lift moves a tray in or out.
  // Hidden when looking inside (cutaway).
  const bayMat = std(0xe4e1d8, 0.05, 0.7), doorMat = std(0xc3c8ce, 0.5, 0.45);
  const inner = new THREE.Group();
  machine.add(inner);
  const BAY = { x: BAY_X, z1: HD - 0.02, z0: ACCESS_Z - TRAY.d / 2 - 0.025, y0: OPEN.y - 0.035, y1: OPEN.y1 + 0.005 };
  const doors = {} as Record<Side, THREE.Mesh>;
  for (const s of [1, -1] as Side[]) {
    const zc = s * (BAY.z0 + BAY.z1) / 2, dz = BAY.z1 - BAY.z0;
    for (const k of [-1, 1]) inner.add(at(box(0.02, BAY.y1 - BAY.y0, dz, bayMat), k * BAY.x, (BAY.y0 + BAY.y1) / 2, zc));
    inner.add(at(box(BAY.x * 2, 0.01, dz, bayMat), 0, BAY.y0, zc)); // floor, under the tray
    inner.add(at(box(BAY.x * 2, 0.01, dz, bayMat), 0, BAY.y1, zc)); // ceiling, under the upper trays
    // roller door: the slats hang from the top, so shrinking it in y rolls it up
    const g = new THREE.BoxGeometry(BAY.x * 2 - 0.02, BAY.y1 - BAY.y0, 0.02);
    g.translate(0, -(BAY.y1 - BAY.y0) / 2, 0);
    const door = new THREE.Mesh(g, doorMat);
    door.position.set(0, BAY.y1, s * BAY.z0);
    for (let y = 0.08; y < BAY.y1 - BAY.y0; y += 0.08) door.add(at(box(BAY.x * 2 - 0.02, 0.004, 0.024, M.aluDark), 0, -y, 0));
    inner.add(door);
    doors[s] = door;
  }
  const setDoor = (s: Side, open: number) => { doors[s].scale.y = Math.max(0.02, 1 - open); };

  // ---------- trays with boxes and reels ----------
  const tex = reelTextures();
  const reelFace = std(0xffffff, 0.05, 0.4, { map: tex.face });
  /** Edge stripes: one per reel of a full box. */
  const sideMat = (n: number) => { const m = tex.edge.clone(); m.needsUpdate = true; m.repeat.set(1, n); return std(0xffffff, 0.05, 0.45, { map: m }); };
  const reelMats = { small: [sideMat(layout.perBox.small), reelFace, reelFace], large: [sideMat(layout.perBox.large), reelFace, reelFace] };
  const oneReel = [sideMat(1), reelFace, reelFace];
  /** Box pitch on the tray (the boxes themselves are BOX[k].w × BOX[k].d). */
  /** Box pitch: the boxes stand side by side (1 mm apart), centred along the width and pushed to the front (+z) edge, the spare depth at the back. */
  const boxW = (k: Kind) => boxPitch(k).w, boxD = (k: Kind) => boxPitch(k).d;
  const boxXZ = (k: Kind, c: number, r: number) => trayBoxXZ(layout, k, c, r);
  const reelD = { small: REEL.small.d, large: REEL.large.d };
  /** Space one reel takes along the box (the row of a full box fills it). */
  const reelT = { small: (BOX.small.w - 0.024) / layout.perBox.small, large: (BOX.large.w - 0.024) / layout.perBox.large };
  const boxH = { small: BOX.small.h, large: BOX.large.h };
  // reels stand on their edge, axis along x (faces to the side), side by side in the box
  const reelGeo = (d: number) => new THREE.CylinderGeometry(d / 2, d / 2, 1, 24, 1).rotateZ(Math.PI / 2);
  const geo = { small: reelGeo(reelD.small), large: reelGeo(reelD.large) };
  /**
   * Denso folding box (KB-02 / KB-04): thin walls, a rim around the top, a band around the foot, corner posts and
   * vertical ribs on the outside, as on the client's boxes. Everything stays within the outer size BOX[k].
   */
  function boxesGeo(k: Kind) {
    const parts: THREE.BufferGeometry[] = [];
    const w = BOX[k].w, d = BOX[k].d, h = boxH[k], t = 0.004, o = 0.006, y0 = BASE_T;
    const rimH = 0.012, footH = Math.min(0.03, h * 0.28), post = 0.018;
    const add = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => parts.push(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z));
    for (let c = 0; c < layout.cols[k]; c++) for (let r = 0; r < layout.rows[k]; r++) {
      const { x, z } = boxXZ(k, c, r);
      const iw = w - 2 * o, id = d - 2 * o; // walls sit inside the rim and the foot band
      add(iw, t, id, x, y0 + t / 2, z);
      for (const s of [-1, 1]) {
        add(t, h, id, x + s * (iw / 2 - t / 2), y0 + h / 2, z);
        add(iw, h, t, x, y0 + h / 2, z + s * (id / 2 - t / 2));
        // rim and foot band, out to the full outer size
        add(o, rimH, d, x + s * (w / 2 - o / 2), y0 + h - rimH / 2, z);
        add(w - 2 * o, rimH, o, x, y0 + h - rimH / 2, z + s * (d / 2 - o / 2));
        add(o * 0.7, footH, d - 2 * post, x + s * (w / 2 - o * 0.35), y0 + footH / 2, z);
        add(w - 2 * post, footH, o * 0.7, x, y0 + footH / 2, z + s * (d / 2 - o * 0.35));
        for (const q of [-1, 1]) add(post, h - rimH, post, x + s * (w / 2 - post / 2), y0 + (h - rimH) / 2, z + q * (d / 2 - post / 2));
        // vertical ribs between foot and rim
        const ribH = h - rimH - footH, ribY = y0 + footH + ribH / 2;
        for (const f of [-1 / 6, 1 / 6]) {
          add(o * 0.8, ribH, 0.01, x + s * (w / 2 - o * 0.4), ribY, z + f * d);
          add(0.01, ribH, o * 0.8, x + f * w, ribY, z + s * (d / 2 - o * 0.4));
        }
      }
    }
    return BufferGeometryUtils.mergeBufferGeometries(parts)!;
  }
  const boxes = { small: boxesGeo('small'), large: boxesGeo('large') };
  /** Plain box walls for the stored trays: few triangles for the 52 trays. */
  function plainGeo(k: Kind) {
    const parts: THREE.BufferGeometry[] = [];
    const w = BOX[k].w, d = BOX[k].d, h = boxH[k], t = 0.006;
    for (let c = 0; c < layout.cols[k]; c++) for (let r = 0; r < layout.rows[k]; r++) {
      const { x, z } = boxXZ(k, c, r);
      parts.push(new THREE.BoxGeometry(w, t, d).translate(x, BASE_T + t / 2, z));
      for (const s of [-1, 1]) {
        parts.push(new THREE.BoxGeometry(t, h, d).translate(x + s * (w / 2 - t / 2), BASE_T + h / 2, z));
        parts.push(new THREE.BoxGeometry(w, h, t).translate(x, BASE_T + h / 2, z + s * (d / 2 - t / 2)));
      }
    }
    return BufferGeometryUtils.mergeBufferGeometries(parts)!;
  }
  const plain = { small: plainGeo('small'), large: plainGeo('large') };
  /** Red box code (KB02 / KB04) on both ends of every box, on the foot band, as printed on the client's boxes. */
  function labelMat(k: Kind) {
    const [cv, g] = mk(256, 64);
    g.fillStyle = '#d3281f';
    g.font = 'bold 58px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(BOX[k].name.replace('-', ''), 128, 35);
    return new THREE.MeshBasicMaterial({ map: canvasTex(cv), transparent: true, depthWrite: false });
  }
  function labelsGeo(k: Kind) {
    const parts: THREE.BufferGeometry[] = [];
    const w = BOX[k].w, d = BOX[k].d, footH = Math.min(0.03, boxH[k] * 0.28), lh = footH * 0.9, lw = lh * 4;
    for (let c = 0; c < layout.cols[k]; c++) for (let r = 0; r < layout.rows[k]; r++) {
      const { x, z } = boxXZ(k, c, r);
      for (const s of [-1, 1]) {
        const p = new THREE.PlaneGeometry(lw, lh);
        if (s < 0) p.rotateY(Math.PI);
        parts.push(p.translate(x + s * w * 0.18, BASE_T + footH / 2, z + s * (d / 2 + 0.0008)));
      }
    }
    return BufferGeometryUtils.mergeBufferGeometries(parts)!;
  }
  const labels = { small: { geo: labelsGeo('small'), mat: labelMat('small') }, large: { geo: labelsGeo('large'), mat: labelMat('large') } };
  const trayGeo = BufferGeometryUtils.mergeBufferGeometries([
    new THREE.BoxGeometry(TRAY.w + 0.04, BASE_T, TRAY.d + 0.02).translate(0, BASE_T / 2, 0),
    ...[-1, 1].map(s => new THREE.BoxGeometry(TRAY.w + 0.04, 0.07, 0.012).translate(0, 0.035, s * (TRAY.d / 2 + 0.01))),
    ...[-1, 1].map(s => new THREE.BoxGeometry(0.012, 0.11, TRAY.d + 0.02).translate(s * (TRAY.w / 2 + 0.02), 0.055, 0)),
  ].map(p => p.toNonIndexed()))!;
  const SMALL_COLORS = [0xf4f5f6, 0xf4f5f6, 0xe8edf0, 0xf4f5f6, 0x2a2d33, 0xdfe6ea].map(c => new THREE.Color(c));
  const LARGE_COLORS = [0x1f2226, 0x1f2226, 0x2a2d33, 0xeef0f2].map(c => new THREE.Color(c));
  const colors = { small: SMALL_COLORS, large: LARGE_COLORS };

  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
  const trays: Tray[] = slots.map((slot, id) => {
    const kind = slot.kind;
    const g = new THREE.Group();
    const detail = [new THREE.Mesh(boxes[kind], boxBlue), new THREE.Mesh(labels[kind].geo, labels[kind].mat)];
    const plainMesh = new THREE.Mesh(plain[kind], boxBlue);
    for (const m of detail) m.visible = false;
    g.add(new THREE.Mesh(trayGeo, galv), plainMesh, ...detail);
    const n = boxesPerTray(layout, kind);
    const reels = new THREE.InstancedMesh(geo[kind], reelMats[kind], n);
    g.add(reels);
    shadowify(g);
    g.position.set(0, slot.y, slot.z);
    machine.add(g);
    const fill: number[] = [];
    for (let i = 0; i < n; i++) {
      fill.push(Math.round(layout.perBox[kind] * (0.3 + 0.7 * rng())));
      reels.setColorAt(i, colors[kind][Math.floor(rng() * colors[kind].length)]);
    }
    const t: Tray = { id, kind, slotY: slot.y, slotZ: slot.z, name: String(id + 1).padStart(3, '0'), busy: false, g, reels, fill, detail, plain: plainMesh };
    for (let i = 0; i < n; i++) setBox(t, i);
    return t;
  });

  /** Box centre in tray coordinates. */
  function boxPos(kind: Kind, i: number) {
    const c = i % layout.cols[kind], r = Math.floor(i / layout.cols[kind]);
    return boxXZ(kind, c, r);
  }
  /** The reels of a box: one cylinder as long as the row of reels, from the left wall of the box. */
  function setBox(t: Tray, i: number) {
    const k = t.kind, n = t.fill[i], p = boxPos(k, i), len = Math.max(1e-4, n * reelT[k]);
    tmpP.set(p.x - BOX[k].w / 2 + 0.012 + len / 2, BASE_T + 0.006 + reelD[k] / 2, p.z);
    tmpS.set(n ? len : 0, n ? 1 : 0, n ? 1 : 0);
    t.reels.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
    t.reels.instanceMatrix.needsUpdate = true;
    if (t.reels.instanceColor) t.reels.instanceColor.needsUpdate = true;
  }

  // ---------- lift ----------
  const lift = new THREE.Group();
  for (const s of [-1, 1]) lift.add(at(box(TRAY.w + 0.3, 0.05, 0.12, M.aluDark), 0, -0.03, s * (TRAY.d / 2 - 0.06)));
  for (const s of [-1, 1]) lift.add(at(box(0.1, 0.12, TRAY.d + 0.1, M.yellow), s * (TRAY.w / 2 + 0.12), -0.02, 0));
  lift.add(at(box(0.3, 0.08, 0.3, M.dark), 0, -0.08, 0)); // extractor carriage
  shadowify(lift);
  machine.add(lift);
  let liftY = OPEN.y;
  lift.position.y = liftY;

  // ---------- the two access sides ----------
  const camBody = std(0x1e2329, 0.4, 0.4), lensMat = std(0x0a0c10, 0.6, 0.15);
  const smock = std(0x2f5fa8, 0.0, 0.75), skin = std(0xc8a07e, 0.0, 0.7), pants = std(0x2a2f38, 0.0, 0.8);
  const qrMat = new THREE.MeshBasicMaterial({ map: qrTexture(), toneMapped: false });
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xff2d2d, toneMapped: false, transparent: true, opacity: 0.9 });

  /** Arm: shoulder and elbow joints (the upper arm hangs from the shoulder, the forearm from the elbow). */
  interface Arm { sh: THREE.Group; el: THREE.Group; x: number }
  /** Whole-body pose: turn towards the cart (rad), lean at the hips (rad), step towards the opening (m). */
  interface Body { turn: number; lean: number; stepIn: number }
  interface Station {
    side: Side; type: Order['type']; run: ReturnType<typeof runner>;
    state: 'new' | 'waiting' | 'working' | 'done'; order: Order | null; tray: Tray | null; callT: number;
    op: THREE.Group; upper: THREE.Group; head: THREE.Mesh; torso: THREE.Mesh; legs: THREE.Mesh[]; left: Arm; right: Arm; body: Body;
    cart: THREE.Group; opX: number; scanner: THREE.Mesh; beam: THREE.Mesh; focus: THREE.Vector3;
    hand: Record<Kind, THREE.Mesh>; cams: THREE.Group[]; fields: THREE.Object3D[]; cone: THREE.Mesh; coneMat: THREE.MeshBasicMaterial;
    mark: THREE.Mesh; markMat: THREE.MeshBasicMaterial; led: THREE.Mesh; ledMat: THREE.MeshBasicMaterial; ledGlow: THREE.Sprite;
    term: ReturnType<typeof screen>; andon: Andon;
  }

  /**
   * Field of view of a camera (lens angles of the datasheet): a pyramid from the lens to the tray, cut at the side wall
   * of the bay. Shown with "Campo das câmeras".
   */
  function fieldOfView(sx: 1 | -1, side: Side) {
    const pose = cameraPose(sx), tz = side * ACCESS_Z;
    const th = Math.tan((LENS.hfov * Math.PI) / 360), tv = Math.tan((LENS.vfov * Math.PI) / 360);
    const apex = new THREE.Vector3(pose.pos[0], OPEN.y + pose.pos[1], tz + pose.pos[2]);
    const dir = new THREE.Vector3(...pose.dir), right = new THREE.Vector3(...pose.right), up = new THREE.Vector3(...pose.up);
    const ends = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const ray = dir.clone().addScaledVector(right, a * th).addScaledVector(up, b * tv);
      let s = ray.y < 0 ? (OPEN.y + BASE_T - apex.y) / ray.y : 5; // down to the tray
      const wall = -sx * BAY.x; // the side wall the camera looks at
      if (ray.x * -sx > 0) s = Math.min(s, (wall - apex.x) / ray.x);
      // the face of the machine (the opening) in front, the roller door at the back of the bay
      if (ray.z * side > 0) s = Math.min(s, (side * HD - apex.z) / ray.z);
      else if (ray.z * side < 0) s = Math.min(s, (side * BAY.z0 - apex.z) / ray.z);
      return apex.clone().addScaledVector(ray, s);
    });
    const pts = [apex, ...ends];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    geo.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
    const color = CAM_COLOR[sx];
    const g = new THREE.Group();
    const faces = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([1, 2, 3, 4].flatMap(i => [apex, ends[i - 1], ends[i - 1], ends[i % 4]])), new THREE.LineBasicMaterial({ color, toneMapped: false }));
    // the half of the boxes this camera checks (the one across the centre), outlined over the boxes in its colour
    const half = (layout.cols.small * boxW('small')) / 2, zc = tz + boxesCentreZ(layout), hz = (layout.rows.small * boxD('small')) / 2;
    const x0 = 0, x1 = -sx * half, y = OPEN.y + BASE_T + 0.2;
    const area = new THREE.Mesh(new THREE.PlaneGeometry(half, hz * 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    area.position.set((x0 + x1) / 2, y, zc);
    const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[x0, -1], [x1, -1], [x1, 1], [x0, 1]].map(([x, s]) => new THREE.Vector3(x, y, zc + s * hz))), new THREE.LineBasicMaterial({ color, toneMapped: false }));
    faces.userData.noShadow = lines.userData.noShadow = area.userData.noShadow = rim.userData.noShadow = true;
    g.add(faces, lines, area, rim);
    g.visible = false;
    scene.add(g);
    return g;
  }

  function buildStation(side: Side): Station {
    const z = side * HD;
    // light bar at the sill
    machine.add(at(box(WIN_W, 0.035, 0.04, M.dark), 0, OPEN.y0 + 0.03, z + side * 0.05));
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x3aa0ff, toneMapped: false });
    const led = at(box(1, 0.02, 0.012, ledMat), 0, OPEN.y0 + 0.035, z + side * 0.073);
    const ledGlow = glow(0x3aa0ff, 0.35);
    ledGlow.position.set(0, OPEN.y0 + 0.04, z + side * 0.09);
    machine.add(led, ledGlow);
    led.visible = ledGlow.visible = false;
    // two fixed cameras inside the bay, 1.5 m from the side walls and crossed: each one watches the other half
    const mountY = OPEN.y1 - 0.025; // plate screwed under the ceiling of the access bay
    const fields: THREE.Object3D[] = [];
    const cams = ([-1, 1] as const).map(sx => {
      const pose = cameraPose(sx);
      const cam = new THREE.Group();
      cam.add(at(box(0.12, 0.04, 0.1, M.dark), 0, mountY, 0));
      cam.add(at(box(0.03, mountY - 0.02 - CAM.y, 0.03, M.alu), 0, (mountY - 0.02 + CAM.y) / 2, 0));
      // body and lens along +z, turned to the aim of the camera
      const body = new THREE.Group();
      body.position.set(0, CAM.y, 0);
      body.add(box(0.07, 0.07, 0.11, camBody));
      body.add(at(cyl(0.02, 0.02, 0.04, lensMat, 16), 0, 0, 0.075).rotateX(Math.PI / 2));
      body.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(...pose.dir), new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
      cam.add(body);
      cam.position.set(sx * CAM_X, 0, side * ACCESS_Z + pose.pos[2]);
      shadowify(cam);
      machine.add(cam);
      fields.push(fieldOfView(sx, side));
      return cam;
    });
    const coneMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1, true), coneMat);
    cone.userData.noShadow = true;
    cone.visible = false;
    scene.add(cone);
    const markMat = new THREE.MeshBasicMaterial({ color: 0x3aa0ff, transparent: true, opacity: 0.3, depthWrite: false });
    const mark = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), markMat);
    mark.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x3aa0ff, toneMapped: false })));
    mark.userData.noShadow = true;
    mark.visible = false;
    scene.add(mark);
    // touch screen inside the opening, upper right as the operator sees it, under the housing
    const term = screen(512, 384);
    const scr = at(box(0.34, 0.26, 0.03, M.black), side * (WIN_W / 2 - 0.25), OPEN.y1 - OPEN.hoodH - 0.2, z - side * 0.04);
    scr.rotation.y = side > 0 ? 0 : Math.PI;
    scr.rotation.x = -0.12;
    scr.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.23), term.mat), 0, 0, 0.016));
    machine.add(scr);
    const andon = andons.make(machine, side * (HW - 0.1), OPEN.y1 + 0.05, z + side * 0.06);
    andon.state = 'run';
    andon.lamps.forEach(l => l.gl.scale.setScalar(0.5));
    // operator: legs, an upper body that leans at the hips, arms with shoulder and elbow (driven by a small IK);
    // the left hand (cart side) carries the reel, the right hand holds the handheld scanner. Local +z is forward.
    const op = new THREE.Group();
    const legs = [-1, 1].map(s => at(box(0.13, HIP, 0.16, pants), s * 0.1, HIP / 2, 0));
    op.add(...legs);
    const upper = new THREE.Group();
    upper.position.y = HIP;
    const torso = at(box(0.42, 0.6, 0.24, smock), 0, 0.3, 0);
    upper.add(torso);
    const head = at(new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), skin), 0, 0.75, 0);
    head.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.white), 0, 0.03, 0)); // cap
    upper.add(head);
    op.add(upper);
    const arm = (x: number): Arm => {
      const sh = new THREE.Group();
      sh.position.set(x, SHOULDER_Y, 0);
      sh.add(at(box(0.09, ARM.l1, 0.1, smock), 0, -ARM.l1 / 2, 0));
      const el = new THREE.Group();
      el.position.y = -ARM.l1;
      el.add(at(box(0.08, ARM.l2, 0.09, smock), 0, -ARM.l2 / 2, 0));
      el.add(at(box(0.065, 0.03, 0.07, smock), 0, -ARM.l2 + 0.01, 0)); // cuff
      const hand = new THREE.Group();
      hand.position.y = -ARM.l2 - 0.005;
      hand.add(at(box(0.075, 0.085, 0.03, skin), 0, -0.04, 0)); // palm
      const fingers = at(box(0.07, 0.07, 0.022, skin), 0, -0.11, 0.008);
      fingers.rotation.x = 0.35;
      hand.add(fingers);
      const thumb = at(box(0.022, 0.06, 0.022, skin), -Math.sign(x) * 0.045, -0.05, 0.02);
      thumb.rotation.z = -Math.sign(x) * 0.5;
      hand.add(thumb);
      el.add(hand);
      sh.add(el);
      upper.add(sh);
      return { sh, el, x };
    };
    const left = arm(0.26), right = arm(-0.26);
    const scanner = at(box(0.06, 0.05, 0.15, M.dark), 0, -ARM.l2 - 0.07, 0.05);
    scanner.add(at(box(0.03, 0.09, 0.04, M.dark), 0, -0.05, -0.04)); // grip
    right.el.add(scanner);
    op.rotation.y = side > 0 ? Math.PI : 0; // facing the machine
    shadowify(op);
    scene.add(op);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 1, 6), beamMat);
    beam.visible = false;
    scene.add(beam);
    const cart = new THREE.Group();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(at(box(0.03, 1.05, 0.03, M.alu), sx * 0.38, 0.55, sz * 0.24));
    for (const y of [0.3, 0.65, 1.0]) cart.add(at(box(0.8, 0.02, 0.5, M.cabinet), 0, y, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(at(cyl(0.04, 0.04, 0.03, M.black, 12), sx * 0.34, 0.05, sz * 0.2));
    // three shelves of reels; on the top one the slot next to the operator is left free (take and put back there)
    const cartReels = new THREE.InstancedMesh(geo.small, reelMats.small, 11);
    const topX = [-0.28, -0.09, 0.29].map(x => x * side);
    for (let i = 0; i < 11; i++) {
      if (i < 8) tmpP.set(-0.28 + (i % 4) * 0.19, 0.31 + Math.floor(i / 4) * 0.35 + reelD.small / 2, 0);
      else tmpP.set(topX[i - 8], 1.01 + reelD.small / 2, 0);
      cartReels.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS.set(reelT.small * 8, 1, 1)));
      cartReels.setColorAt(i, SMALL_COLORS[(i * 5 + (side > 0 ? 0 : 3)) % SMALL_COLORS.length]);
    }
    cart.add(cartReels);
    shadowify(cart);
    scene.add(cart);
    const hand = { small: new THREE.Mesh(geo.small, oneReel), large: new THREE.Mesh(geo.large, oneReel) };
    hand.small.scale.set(0.012, 1, 1);
    hand.large.scale.set(0.03, 1, 1);
    for (const [k, h] of Object.entries(hand) as [Kind, THREE.Mesh][]) {
      // QR code label on both faces (the reel is 1 unit long along x before scaling)
      for (const f of [-1, 1]) {
        const q = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.045), qrMat);
        q.position.set(f * 0.51, reelD[k] * QR_Y, 0);
        q.rotation.y = f * Math.PI / 2;
        h.add(q);
      }
      h.visible = false;
      scene.add(h);
    }
    return {
      side, type: side > 0 ? 'abastecimento' : 'retirada', run: runner(), state: 'new', order: null, tray: null, callT: 0,
      op, upper, head, torso, legs, left, right, body: { turn: 0, lean: 0, stepIn: 0 }, cart, opX: 0, focus: new THREE.Vector3(0, OPEN.y + 0.1, side * ACCESS_Z), scanner, beam, hand, cams, fields, cone, coneMat, mark, markMat, led, ledMat, ledGlow, term, andon,
    };
  }
  const stations: Record<Side, Station> = { 1: buildStation(1), [-1]: buildStation(-1) } as Record<Side, Station>;
  const ST = [stations[1], stations[-1]];

  function drawTerminal(st: Station, state: string, color = '#3aa0ff') {
    const g = st.term.g, W = 512, H = 384, o = st.order;
    g.fillStyle = '#eef2f6'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#5b6b7c'; g.fillRect(0, 0, W, 52);
    g.fillStyle = '#ffffff'; g.font = `700 28px ${font}`; g.textBaseline = 'middle';
    g.fillText(`WAMAS · ${SIDE_NAME[st.side]}`, 16, 27);
    if (o && st.tray) {
      const t = st.tray, c = o.box % layout.cols[t.kind], r = Math.floor(o.box / layout.cols[t.kind]);
      g.fillStyle = '#1b2a3b'; g.font = `700 54px ${font}`;
      g.fillText(`Bandeja ${t.name}`, 16, 100);
      g.font = `600 38px ${font}`; g.fillStyle = '#2f5f9c';
      g.fillText(`Caixa ${String.fromCharCode(65 + (layout.rows[t.kind] - 1 - r))}${c + 1} · ${t.kind === 'small' ? 'pequena' : 'grande'}`, 16, 160);
      g.fillStyle = '#1b2a3b';
      g.fillText(`${o.type === 'retirada' ? 'Retirar' : 'Armazenar'} ${o.n} ${o.n > 1 ? 'carretéis' : 'carretel'}`, 16, 215);
      // tray map with the box marked
      const mx = 330, my = 240, mw = 170, mh = 56;
      g.strokeStyle = '#8aa0b6'; g.lineWidth = 2; g.strokeRect(mx, my, mw, mh);
      g.fillStyle = '#9ec4ec';
      for (let i = 0; i < layout.cols[t.kind]; i++) for (let j = 0; j < layout.rows[t.kind]; j++) {
        const bw = mw / layout.cols[t.kind], bh = (mh * boxD(t.kind)) / TRAY.d; // to scale in depth: the spare depth shows at the bottom
        g.fillStyle = i === c && j === r ? '#f59e0b' : '#9ec4ec';
        g.fillRect(mx + i * bw + 1, my + (layout.rows[t.kind] - 1 - j) * bh + 1, bw - 2, bh - 2);
      }
    }
    g.fillStyle = color; g.fillRect(0, H - 70, W, 70);
    g.fillStyle = '#ffffff'; g.font = `700 30px ${font}`;
    g.fillText(state, 16, H - 35);
    st.term.tex.needsUpdate = true;
  }
  ST.forEach(st => drawTerminal(st, 'Aguardando ordem', '#5b6b7c'));

  // ---------- Grid E-parts dashboard (43" TV on a stand, warehouse side) ----------
  const dash = screen(1024, 576);
  const tv = new THREE.Group();
  tv.position.set(-HW - 1.5, 0, HD + 1.1);
  tv.rotation.y = 0.55;
  tv.add(at(box(0.06, 1.15, 0.06, M.aluDark), 0, 0.575, 0), at(box(0.5, 0.03, 0.4, M.aluDark), 0, 0.015, 0));
  tv.add(at(box(0.98, 0.57, 0.05, M.black), 0, 1.45, 0.03));
  tv.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.53), dash.mat), 0, 1.45, 0.056));
  shadowify(tv);
  scene.add(tv);

  // ---------- infrastructure: control panel, UPS (nobreak), batteries, transformer, air conditioning ----------
  const infra = new THREE.Group();
  const cab = std(0x2c3138, 0.3, 0.5), cabLight = std(0xd7dbe0, 0.25, 0.5), hvac = std(0xf2f4f6, 0.1, 0.5);
  const unit = (w: number, h: number, d: number, x: number, z: number, mat: THREE.Material) => infra.add(at(box(w, h, d, mat), x, h / 2, z));
  unit(0.4, 1.9, 0.8, INFRA_X, -1.8, cabLight); // control panel: PLC, vision controllers
  infra.add(at(box(0.02, 0.12, 0.25, M.black), INFRA_X - 0.205, 1.5, -1.8));
  unit(0.41, 1.07, 0.81, INFRA_X, -0.75, cab); // UPS 30 kVA
  unit(0.47, 1.19, 0.78, INFRA_X, 0.15, cab); // battery cabinet
  unit(0.45, 0.755, 0.65, INFRA_X, 1.05, cabLight); // transformer 220 → 380 V
  for (const z of [-1.3, 1.3]) { unit(0.38, 1.85, 0.6, HVAC_X, z, hvac); infra.add(at(box(0.02, 0.25, 0.5, M.dark), HVAC_X - 0.2, 1.55, z)); }
  shadowify(infra);
  scene.add(infra);

  // ---------- orders ----------
  let nextId = 1;
  function newOrder(st: Station): Order | null {
    const draw = rng(); // always drawn, so 'ambas' keeps the same sequence of orders
    const kind: Kind = params.trays === 'pequenas' ? 'small' : params.trays === 'grandes' ? 'large' : draw < SMALL_SHARE ? 'small' : 'large';
    const store = st.type === 'abastecimento';
    const n = kind === 'small' ? Math.max(1, Math.round(params.reels)) : 1;
    const list = trays.filter(t => t.kind === kind && !t.busy);
    if (!list.length) return null;
    const ok = (t: Tray, i: number) => (store ? t.fill[i] + n <= layout.perBox[kind] : t.fill[i] >= n);
    for (let k = 0; k < 60; k++) {
      const tray = list[Math.floor(rng() * list.length)], i = Math.floor(rng() * tray.fill.length);
      if (ok(tray, i)) return { id: nextId++, side: st.side, type: st.type, tray: tray.id, box: i, n, wrong: params.wrongPick && rng() < WRONG_RATE, step: 'wms' };
    }
    return null;
  }

  function worldBox(t: Tray, i: number) {
    const p = boxPos(t.kind, i);
    return new THREE.Vector3(p.x, t.g.position.y, t.g.position.z + p.z);
  }
  function showMark(st: Station, t: Tray, i: number, color: number) {
    const w = worldBox(t, i), h = boxH[t.kind] + 0.02;
    st.mark.scale.set(boxW(t.kind) - 0.004, h, boxD(t.kind) - 0.004);
    st.mark.position.set(w.x, w.y + BASE_T + h / 2, w.z);
    st.markMat.color.setHex(color);
    ((st.mark.children[0] as THREE.LineSegments).material as THREE.LineBasicMaterial).color.setHex(color);
    st.mark.visible = true;
    st.led.scale.x = boxW(t.kind);
    st.led.position.x = st.ledGlow.position.x = w.x;
    st.ledMat.color.setHex(color);
    st.ledGlow.material.color.setHex(color);
    st.led.visible = st.ledGlow.visible = true;
  }
  /** View of the camera that watches that half of the tray (the one across the centre), on the operator's hand. */
  function showCone(st: Station, to: THREE.Vector3, r: number, color: number) {
    const from = new THREE.Vector3(cameraFor(to.x) * CAM_X, CAM.y, st.side * ACCESS_Z + cameraPose(1).pos[2]);
    const d = from.distanceTo(to);
    st.cone.scale.set(r, d, r);
    st.cone.position.copy(from).add(to).multiplyScalar(0.5);
    st.cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
    st.coneMat.color.setHex(color);
    st.cone.visible = true;
  }
  const clearSide = (st: Station) => { st.cone.visible = st.mark.visible = st.led.visible = st.ledGlow.visible = false; };

  function pushLog(o: Order, kind: Kind, name: string, ok: boolean) {
    const what = `#${o.id} ${SIDE_NAME[o.side]} · ${o.type === 'retirada' ? 'retirada' : 'abastecimento'} · ${name} · ${o.n} ${kind === 'small' ? 'P' : 'G'}`;
    log.unshift({ id: o.id, ok, text: ok ? what : `${what} · caixa errada barrada` });
    if (log.length > 6) log.length = 6;
  }

  // ---------- operator motion ----------
  const DOWN = new THREE.Vector3(0, -1, 0);
  const ikD = new THREE.Vector3(), ikP = new THREE.Vector3(), ikE = new THREE.Vector3(), ikT = new THREE.Vector3(), ikQ = new THREE.Quaternion();
  /** Body pose to the scene graph (turn, lean, step), so the arms can be aimed in the same tick. */
  function applyBody(st: Station) {
    const f = st.side;
    st.op.position.set(st.opX, 0, f * (OP_D - st.body.stepIn));
    st.op.rotation.y = (f > 0 ? Math.PI : 0) + st.body.turn;
    st.upper.rotation.x = st.body.lean;
    st.op.updateMatrixWorld(true);
  }
  /** Two-segment arm towards a world point, clamped to its reach (elbow down and back); returns the hand's world position. */
  function reachTo(a: Arm, world: THREE.Vector3, out = new THREE.Vector3()) {
    const up = a.sh.parent!;
    const S = a.sh.position;
    ikT.copy(world);
    up.worldToLocal(ikT);
    ikD.copy(ikT).sub(S);
    const L = clamp(ikD.length(), 0.12, ARM.l1 + ARM.l2 - 0.002);
    ikD.normalize();
    ikP.set(Math.sign(a.x) * 0.5, -1, -0.4);
    ikP.addScaledVector(ikD, -ikP.dot(ikD)).normalize();
    const along = (ARM.l1 ** 2 - ARM.l2 ** 2 + L * L) / (2 * L), off = Math.sqrt(Math.max(0, ARM.l1 ** 2 - along * along));
    ikE.copy(S).addScaledVector(ikD, along).addScaledVector(ikP, off);
    ikT.copy(S).addScaledVector(ikD, L);
    a.sh.quaternion.setFromUnitVectors(DOWN, ikP.copy(ikE).sub(S).normalize());
    ikQ.copy(a.sh.quaternion).invert();
    a.el.quaternion.setFromUnitVectors(DOWN, ikP.copy(ikT).sub(ikE).normalize().applyQuaternion(ikQ));
    return up.localToWorld(out.copy(ikT));
  }
  function restArm(a: Arm) { a.sh.quaternion.identity(); a.el.quaternion.identity(); }
  /** A point in the operator's frame (x to the left, y up, z forward), ignoring turn and lean. */
  const opPoint = (st: Station, x: number, y: number, z: number) => new THREE.Vector3(st.opX + st.side * -x, y, st.side * (OP_D - st.body.stepIn - z));
  /** Hand hanging at the side, and the reel held in front of the chest (left hand). */
  const restHand = (st: Station, a: Arm) => opPoint(st, a.x + 0.04, HIP + SHOULDER_Y - ARM.l1 - ARM.l2 + 0.02, 0.06);
  const chest = (st: Station) => opPoint(st, 0.06, 1.2, 0.36);
  /** Reel on the top shelf of the cart (world), and the reel box top in the tray. */
  const cartPos = (st: Station, k: Kind) => new THREE.Vector3(st.opX - st.side * CART.x + st.side * CART.slot, 1.01 + reelD[k] / 2, st.side * (OP_D + CART.z));
  const boxTop = (t: Tray, i: number) => { const w = worldBox(t, i); return new THREE.Vector3(w.x, w.y + BASE_T + reelD[t.kind] / 2 + 0.02, w.z); };
  /** Where reel n of a box stands (they line up from the left wall), resting on the box floor. */
  const slotAt = (t: Tray, i: number, n: number) => { const w = worldBox(t, i), k = t.kind; return new THREE.Vector3(w.x - BOX[k].w / 2 + 0.012 + (n + 0.5) * reelT[k], w.y + BASE_T + 0.006 + reelD[k] / 2, w.z); };
  /** From the hand to the slot: across at a height that clears the box walls, then straight down (e 0 → 1). */
  function overWalls(k: Kind, from: THREE.Vector3, slot: THREE.Vector3, e: number) {
    const clear = Math.max(from.y, slot.y + boxH[k] + 0.03);
    const a = clamp(e / 0.35, 0, 1), b = clamp((e - 0.35) / 0.3, 0, 1), c = clamp((e - 0.65) / 0.35, 0, 1);
    const p = from.clone();
    p.y = from.y + (clear - from.y) * ease(a);
    p.x += (slot.x - from.x) * ease(b); p.z += (slot.z - from.z) * ease(b);
    p.y += (slot.y - clear) * ease(c);
    return p;
  }
  /** The hand grips the reel at its top edge. */
  const grip = (k: Kind, centre: THREE.Vector3) => centre.clone().setY(centre.y + reelD[k] * 0.5 + 0.07);
  const heldAt = (k: Kind, hand: THREE.Vector3) => hand.clone().setY(hand.y - reelD[k] * 0.5 - 0.07);
  /** Lean needed to reach a box: farther rows, deeper lean. */
  const leanFor = (st: Station, p: THREE.Vector3) => clamp((Math.abs(st.side * OP_D - p.z) - 0.6) * 0.6 + 0.25, 0.2, MAX_LEAN);
  const lerp3 = (a: THREE.Vector3, b: THREE.Vector3, e: number) => a.clone().lerp(b, e);
  const showHeld = (st: Station, k: Kind, p: THREE.Vector3) => { st.hand[k].position.copy(p); st.hand[k].visible = true; };

  /** Turn to the cart and take a reel (sign +1 first leg) or put one back on it (sign -1 last leg). */
  function cartLeg(st: Station, k: Kind, take: boolean, done?: () => void): Task {
    const CUT = take ? 0.45 : 0.55, TURN = 1.35, LEAN = 0.3;
    return {
      dur: 0, busy: 'op',
      tick: u => {
        if (st.order && st.order.step !== 'bipagem') st.order.step = 'operador';
        const a = u < CUT ? ease(u / CUT) : 1 - ease((u - CUT) / (1 - CUT)); // out to the cart and back
        st.body.turn = TURN * a; st.body.lean = LEAN * a; st.body.stepIn = 0;
        applyBody(st);
        const goingOut = u < CUT;
        const from = goingOut ? (take ? restHand(st, st.left) : chest(st)) : grip(k, cartPos(st, k));
        const to = goingOut ? grip(k, cartPos(st, k)) : (take ? chest(st) : restHand(st, st.left));
        const h = reachTo(st.left, lerp3(from, to, goingOut ? ease(u / CUT) : ease((u - CUT) / (1 - CUT))));
        restArm(st.right);
        if (take ? !goingOut : goingOut) showHeld(st, k, heldAt(k, h)); else st.hand[k].visible = false;
        st.focus.copy(goingOut ? cartPos(st, k) : h);
      },
      done: () => { done?.(); },
    };
  }
  /** Lean into the opening and put the reel in the box (store) or take it out (retrieve); the cameras watch the hand. */
  function boxLeg(st: Station, t: Tray, i: number, put: boolean, onCut: () => void, cone: boolean): Task {
    const k = t.kind, CUT = put ? 0.6 : 0.45;
    let cut = false, slot = new THREE.Vector3();
    return {
      dur: 0, busy: 'op',
      start: () => { cut = false; slot = slotAt(t, i, put ? t.fill[i] : Math.max(0, t.fill[i] - 1)); },
      tick: u => {
        if (st.order && st.order.step !== 'bipagem') st.order.step = 'operador';
        const goingIn = u < CUT, g = goingIn ? ease(u / CUT) : ease((u - CUT) / (1 - CUT));
        const a = goingIn ? g : 1 - g;
        st.body.turn = 0; st.body.lean = leanFor(st, slot) * a; st.body.stepIn = STEP_IN * a;
        applyBody(st);
        const reachPt = grip(k, slot);
        const from = goingIn ? (put ? chest(st) : restHand(st, st.left)) : reachPt;
        const to = goingIn ? reachPt : (put ? restHand(st, st.left) : chest(st));
        const h = reachTo(st.left, lerp3(from, to, g));
        restArm(st.right);
        if (!cut && !goingIn) { cut = true; onCut(); }
        // the reel rides in the hand; where the arm falls short of the back rows it goes on over the walls into its slot
        if (put && goingIn) showHeld(st, k, overWalls(k, heldAt(k, h), slot, (u / CUT - 0.55) / 0.45));
        else if (!put && !goingIn) showHeld(st, k, overWalls(k, heldAt(k, h), slot, 1 - ((u - CUT) / (1 - CUT)) / 0.6));
        else st.hand[k].visible = false;
        st.focus.copy(st.hand[k].visible ? st.hand[k].position : slot);
        if (cone) { if (a > 0.2) showCone(st, h, 0.16, 0x3aa0ff); else st.cone.visible = false; }
      },
      done: () => { st.cone.visible = false; restArm(st.left); },
    };
  }
  function scanTask(st: Station, k: Kind): Task {
    return {
      dur: params.scanS, busy: 'op',
      tick: u => {
        if (st.order) st.order.step = 'bipagem';
        st.body.turn = st.body.lean = st.body.stepIn = 0;
        applyBody(st);
        const reel = heldAt(k, reachTo(st.left, chest(st)));
        showHeld(st, k, reel);
        // QR code on the reel face that looks to the operator's right, where the scanner comes from
        const qr = reel.clone().add(new THREE.Vector3(st.side * (reelT[k] / 2 + 0.004), reelD[k] * QR_Y, 0));
        st.focus.copy(qr);
        // the right hand brings the scanner up beside the label, beeps, and drops again
        const r = Math.sin(Math.PI * Math.min(1, u * 1.15));
        reachTo(st.right, lerp3(restHand(st, st.right), opPoint(st, -0.24, qr.y + 0.04, 0.3), r));
        st.scanner.updateWorldMatrix(true, false);
        const from = new THREE.Vector3().setFromMatrixPosition(st.scanner.matrixWorld);
        const reelPt = qr;
        st.beam.visible = u > 0.35 && u < 0.8;
        st.beam.position.copy(from).add(reelPt).multiplyScalar(0.5);
        st.beam.scale.y = from.distanceTo(reelPt);
        st.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), reelPt.clone().sub(from).normalize());
      },
      done: () => { st.beam.visible = false; restArm(st.right); stats.scans++; },
    };
  }
  /** The cameras follow the hand into the box and compare it with the scanned position: green if it is the box of the order. */
  function visionTask(st: Station, t: Tray, i: number, onNg: () => void): Task {
    const ok = i === st.order!.box, color = ok ? 0x22c55e : 0xef4444;
    return {
      dur: params.visionS, busy: 'vision',
      tick: () => { st.order!.step = 'visao'; showCone(st, boxTop(t, i), Math.max(boxW(t.kind), boxD(t.kind)) * 0.6, color); showMark(st, t, i, color); },
      done: () => { stats.checks++; st.cone.visible = false; if (ok) showMark(st, t, st.order!.box, 0x3aa0ff); else { stats.ng++; onNg(); } },
    };
  }
  /** One reel. Into the box (sign +1): take it from the cart, scan it (in), put it in the box. Out of it (sign -1): take it
   *  from the box, scan it (out), put it on the cart. check: the cameras check the hand in the box (not when undoing). */
  function reelTasks(st: Station, t: Tray, i: number, sign: 1 | -1, pickS: number, check: (() => void) | null): Task[] {
    const k = t.kind;
    const apply = () => { t.fill[i] = clamp(t.fill[i] + sign, 0, layout.perBox[k]); setBox(t, i); };
    const timed = (task: Task) => { task.dur = pickS / 2; return task; };
    const vis = check ? [visionTask(st, t, i, check)] : [];
    return sign > 0
      ? [timed(cartLeg(st, k, true)), scanTask(st, k), timed(boxLeg(st, t, i, true, apply, !!check)), ...vis]
      : [timed(boxLeg(st, t, i, false, apply, !!check)), ...vis, scanTask(st, k), timed(cartLeg(st, k, false))];
  }

  /** The operator's part of an order, once the tray is at the opening. */
  function work(st: Station) {
    const o = st.order!, t = st.tray!, q = st.run.q;
    const store = o.type === 'abastecimento';
    o.step = 'operador';
    drawTerminal(st, store ? 'Armazene na caixa indicada' : 'Retire da caixa indicada');
    showMark(st, t, o.box, 0x3aa0ff);
    const tx = clamp(worldBox(t, o.box).x, -1.9, 1.9), x0 = st.opX;
    q.push({ dur: Math.max(0.3, Math.abs(tx - x0) / 0.9), busy: 'op', tick: u => { st.opX = x0 + (tx - x0) * ease(u); st.focus.copy(boxTop(t, o.box)); } });
    const sign: 1 | -1 = store ? 1 : -1;
    const wrongBox = o.box % layout.cols[t.kind] < layout.cols[t.kind] - 1 ? o.box + 1 : o.box - 1;
    const wrongOk = store ? t.fill[wrongBox] + o.n <= layout.perBox[t.kind] : t.fill[wrongBox] >= o.n;
    if (o.wrong && wrongOk) {
      // the first reel goes to the box next to the right one: the cameras see the hand there and stop the order at once
      q.push(...reelTasks(st, t, wrongBox, sign, params.pickS, () => pushLog(o, t.kind, t.name, false)));
      q.push({ dur: 4, busy: 'op', tick: () => { st.andon.state = 'alarm'; drawTerminal(st, 'NOK · mão fora da caixa bipada', '#c0392b'); }, done: () => { st.andon.state = 'run'; } });
      // undo in the wrong box (the reel goes back where it came from), then do it in the right one
      q.push(...reelTasks(st, t, wrongBox, (-sign) as 1 | -1, params.pickS * 0.7, null));
      q.push({ dur: 0, done: () => { showMark(st, t, o.box, 0x3aa0ff); drawTerminal(st, 'Refazer na caixa indicada'); } });
    }
    for (let r = 0; r < o.n; r++) q.push(...reelTasks(st, t, o.box, sign, params.pickS, () => {}));
    q.push({ dur: 1, busy: 'op', tick: () => { o.step = 'sdack'; drawTerminal(st, 'OK · confirmado (SDACK)', '#1f9a5c'); }, done: () => {
      clearSide(st);
      stats.orders++; stats.reels += o.n;
      stats.side[st.side].orders++; stats.side[st.side].reels += o.n;
      pushLog(o, t.kind, t.name, true);
      drawTerminal(st, 'Bandeja voltando', '#5b6b7c');
      st.state = 'done';
    } });
  }

  /** A station with no order asks the WMS for the next one. */
  function stationIdle(st: Station) {
    if (st.state !== 'new') return;
    const o = newOrder(st);
    if (!o) return;
    const t = trays[o.tray];
    t.busy = true;
    st.order = o;
    st.state = 'waiting';
    st.run.q.push(
      { dur: 0.8, tick: () => { o.step = 'wms'; } },
      { dur: 0.6, tick: () => { o.step = 'gateway'; } },
      { dur: 0.4, tick: () => { o.step = 'wamas'; }, done: () => { st.callT = stats.t; o.step = 'logimat'; drawTerminal(st, 'Bandeja a caminho', '#b7791f'); requested.push(st); } },
    );
  }

  // ---------- lift: returns the trays that are done, brings the requested ones ----------
  const liftRun = runner();
  const requested: Station[] = [];
  const liftTo = (y: number, carry: Tray | null): Task => {
    let y0 = 0;
    const task: Task = {
      dur: 0, busy: 'lift',
      start: () => { y0 = liftY; task.dur = Math.max(0.2, liftTime(y - y0, params.liftSpeed)); },
      tick: u => { liftY = y0 + (y - y0) * ease(u); if (carry) carry.g.position.y = liftY; },
      done: () => { liftY = y; if (carry) carry.g.position.y = y; },
    };
    return task;
  };
  const slide = (t: Tray, z0: number, z1: number): Task => ({ dur: params.extractS, busy: 'lift', tick: u => { t.g.position.z = z0 + (z1 - z0) * ease(u); } });
  /** Roller door at the back of the access bay: rolls up for the tray to pass, down again behind it. */
  const door = (side: Side, open: boolean): Task => ({ dur: DOOR_S, busy: 'lift', tick: u => setDoor(side, open ? ease(u) : 1 - ease(u)) });
  const throughDoor = (side: Side, t: Tray, z0: number, z1: number) => [door(side, true), slide(t, z0, z1), door(side, false)];
  function liftIdle() {
    const back = ST.find(st => st.state === 'done' && st.tray);
    if (back) {
      const t = back.tray!;
      liftRun.q.push(liftTo(OPEN.y, null), ...throughDoor(back.side, t, back.side * ACCESS_Z, 0), { dur: 0, done: () => { back.tray = null; back.order = null; back.state = 'new'; drawTerminal(back, 'Aguardando ordem', '#5b6b7c'); } },
        liftTo(t.slotY, t), slide(t, 0, t.slotZ), { dur: 0, done: () => { t.busy = false; } });
      return;
    }
    const st = requested.shift();
    if (!st || !st.order) return;
    const t = trays[st.order.tray];
    liftRun.q.push(liftTo(t.slotY, null), slide(t, t.slotZ, 0), liftTo(OPEN.y, t), ...throughDoor(st.side, t, 0, st.side * ACCESS_Z), { dur: 0, done: () => {
      st.tray = t;
      st.state = 'working';
      const a = stats.t - st.callT, s = stats.side[st.side];
      s.accessSum += a; s.accessN++;
      work(st);
    } });
  }

  // ---------- dashboard drawing ----------
  function stock(kind: Kind) {
    let n = 0, cap = 0;
    for (const t of trays) if (t.kind === kind) { for (const f of t.fill) n += f; cap += t.fill.length * layout.perBox[kind]; }
    return { n, cap };
  }
  function drawDash() {
    const g = dash.g, W = 1024, H = 576;
    g.fillStyle = '#0f1824'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#16324f'; g.fillRect(0, 0, W, 70);
    g.fillStyle = '#ffffff'; g.font = `700 38px ${font}`; g.textBaseline = 'middle';
    g.fillText('Grid E-parts', 24, 36);
    g.font = `600 26px ${font}`; g.fillStyle = '#9fc7ef';
    g.fillText('22,0 °C · 45% UR', W - 230, 36);
    const tile = (x: number, label: string, value: string, color = '#ffffff') => {
      g.fillStyle = '#18273a'; g.fillRect(x, 92, 230, 120);
      g.fillStyle = '#8aa4c0'; g.font = `600 22px ${font}`; g.fillText(label, x + 14, 116);
      g.fillStyle = color; g.font = `700 54px ${font}`; g.fillText(value, x + 14, 172);
    };
    tile(24, 'Ordens', String(stats.orders));
    tile(272, 'Carretéis bipados', String(stats.scans));
    tile(520, 'Checagens da visão', String(stats.checks));
    tile(768, 'Caixas erradas barradas', String(stats.ng), stats.ng ? '#f0b33a' : '#45c584');
    g.font = `600 24px ${font}`;
    (['small', 'large'] as Kind[]).forEach((k, i) => {
      const s = stock(k), y = 250 + i * 58;
      g.fillStyle = '#cfe0f2'; g.fillText(k === 'small' ? 'Carretéis P' : 'Carretéis G', 24, y + 16);
      g.fillStyle = '#22354b'; g.fillRect(170, y, 360, 32);
      g.fillStyle = '#3aa0ff'; g.fillRect(170, y, (360 * s.n) / s.cap, 32);
      g.fillStyle = '#ffffff'; g.fillText(`${s.n.toLocaleString('pt-BR')} / ${s.cap.toLocaleString('pt-BR')}`, 546, y + 16);
    });
    g.fillStyle = '#8aa4c0'; g.font = `600 22px ${font}`; g.fillText('Últimas movimentações', 24, 384);
    log.slice(0, 5).forEach((l, i) => {
      g.fillStyle = l.ok ? '#45c584' : '#e48585'; g.fillRect(24, 404 + i * 34, 10, 24);
      g.fillStyle = '#e6eef7'; g.font = `500 22px ${font}`; g.fillText(l.text, 46, 417 + i * 34);
    });
    dash.tex.needsUpdate = true;
  }
  drawDash();

  // ---------- step ----------
  function step(dt: number) {
    stats.t += dt;
    for (const st of ST) st.run.step(dt, () => stationIdle(st), (k, s) => { if (k === 'op') stats.side[st.side].opT += s; else if (k === 'vision') stats.visionT += s; });
    liftRun.step(dt, liftIdle, (k, s) => { if (k === 'lift') stats.liftT += s; });
    lift.position.y = liftY;
    for (const t of trays) {
      const out = t.g.parent !== machine || Math.abs(t.g.position.y - t.slotY) > 1e-4 || Math.abs(t.g.position.z - t.slotZ) > 1e-4;
      if (out !== t.detail[0].visible) { for (const m of t.detail) m.visible = out; t.plain.visible = !out; }
    }
    for (const st of ST) {
      applyBody(st);
      if (st.state !== 'working') st.focus.set(st.opX, OPEN.y + 0.15, st.side * (ACCESS_Z + 0.1)); // waiting: eyes on the opening
      st.cart.position.set(st.opX - st.side * CART.x, 0, st.side * (OP_D + CART.z));
    }
  }

  /** Camera shown on the camera screen of each side (it follows the box of the order). */
  const camPick: Record<Side, 1 | -1> = { 1: 1, [-1]: 1 } as Record<Side, 1 | -1>;
  return {
    params, trays, andons, log, machine, stations, hoods,
    get stats() { return stats; },
    step, drawDash, stock,
    /** Eye of the operator of a side and the point the eye looks at (into the opening and the machine). */
    /** First person: hide that operator's head, torso and legs (the arms and hands stay in view). */
    firstPerson(side: Side | null) { for (const st of ST) { const v = st.side !== side; st.head.visible = st.torso.visible = v; st.legs.forEach(l => { l.visible = v; }); } },
    /** Point straight ahead of the operator, on the tray at the opening: where the eye looks first and while waiting. */
    ahead(side: Side) { const st = stations[side]; return new THREE.Vector3(st.opX, OPEN.y + 0.15, side * (ACCESS_Z + 0.1)); },
    eye(side: Side) {
      const st = stations[side];
      const pos = st.upper.localToWorld(new THREE.Vector3(0, 0.79, 0.1));
      return { pos, target: st.focus.clone() };
    },
    resetStats() { stats = newStats(); },
    /** Field of view of the cameras (both openings). */
    setCameraFields(on: boolean) { for (const st of ST) st.fields.forEach(f => { f.visible = on; }); },
    /**
     * A camera of a side (fixed, or else the one that watches the box of the current order): where it is and where it
     * looks (world), and the box opening it checks on its image with its colour, when that box is in its half.
     */
    camera(side: Side, fixed?: 1 | -1) {
      const st = stations[side], t = st.tray, o = st.order;
      if (t && o) camPick[side] = cameraFor(boxPos(t.kind, o.box).x);
      const sx = fixed ?? camPick[side], pose = cameraPose(sx), tz = side * ACCESS_Z;
      // the image starts at the front of the lens (the body and lens would fill it)
      const dir = new THREE.Vector3(...pose.dir), pos = new THREE.Vector3(pose.pos[0], OPEN.y + pose.pos[1], tz + pose.pos[2]).addScaledVector(dir, 0.1);
      let roi: { corners: THREE.Vector3[]; color: number } | null = null;
      if (st.mark.visible && t && o && t.g.position.z * side > 0 && cameraFor(st.mark.position.x) === sx) {
        const i = st.mark.position, s = st.mark.scale, y = i.y + s.y / 2;
        roi = { corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new THREE.Vector3(i.x + (a * s.x) / 2, y, i.z + (b * s.z) / 2)), color: st.markMat.color.getHex() };
      }
      return { sx, pos, target: pos.clone().add(dir), up: new THREE.Vector3(...pose.up), roi };
    },
    setCutaway(on: boolean) { inner.visible = !on; cutMat.opacity = on ? 0.1 : 1; cutMat.transparent = on; cutMat.depthWrite = !on; cutMat.needsUpdate = true; },
  };
}
export type GridCell = ReturnType<typeof createGridCell>;
