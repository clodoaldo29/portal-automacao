// Grid E-parts · Denso (DNAZ): vertical warehouse for the SMD reels of the electronics stock. REAL SCALE (metres).
//
// One LOGIMAT (7.95 m, 52 trays of 4025 × 1323 mm) with a front and a rear tray column and the lift shaft between
// them. Every order follows the three checks of the project: the WMS (Athina) publishes it, the Conecthus gateway
// turns it into a WAMAS telegram, the LOGIMAT brings the tray to the access opening (the WAMAS screen shows the
// position and the light bar marks it), the operator takes or stores the reels, the four cameras over the opening
// check the cell (E-PART 2), and the confirmation (SDACK) closes the order and updates the stock.
//
// Axes: x along the tray width, z towards the operator (front of the machine at +z), y up.
// PROVISIONAL: footprint, lift speed and handling times (see model.ts).
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createAndons } from '../../sim/andon';
import { createRng } from '../../sim/des';
import { at, box, canvasTex, cyl, glow, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { mergeStatic } from '../../sim/merge';
import { clamp, ease } from '../../sim/math';
import { MACHINE, PROPOSTA_1, TRAY, cellsPerTray, liftTime, type Kind, type Layout } from './model';

// ---------- layout ----------
const HW = MACHINE.w / 2, HD = MACHINE.d / 2;
/** Tray column centres: rear (-z) and front (+z); the lift shaft is in the middle. */
const ZC = TRAY.d + 0.05;
const BASE_T = 0.025;
/** Height taken by one stored tray (load 180 mm + tray + clearance). */
const PITCH = 0.225;
/** Tray at the access opening (top of the tray base at about 0.88 m) and the window in the front panel. */
const OPEN_Y = 0.85, WIN = { y0: 0.78, y1: 1.62, w: 4.2 };
const REAR_Y0 = 0.35, FRONT_Y0 = 1.85, TOP_Y = 7.55;
/** Operator line, vision cameras and feeding cart. */
const OP_Z = HD + 0.42, CAM = { y: 1.98, z: HD + 0.26 };
/** The feeding cart stands at the operator's left, a little behind. */
const CART = { dx: -0.75, z: OP_Z + 0.3 };
/** Infrastructure row (control panel, UPS, batteries, transformer) and the air conditioning, right of the machine. */
export const INFRA_X = HW + 1.4, HVAC_X = HW + 3.0;

export interface GridParams {
  /** Lift top speed (m/s) and time to pull or push a tray between the lift and a column (s). */
  liftSpeed: number;
  extractS: number;
  /** Operator time per reel (take or store) and the camera check (s). */
  pickS: number;
  visionS: number;
  /** Small reels per order (large reels: one per order). */
  reels: number;
  /** Share of orders that store reels (the rest take them out to the SMD lines). */
  storeShare: number;
  /** Target orders per hour (OEE performance). */
  target: number;
  /** Simulate wrong picks: the operator takes from the cell next to the right one. */
  wrongPick: boolean;
}
export const DEFAULT_GRID: GridParams = { liftSpeed: 1.0, extractS: 5, pickS: 6, visionS: 1.5, reels: 2, storeShare: 0.3, target: 70, wrongPick: false };
export const WRONG_RATE = 0.12;
/** Share of orders for small reels (small reels are 84% of the reels the operation stores). */
const SMALL_SHARE = 0.84;

export type StepId = 'wms' | 'gateway' | 'wamas' | 'logimat' | 'operador' | 'visao' | 'sdack';
export const STEPS: { id: StepId; label: string }[] = [
  { id: 'wms', label: 'WMS (Athina) publica a ordem' },
  { id: 'gateway', label: 'Gateway Conecthus → telegrama WAMAS' },
  { id: 'wamas', label: 'WAMAS chama a bandeja' },
  { id: 'logimat', label: 'LOGIMAT traz a bandeja à abertura' },
  { id: 'operador', label: 'Operador retira ou armazena' },
  { id: 'visao', label: 'Visão confere a posição (E-PART 2)' },
  { id: 'sdack', label: 'Confirmação SDACK · saldo atualizado' },
];

export interface Order { id: number; type: 'retirada' | 'abastecimento'; tray: number; cell: number; n: number; wrong: boolean; step: StepId; ok: boolean | null }
export interface LogLine { id: number; text: string; ok: boolean }

export interface GridStats {
  t: number; orders: number; reels: number; checks: number; ng: number;
  accessSum: number; accessN: number; accessMax: number;
  liftT: number; opT: number; visionT: number; waitT: number;
}
const newStats = (): GridStats => ({ t: 0, orders: 0, reels: 0, checks: 0, ng: 0, accessSum: 0, accessN: 0, accessMax: 0, liftT: 0, opT: 0, visionT: 0, waitT: 0 });
export const ordersPerHour = (s: GridStats) => (s.t > 180 && s.orders >= 3 ? (s.orders / s.t) * 3600 : null);

interface Tray {
  id: number; kind: Kind; slotY: number; slotZ: number; name: string;
  g: THREE.Group; reels: THREE.InstancedMesh; fill: number[];
}
type Task = { dur: number; tick?: (u: number) => void; done?: () => void; busy?: 'lift' | 'op' | 'vision' };

/** Reel edge (seen from the side) and face textures, in light tones: the instance colour gives the reel colour. */
function reelTextures() {
  const [ce, ge] = mk(8, 64);
  ge.fillStyle = '#f4f6f8'; ge.fillRect(0, 0, 8, 64);
  ge.fillStyle = '#2c3138'; ge.fillRect(0, 9, 8, 46);
  const edge = canvasTex(ce);
  edge.wrapS = edge.wrapT = THREE.RepeatWrapping;
  const [cf, gf] = mk(128, 128);
  const c = (r: number, f: string) => { gf.fillStyle = f; gf.beginPath(); gf.arc(64, 64, r, 0, Math.PI * 2); gf.fill(); };
  c(64, '#f4f6f8'); c(54, '#3a4048'); c(30, '#dfe3e8'); c(12, '#9aa1a9'); c(5, '#30353c');
  gf.fillStyle = '#c9ced4';
  for (let i = 0; i < 3; i++) { gf.save(); gf.translate(64, 64); gf.rotate((i * Math.PI * 2) / 3); gf.fillRect(-4, 14, 8, 15); gf.restore(); }
  return { edge, face: canvasTex(cf) };
}

/** Text panel on a canvas (WAMAS touch screen, E-PART 2 dashboard). */
function screen(w: number, h: number) {
  const [c, g] = mk(w, h);
  const tex = canvasTex(c);
  return { c, g, tex, mat: new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }) };
}

export function createGridCell(scene: THREE.Scene, M: Materials, font: string, layout: Layout = PROPOSTA_1) {
  const params: GridParams = { ...DEFAULT_GRID };
  let stats = newStats();
  const rng = createRng(11);
  const andons = createAndons(M);
  const log: LogLine[] = [];

  const frameMat = std(0x3b4652, 0.5, 0.45), panelMat = std(0xe4e8ec, 0.2, 0.5, { transparent: true, opacity: 1 });
  const bandMat = std(0x24527e, 0.2, 0.45), trayMat = std(0x8d969f, 0.6, 0.38), hiveMat = std(0x7a5634, 0.05, 0.65);
  const railMat = std(0xa7afb7, 0.7, 0.35);

  // ---------- machine: frame, cladding (cut away to see inside), base and top ----------
  const machine = new THREE.Group();
  scene.add(machine);
  const statics = new THREE.Group();
  machine.add(statics);
  for (const sx of [-1, 1]) for (const sz of [-1, 0.0001, 1]) {
    const z = sz * (HD - 0.05);
    statics.add(at(box(0.09, MACHINE.h, 0.09, frameMat), sx * (HW - 0.05), MACHINE.h / 2, Math.abs(sz) < 0.5 ? 0 : z));
  }
  statics.add(at(box(MACHINE.w, 0.16, MACHINE.d, frameMat), 0, 0.08, 0));
  statics.add(at(box(MACHINE.w, 0.12, MACHINE.d, frameMat), 0, MACHINE.h - 0.06, 0));
  // top drive of the lift
  statics.add(at(box(1.2, 0.35, 0.6, M.dark), 0, MACHINE.h + 0.17, 0));
  // tray supports: one pair of rails per slot on each column
  const slotsRear: number[] = [], slotsFront: number[] = [];
  for (let y = REAR_Y0; y <= TOP_Y + 1e-6; y += PITCH) slotsRear.push(y);
  for (let y = FRONT_Y0; y <= TOP_Y + 1e-6; y += PITCH) slotsFront.push(y);
  for (const [zc, ys] of [[-ZC, slotsRear], [ZC, slotsFront]] as const) {
    for (const sx of [-1, 1]) {
      for (const dz of [-1, 1]) statics.add(at(box(0.05, TOP_Y - ys[0] + 0.3, 0.05, railMat), sx * (TRAY.w / 2 + 0.07), (TOP_Y + ys[0]) / 2, zc + dz * (TRAY.d / 2 - 0.05)));
      for (const y of ys) statics.add(at(box(0.05, 0.012, TRAY.d, railMat), sx * (TRAY.w / 2 + 0.045), y - 0.006, zc));
    }
  }
  // lift guide columns
  for (const sx of [-1, 1]) statics.add(at(box(0.12, MACHINE.h - 0.3, 0.16, M.aluDark), sx * (TRAY.w / 2 + 0.17), MACHINE.h / 2, 0));
  shadowify(statics);
  mergeStatic(statics);

  // cladding: back, left and the front around the window stay; the right side and the upper front fade (cutaway)
  const cutMat = std(0xe4e8ec, 0.2, 0.5, { transparent: true, opacity: 0.1, depthWrite: false });
  const clad = (w: number, h: number, d: number, x: number, y: number, z: number, cut = false) => {
    const m = at(box(w, h, d, cut ? cutMat : panelMat), x, y, z);
    if (!cut) shadowify(m);
    machine.add(m);
    return m;
  };
  clad(MACHINE.w, MACHINE.h - 0.3, 0.03, 0, MACHINE.h / 2, -HD);
  clad(0.03, MACHINE.h - 0.3, MACHINE.d, -HW, MACHINE.h / 2, 0);
  clad(0.03, MACHINE.h - 0.3, MACHINE.d, HW, MACHINE.h / 2, 0, true);
  clad(MACHINE.w, WIN.y0 - 0.16, 0.03, 0, (WIN.y0 + 0.16) / 2, HD);
  for (const s of [-1, 1]) clad(HW - WIN.w / 2, WIN.y1 - WIN.y0, 0.03, s * (WIN.w / 2 + (HW - WIN.w / 2) / 2), (WIN.y0 + WIN.y1) / 2, HD);
  clad(MACHINE.w, 0.5, 0.03, 0, WIN.y1 + 0.25, HD);
  clad(MACHINE.w, MACHINE.h - 0.3 - WIN.y1 - 0.5, 0.03, 0, (MACHINE.h + WIN.y1 + 0.5) / 2, HD, true);
  machine.add(at(box(MACHINE.w + 0.01, 0.14, 0.035, bandMat), 0, WIN.y1 + 0.42, HD + 0.002));
  // the window frame and the safety gate rail
  for (const y of [WIN.y0, WIN.y1]) machine.add(at(box(WIN.w + 0.06, 0.03, 0.06, M.dark), 0, y, HD + 0.01));
  for (const s of [-1, 1]) machine.add(at(box(0.03, WIN.y1 - WIN.y0, 0.06, M.dark), s * (WIN.w / 2 + 0.015), (WIN.y0 + WIN.y1) / 2, HD + 0.01));

  // ---------- trays with hives (colmeias) and reels ----------
  const tex = reelTextures();
  const reelSide = std(0xffffff, 0.05, 0.45, { map: tex.edge }), reelFace = std(0xffffff, 0.05, 0.45, { map: tex.face });
  const reelMats = [reelSide, reelFace, reelFace];
  const cellW = (k: Kind) => TRAY.w / layout.cols[k], cellD = (k: Kind) => TRAY.d / layout.rows[k];
  const reelD = { small: 0.177, large: 0.38 }, reelT = { small: 0.012, large: 0.03 };
  // small reels stand with the face to the operator (axis z); large reels lie flat (axis y)
  const smallGeo = new THREE.CylinderGeometry(reelD.small / 2, reelD.small / 2, 1, 20, 1).rotateX(Math.PI / 2);
  const largeGeo = new THREE.CylinderGeometry(reelD.large / 2, reelD.large / 2, 1, 28, 1);
  (reelSide.map as THREE.Texture).repeat.set(1, layout.perCell.small);
  function hiveGeo(k: Kind) {
    const parts: THREE.BufferGeometry[] = [];
    const h = k === 'small' ? 0.17 : 0.13;
    for (let i = 0; i <= layout.cols[k]; i++) parts.push(new THREE.BoxGeometry(0.005, h, TRAY.d).translate(-TRAY.w / 2 + i * cellW(k), BASE_T + h / 2, 0));
    for (let j = 0; j <= layout.rows[k]; j++) parts.push(new THREE.BoxGeometry(TRAY.w, h, 0.005).translate(0, BASE_T + h / 2, -TRAY.d / 2 + j * cellD(k)));
    return BufferGeometryUtils.mergeBufferGeometries(parts.map(p => p.toNonIndexed()))!;
  }
  const hive = { small: hiveGeo('small'), large: hiveGeo('large') };
  const trayGeo = BufferGeometryUtils.mergeBufferGeometries([
    new THREE.BoxGeometry(TRAY.w + 0.04, BASE_T, TRAY.d + 0.02).translate(0, BASE_T / 2, 0),
    ...[-1, 1].map(s => new THREE.BoxGeometry(TRAY.w + 0.04, 0.05, 0.012).translate(0, 0.025, s * (TRAY.d / 2 + 0.01))),
  ].map(p => p.toNonIndexed()))!;
  const REEL_COLORS = [0x2f6fd6, 0x2a2d33, 0xeef1f4, 0x4aa3df, 0x2f6fd6, 0x8fd0f0].map(c => new THREE.Color(c));
  const LARGE_COLORS = [0x2a2d33, 0x2f6fd6, 0xeef1f4].map(c => new THREE.Color(c));

  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
  const trays: Tray[] = [];
  const slotList: { y: number; z: number }[] = [...slotsRear.map(y => ({ y, z: -ZC })), ...slotsFront.map(y => ({ y, z: ZC }))];
  const kinds: Kind[] = [...Array(layout.trays.large).fill('large'), ...Array(layout.trays.small).fill('small')];
  kinds.forEach((kind, id) => {
    const slot = slotList[id];
    const g = new THREE.Group();
    g.add(new THREE.Mesh(trayGeo, trayMat), new THREE.Mesh(hive[kind], hiveMat));
    const n = cellsPerTray(layout, kind);
    const reels = new THREE.InstancedMesh(kind === 'small' ? smallGeo : largeGeo, reelMats, n);
    g.add(reels);
    shadowify(g);
    g.position.set(0, slot.y, slot.z);
    machine.add(g);
    const fill: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = layout.perCell[kind];
      fill.push(Math.round(p * (0.35 + 0.65 * rng())));
      reels.setColorAt(i, (kind === 'small' ? REEL_COLORS : LARGE_COLORS)[Math.floor(rng() * (kind === 'small' ? REEL_COLORS : LARGE_COLORS).length)]);
    }
    const t: Tray = { id, kind, slotY: slot.y, slotZ: slot.z, name: `B${String(id + 1).padStart(2, '0')}`, g, reels, fill };
    trays.push(t);
    for (let i = 0; i < n; i++) setCell(t, i);
  });

  /** Cell centre in tray coordinates. Row rows-1 is the front row (towards the operator). */
  function cellPos(kind: Kind, i: number) {
    const c = i % layout.cols[kind], r = Math.floor(i / layout.cols[kind]);
    return { x: -TRAY.w / 2 + (c + 0.5) * cellW(kind), z: -TRAY.d / 2 + (r + 0.5) * cellD(kind) };
  }
  function setCell(t: Tray, i: number) {
    const n = t.fill[i], p = cellPos(t.kind, i), len = Math.max(1e-4, n * reelT[t.kind]);
    if (t.kind === 'small') tmpP.set(p.x, BASE_T + reelD.small / 2 + 0.001, p.z);
    else tmpP.set(p.x, BASE_T + len / 2, p.z);
    tmpS.set(n ? 1 : 0, n ? (t.kind === 'small' ? 1 : len) : 0, n ? (t.kind === 'small' ? len : 1) : 0);
    t.reels.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
    t.reels.instanceMatrix.needsUpdate = true;
    if (t.reels.instanceColor) t.reels.instanceColor.needsUpdate = true;
  }

  // ---------- lift ----------
  const lift = new THREE.Group();
  lift.add(at(box(TRAY.w + 0.3, 0.05, 0.12, M.aluDark), 0, -0.03, -TRAY.d / 2 + 0.06), at(box(TRAY.w + 0.3, 0.05, 0.12, M.aluDark), 0, -0.03, TRAY.d / 2 - 0.06));
  for (const s of [-1, 1]) lift.add(at(box(0.1, 0.12, TRAY.d + 0.1, M.yellow), s * (TRAY.w / 2 + 0.12), -0.02, 0));
  lift.add(at(box(0.3, 0.08, 0.3, M.dark), 0, -0.08, 0)); // extractor carriage
  shadowify(lift);
  machine.add(lift);
  let liftY = OPEN_Y;
  lift.position.y = liftY;

  // ---------- access opening: light bar, vision cameras, WAMAS touch screen ----------
  const ledBar = at(box(WIN.w, 0.035, 0.04, M.dark), 0, WIN.y0 + 0.02, HD + 0.06);
  machine.add(ledBar);
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x3aa0ff, toneMapped: false });
  const led = at(box(1, 0.02, 0.012, ledMat), 0, WIN.y0 + 0.025, HD + 0.083);
  const ledGlow = glow(0x3aa0ff, 0.35);
  ledGlow.position.set(0, WIN.y0 + 0.03, HD + 0.1);
  machine.add(led, ledGlow);
  led.visible = ledGlow.visible = false;

  const cams: { pos: THREE.Vector3 }[] = [];
  const camBody = std(0x1e2329, 0.4, 0.4), lensMat = std(0x0a0c10, 0.6, 0.15);
  for (let i = 0; i < 4; i++) {
    const x = -TRAY.w / 2 + (i + 0.5) * (TRAY.w / 4);
    const g = new THREE.Group();
    // "mão francesa": horizontal arm out of the front panel with a diagonal brace
    g.add(at(box(0.05, 0.05, CAM.z - HD + 0.04, M.alu), 0, CAM.y + 0.1, (HD + CAM.z) / 2));
    const brace = at(box(0.035, 0.035, 0.36, M.alu), 0, CAM.y - 0.02, HD + 0.12);
    brace.rotation.x = -0.75;
    g.add(brace);
    const cam = at(box(0.07, 0.07, 0.12, camBody), 0, CAM.y, CAM.z);
    cam.rotation.x = 0.9;
    const lens = at(cyl(0.022, 0.022, 0.05, lensMat, 16), 0, -0.07, 0);
    cam.add(lens);
    g.add(cam);
    g.position.x = x;
    shadowify(g);
    machine.add(g);
    cams.push({ pos: new THREE.Vector3(x, CAM.y - 0.04, CAM.z - 0.03) });
  }
  const coneMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1, true), coneMat);
  cone.userData.noShadow = true;
  cone.visible = false;
  scene.add(cone);
  const markMat = new THREE.MeshBasicMaterial({ color: 0x3aa0ff, transparent: true, opacity: 0.35, depthWrite: false });
  const mark = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), markMat);
  const markEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x3aa0ff, toneMapped: false }));
  mark.add(markEdge);
  mark.userData.noShadow = true;
  mark.visible = false;
  scene.add(mark);

  // touch terminal on a post at the right of the window, with the andon on top
  const term = screen(512, 384);
  const post = new THREE.Group();
  post.position.set(WIN.w / 2 + 0.05, 0, HD + 0.35);
  post.add(at(box(0.08, 1.35, 0.08, M.aluDark), 0, 0.675, 0));
  const scr = at(box(0.36, 0.28, 0.04, M.black), 0, 1.4, 0);
  scr.rotation.x = -0.25;
  const face = at(new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.25), term.mat), 0, 0, 0.021);
  scr.add(face);
  post.add(scr);
  post.add(at(cyl(0.03, 0.03, 0.03, M.red, 16), 0.12, 1.2, 0.05));
  post.rotation.y = -0.35;
  shadowify(post);
  face.castShadow = false;
  scene.add(post);
  const andon = andons.make(post, 0, 1.58, 0);
  andon.state = 'run';

  function drawTerminal(o: Order | null, state: string, color = '#3aa0ff') {
    const g = term.g, W = 512, H = 384;
    g.fillStyle = '#0d1621'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1b2a3b'; g.fillRect(0, 0, W, 56);
    g.fillStyle = '#cfe0f2'; g.font = `700 30px ${font}`; g.textBaseline = 'middle';
    g.fillText('WAMAS · LOGIMAT', 18, 29);
    if (o) {
      const t = trays[o.tray], c = o.cell % layout.cols[t.kind], r = Math.floor(o.cell / layout.cols[t.kind]);
      g.fillStyle = '#ffffff'; g.font = `700 64px ${font}`;
      g.fillText(`Bandeja ${t.name}`, 18, 112);
      g.font = `600 40px ${font}`; g.fillStyle = '#9fc7ef';
      g.fillText(`Posição ${String.fromCharCode(65 + (layout.rows[t.kind] - 1 - r))}${c + 1}`, 18, 178);
      g.fillStyle = '#ffffff';
      g.fillText(`${o.type === 'retirada' ? 'Retirar' : 'Armazenar'} ${o.n} ${o.n > 1 ? 'rolos' : 'rolo'} ${t.kind === 'small' ? 'P' : 'G'}`, 18, 236);
    }
    g.fillStyle = color; g.fillRect(0, H - 76, W, 76);
    g.fillStyle = '#ffffff'; g.font = `700 34px ${font}`;
    g.fillText(state, 18, H - 38);
    term.tex.needsUpdate = true;
  }
  drawTerminal(null, 'Aguardando ordem', '#3b4652');

  // ---------- operator with the feeding cart ----------
  const op = new THREE.Group();
  const smock = std(0x2f5fa8, 0.0, 0.75), skin = std(0xc8a07e, 0.0, 0.7), pants = std(0x2a2f38, 0.0, 0.8);
  for (const s of [-1, 1]) op.add(at(box(0.13, 0.85, 0.16, pants), s * 0.1, 0.425, 0));
  op.add(at(box(0.42, 0.6, 0.24, smock), 0, 1.15, 0));
  op.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), skin), 0, 1.6, 0));
  op.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.white), 0, 1.63, 0));
  const arms: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const a = new THREE.Group();
    a.position.set(s * 0.26, 1.4, 0);
    a.add(at(box(0.09, 0.62, 0.1, smock), 0, -0.3, 0));
    a.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), skin), 0, -0.63, 0));
    op.add(a);
    arms.push(a);
  }
  op.rotation.y = Math.PI; // facing the machine (-z)
  shadowify(op);
  scene.add(op);
  const cart = new THREE.Group();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(at(box(0.03, 1.05, 0.03, M.alu), sx * 0.38, 0.6, sz * 0.24));
  for (const y of [0.3, 0.65, 1.0]) cart.add(at(box(0.8, 0.02, 0.5, M.cabinet), 0, y, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(at(cyl(0.04, 0.04, 0.03, M.black, 12), sx * 0.34, 0.05, sz * 0.2));
  const cartReels = new THREE.InstancedMesh(smallGeo, reelMats, 24);
  for (let i = 0; i < 24; i++) {
    const shelf = Math.floor(i / 12), k = i % 12;
    tmpP.set(-0.33 + (k % 6) * 0.13, 0.31 + shelf * 0.35 + reelD.small / 2, (Math.floor(k / 6) - 0.5) * 0.2);
    cartReels.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS.set(1, 1, 0.012 * 6)));
    cartReels.setColorAt(i, REEL_COLORS[(i * 5) % REEL_COLORS.length]);
  }
  cart.add(cartReels);
  shadowify(cart);
  scene.add(cart);
  let opX = 0;
  // reel in the operator's hand
  const hand = { small: new THREE.Mesh(smallGeo, reelMats), large: new THREE.Mesh(largeGeo, reelMats) };
  hand.small.scale.set(1, 1, reelT.small);
  hand.large.scale.set(1, reelT.large, 1);
  for (const h of Object.values(hand)) { h.visible = false; h.castShadow = true; scene.add(h); }

  // ---------- E-PART 2 dashboard (43" TV on a stand) ----------
  const dash = screen(1024, 576);
  const tv = new THREE.Group();
  tv.position.set(-HW - 1.5, 0, HD + 1.1);
  tv.rotation.y = 0.55;
  tv.add(at(box(0.06, 1.15, 0.06, M.aluDark), 0, 0.575, 0), at(box(0.5, 0.03, 0.4, M.aluDark), 0, 0.015, 0));
  tv.add(at(box(0.98, 0.57, 0.05, M.black), 0, 1.45, 0.03));
  tv.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.53), dash.mat), 0, 1.45, 0.056));
  shadowify(tv);
  scene.add(tv);

  // ---------- infrastructure: UPS (nobreak), batteries, transformer, control panel, air conditioning ----------
  const infra = new THREE.Group();
  const cab = std(0x2c3138, 0.3, 0.5), cabLight = std(0xd7dbe0, 0.25, 0.5);
  const unit = (w: number, h: number, d: number, x: number, z: number, mat: THREE.Material) => infra.add(at(box(w, h, d, mat), x, h / 2, z));
  // all on the right of the machine, in a row (front faces towards the machine, -x)
  unit(0.4, 1.9, 0.8, INFRA_X, -1.8, cabLight); // control panel: PLC, vision controllers
  infra.add(at(box(0.02, 0.12, 0.25, M.black), INFRA_X - 0.205, 1.5, -1.8));
  unit(0.41, 1.07, 0.81, INFRA_X, -0.75, cab); // UPS 30 kVA
  unit(0.47, 1.19, 0.78, INFRA_X, 0.15, cab); // battery cabinet
  unit(0.45, 0.755, 0.65, INFRA_X, 1.05, cabLight); // transformer 220 → 380 V
  const hvac = std(0xf2f4f6, 0.1, 0.5);
  for (const z of [-1.3, 1.3]) { unit(0.38, 1.85, 0.6, HVAC_X, z, hvac); infra.add(at(box(0.02, 0.25, 0.5, M.dark), HVAC_X - 0.2, 1.55, z)); }
  shadowify(infra);
  scene.add(infra);

  // ---------- orders and the machine cycle ----------
  let order: Order | null = null, nextId = 1;
  let atOpening: Tray | null = null;
  const tasks: Task[] = [];
  let cur: Task | null = null, curT = 0;
  let callT = 0;

  function newOrder(): Order {
    const kind: Kind = rng() < SMALL_SHARE ? 'small' : 'large';
    const store = rng() < params.storeShare;
    const n = kind === 'small' ? Math.max(1, Math.round(params.reels)) : 1;
    const list = trays.filter(t => t.kind === kind);
    const ok = (t: Tray, i: number) => (store ? t.fill[i] + n <= layout.perCell[kind] : t.fill[i] >= n);
    let tray = list[Math.floor(rng() * list.length)], cell = -1;
    for (let k = 0; k < 40 && cell < 0; k++) {
      const i = Math.floor(rng() * tray.fill.length);
      if (ok(tray, i)) cell = i;
      else if (k % 8 === 7) tray = list[Math.floor(rng() * list.length)];
    }
    if (cell < 0) cell = tray.fill.findIndex((_, i) => ok(tray, i));
    if (cell < 0) { cell = 0; tray.fill[0] = store ? 0 : layout.perCell[kind]; setCell(tray, 0); }
    return { id: nextId++, type: store ? 'abastecimento' : 'retirada', tray: tray.id, cell, n, wrong: params.wrongPick && rng() < WRONG_RATE, step: 'wms', ok: null };
  }

  const liftTo = (y: number, carry: Tray | null): Task => {
    let y0 = NaN;
    return {
      dur: Math.max(0.2, liftTime(y - liftY, params.liftSpeed)), busy: 'lift',
      tick: u => { if (Number.isNaN(y0)) y0 = liftY; liftY = y0 + (y - y0) * ease(u); if (carry) carry.g.position.y = liftY; },
      done: () => { liftY = y; if (carry) carry.g.position.y = y; },
    };
  };
  const slide = (t: Tray, z0: number, z1: number): Task => ({ dur: params.extractS, busy: 'lift', tick: u => { t.g.position.z = z0 + (z1 - z0) * ease(u); } });

  function worldCell(t: Tray, i: number) {
    const p = cellPos(t.kind, i);
    return new THREE.Vector3(p.x, t.g.position.y, t.g.position.z + p.z);
  }
  function showMark(t: Tray, i: number, color: number) {
    const w = worldCell(t, i);
    const h = t.kind === 'small' ? 0.19 : 0.14;
    mark.scale.set(cellW(t.kind) - 0.01, h, cellD(t.kind) - 0.01);
    mark.position.set(w.x, w.y + BASE_T + h / 2, w.z);
    markMat.color.setHex(color);
    (markEdge.material as THREE.LineBasicMaterial).color.setHex(color);
    mark.visible = true;
    led.scale.x = cellW(t.kind);
    led.position.x = ledGlow.position.x = w.x;
    ledMat.color.setHex(color);
    ledGlow.material.color.setHex(color);
    led.visible = ledGlow.visible = true;
  }
  function showCone(t: Tray, i: number, color: number) {
    const w = worldCell(t, i);
    const ci = clamp(Math.floor((w.x + TRAY.w / 2) / (TRAY.w / 4)), 0, 3);
    const from = cams[ci].pos, to = new THREE.Vector3(w.x, w.y + BASE_T + 0.1, w.z);
    const d = from.distanceTo(to);
    cone.scale.set(Math.max(cellW(t.kind), cellD(t.kind)) * 0.9, d, Math.max(cellW(t.kind), cellD(t.kind)) * 0.9);
    cone.position.copy(from).add(to).multiplyScalar(0.5);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
    coneMat.color.setHex(color);
    cone.visible = true;
  }

  function pushLog(o: Order, ok: boolean) {
    const t = trays[o.tray];
    const what = `#${o.id} ${o.type === 'retirada' ? 'Retirada' : 'Abastecimento'} · ${t.name} · ${o.n} ${t.kind === 'small' ? 'P' : 'G'}`;
    log.unshift({ id: o.id, ok, text: ok ? what : `${what} · posição errada barrada` });
    if (log.length > 6) log.length = 6;
  }

  /** Queue the whole cycle of the next order. */
  function plan() {
    const o = (order = newOrder());
    const t = trays[o.tray];
    tasks.push({ dur: 0.8, tick: () => { o.step = 'wms'; } });
    tasks.push({ dur: 0.6, tick: () => { o.step = 'gateway'; } });
    tasks.push({ dur: 0.4, tick: () => { o.step = 'wamas'; }, done: () => { callT = stats.t; drawTerminal(o, 'Bandeja a caminho', '#b7791f'); } });
    if (atOpening !== t) {
      const back = atOpening;
      if (back) {
        tasks.push({ ...slide(back, ZC, 0), tick: u => { o.step = 'logimat'; back.g.position.z = ZC * (1 - ease(u)); } });
        tasks.push({ dur: 0, done: () => tasks.unshift(liftTo(back.slotY, back), slide(back, 0, back.slotZ)) });
      }
      tasks.push({ dur: 0, tick: () => { o.step = 'logimat'; }, done: () => tasks.unshift(liftTo(t.slotY, null)) });
      tasks.push({ dur: 0, done: () => tasks.unshift(slide(t, t.slotZ, 0)) });
      tasks.push({ dur: 0, done: () => tasks.unshift(liftTo(OPEN_Y, t)) });
      tasks.push({ dur: 0, done: () => tasks.unshift(slide(t, 0, ZC)) });
      tasks.push({ dur: 0, done: () => { atOpening = t; } });
    }
    tasks.push({ dur: 0, done: () => {
      const a = stats.t - callT;
      stats.accessSum += a; stats.accessN++; stats.accessMax = Math.max(stats.accessMax, a);
      o.step = 'operador';
      drawTerminal(o, o.type === 'retirada' ? 'Retire na posição indicada' : 'Armazene na posição indicada');
      showMark(t, o.cell, 0x3aa0ff);
      const tx = clamp(worldCell(t, o.cell).x, -1.9, 1.9), x0 = opX;
      tasks.unshift({ dur: Math.max(0.3, Math.abs(tx - x0) / 0.9), busy: 'op', tick: u => { opX = x0 + (tx - x0) * ease(u); } });
    } });
    // the operator handles the reels (from the wrong cell when simulated), then the cameras check
    const handle = (cell: number) => {
      for (let k = 0; k < o.n; k++) tasks.push({ dur: params.pickS, busy: 'op', tick: u => animReel(o, t, cell, u), done: () => {
        hand.small.visible = hand.large.visible = false;
        t.fill[cell] = clamp(t.fill[cell] + (o.type === 'retirada' ? -1 : 1), 0, layout.perCell[t.kind]);
        setCell(t, cell);
      } });
    };
    const wrongCell = o.cell % layout.cols[t.kind] < layout.cols[t.kind] - 1 ? o.cell + 1 : o.cell - 1;
    if (o.wrong && (o.type === 'abastecimento' ? t.fill[wrongCell] + o.n <= layout.perCell[t.kind] : t.fill[wrongCell] >= o.n)) {
      handle(wrongCell);
      tasks.push({ dur: params.visionS, busy: 'vision', tick: () => { o.step = 'visao'; showCone(t, wrongCell, 0xef4444); showMark(t, wrongCell, 0xef4444); }, done: () => { stats.checks++; stats.ng++; pushLog(o, false); } });
      tasks.push({ dur: 4, busy: 'op', tick: () => { andon.state = 'alarm'; drawTerminal(o, 'NOK · posição errada, corrigir', '#c0392b'); }, done: () => { andon.state = 'run'; cone.visible = false; } });
      // put back into (or take back from) the wrong cell, then do it right
      for (let k = 0; k < o.n; k++) tasks.push({ dur: params.pickS * 0.7, busy: 'op', tick: u => animReel({ ...o, type: o.type === 'retirada' ? 'abastecimento' : 'retirada' }, t, wrongCell, u), done: () => {
        hand.small.visible = hand.large.visible = false;
        t.fill[wrongCell] = clamp(t.fill[wrongCell] + (o.type === 'retirada' ? 1 : -1), 0, layout.perCell[t.kind]);
        setCell(t, wrongCell);
      } });
      tasks.push({ dur: 0, done: () => { showMark(t, o.cell, 0x3aa0ff); drawTerminal(o, 'Refazer na posição indicada'); o.step = 'operador'; } });
    }
    handle(o.cell);
    tasks.push({ dur: params.visionS, busy: 'vision', tick: () => { o.step = 'visao'; showCone(t, o.cell, 0x22c55e); showMark(t, o.cell, 0x22c55e); }, done: () => { stats.checks++; } });
    tasks.push({ dur: 1, busy: 'op', tick: () => { o.step = 'sdack'; drawTerminal(o, 'OK · confirmado (SDACK)', '#1f9a5c'); }, done: () => {
      cone.visible = false; mark.visible = false; led.visible = ledGlow.visible = false;
      o.ok = true;
      stats.orders++; stats.reels += o.n;
      pushLog(o, true);
      drawTerminal(null, 'Aguardando ordem', '#3b4652');
    } });
  }

  /** Reel moving between the cell and the cart in front of the operator; the arms reach in. */
  function animReel(o: Order, t: Tray, cell: number, u: number) {
    const h = hand[t.kind];
    const c = worldCell(t, cell);
    const a = new THREE.Vector3(c.x, c.y + BASE_T + (t.kind === 'small' ? reelD.small / 2 : 0.15), c.z);
    const b = new THREE.Vector3(opX + CART.dx, 1.05 + reelD[t.kind] / 2, CART.z);
    const [p0, p1] = o.type === 'retirada' ? [a, b] : [b, a];
    const k = ease(u);
    h.position.lerpVectors(p0, p1, k);
    h.position.y += Math.sin(Math.PI * k) * 0.25;
    h.visible = u > 0.02 && u < 0.98;
    const reach = Math.sin(Math.PI * u);
    arms.forEach(arm => { arm.rotation.x = -reach * 1.25; });
  }

  // ---------- dashboard drawing ----------
  function stock(kind: Kind) {
    let n = 0, cap = 0;
    for (const t of trays) if (t.kind === kind) { for (const f of t.fill) n += f; cap += t.fill.length * layout.perCell[kind]; }
    return { n, cap };
  }
  function drawDash() {
    const g = dash.g, W = 1024, H = 576;
    g.fillStyle = '#0f1824'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#16324f'; g.fillRect(0, 0, W, 70);
    g.fillStyle = '#ffffff'; g.font = `700 38px ${font}`; g.textBaseline = 'middle';
    g.fillText('E-PART 2 · Grid E-parts', 24, 36);
    g.font = `600 26px ${font}`; g.fillStyle = '#9fc7ef';
    g.fillText('22,0 °C · 45% UR', W - 230, 36);
    const tile = (x: number, label: string, value: string, color = '#ffffff') => {
      g.fillStyle = '#18273a'; g.fillRect(x, 92, 230, 120);
      g.fillStyle = '#8aa4c0'; g.font = `600 22px ${font}`; g.fillText(label, x + 14, 116);
      g.fillStyle = color; g.font = `700 54px ${font}`; g.fillText(value, x + 14, 172);
    };
    tile(24, 'Ordens', String(stats.orders));
    tile(272, 'Rolos movimentados', String(stats.reels));
    tile(520, 'Checagens da visão', String(stats.checks));
    tile(768, 'Divergências barradas', String(stats.ng), stats.ng ? '#f0b33a' : '#45c584');
    g.font = `600 24px ${font}`;
    (['small', 'large'] as Kind[]).forEach((k, i) => {
      const s = stock(k), y = 250 + i * 58;
      g.fillStyle = '#cfe0f2'; g.fillText(k === 'small' ? 'Rolos P' : 'Rolos G', 24, y + 16);
      g.fillStyle = '#22354b'; g.fillRect(140, y, 380, 32);
      g.fillStyle = '#3aa0ff'; g.fillRect(140, y, (380 * s.n) / s.cap, 32);
      g.fillStyle = '#ffffff'; g.fillText(`${s.n.toLocaleString('pt-BR')} / ${s.cap.toLocaleString('pt-BR')}`, 536, y + 16);
    });
    g.fillStyle = '#8aa4c0'; g.font = `600 22px ${font}`; g.fillText('Últimas movimentações', 24, 384);
    log.slice(0, 5).forEach((l, i) => {
      g.fillStyle = l.ok ? '#45c584' : '#e48585'; g.fillRect(24, 404 + i * 34, 10, 24);
      g.fillStyle = '#e6eef7'; g.font = `500 24px ${font}`; g.fillText(l.text, 46, 417 + i * 34);
    });
    g.fillStyle = '#8aa4c0'; g.font = `600 22px ${font}`;
    g.fillText('FIFO · Aging · Curva ABC · Previsão de consumo', 560, 384);
    const abc = [0.62, 0.25, 0.13];
    ['A', 'B', 'C'].forEach((c, i) => {
      g.fillStyle = ['#3aa0ff', '#7fb8e8', '#b9d4ee'][i]; g.fillRect(560, 410 + i * 46, 380 * abc[i], 34);
      g.fillStyle = '#ffffff'; g.font = `700 24px ${font}`; g.fillText(c, 568, 427 + i * 46);
    });
    dash.tex.needsUpdate = true;
  }
  drawDash();

  // ---------- step ----------
  function step(dt: number) {
    stats.t += dt;
    let left = dt;
    while (left > 0) {
      if (!cur) {
        if (!tasks.length) plan();
        cur = tasks.shift()!;
        curT = 0;
        cur.tick?.(0);
      }
      const need = cur.dur - curT, use = Math.min(left, need);
      curT += use; left -= use;
      if (cur.busy === 'lift') stats.liftT += use; else if (cur.busy === 'op') stats.opT += use; else if (cur.busy === 'vision') stats.visionT += use;
      if (cur.dur > 0) cur.tick?.(Math.min(1, curT / cur.dur));
      if (curT >= cur.dur - 1e-9) { const c = cur; cur = null; c.done?.(); }
    }
    lift.position.y = liftY;
    op.position.set(opX, 0, OP_Z);
    cart.position.set(opX + CART.dx, 0, CART.z);
  }

  return {
    params, trays, andons, log, cutMat, machine,
    get stats() { return stats; },
    get order() { return order; },
    step, drawDash,
    stock,
    resetStats() { stats = newStats(); },
    setCutaway(on: boolean) { cutMat.opacity = on ? 0.1 : 1; cutMat.transparent = on; cutMat.depthWrite = !on; cutMat.needsUpdate = true; },
  };
}
export type GridCell = ReturnType<typeof createGridCell>;
