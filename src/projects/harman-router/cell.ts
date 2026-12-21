// HARMAN Smart Router · robotic cell in a U: 3 ICTs, 3 Routers and their supply, one robot in the middle. REAL SCALE (m).
//
// Plan (logic.ts, LAYOUT): pair 01 on the west side, pair 02 at the back (north), pair 03 on the east side, each with an
// ICT (fixture on top, a cover that slides over the board while it tests) and a SCHUNK Router (the loading tray in front
// slides into the machine for the cut). The open side of the U (south) holds the supply: one post per pair with the
// magazine loader (it lifts the next board to the top; the operator swaps magazines from outside), the output box (cut
// boards standing in slots) and the red NOK box. Robot on a pedestal in the middle, with a double gripper (heads A and
// B, 0.2 m apart): it brings the next board and takes the tested one in a single visit.
//
// The robot's decisions are the pure model's (logic.ts): this page only animates each step and checks that the arm,
// the gripper and the boards never touch anything (sim/robots/collision.ts). No shadows and nothing blinking.
// PROVISIONAL: machine sizes (estimated from HARMAN's drawing and photos), board sizes, move times.
import * as THREE from 'three';
import { at, box, canvasTex, cyl, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { armClearance, capsuleBoxGap, capsuleGap, linkCapsules, obstacleBox, orientedObstacle, type Capsule, type Obstacle } from '../../sim/robots/collision';
import { LED, makeCobot, poseAt, solve, upgradeArm, urTrack } from '../../sim/robots/ur-arm';
import { KR6_R1840, type URModel } from '../../sim/robots/ur-kinematics';
import { runSeq, type Pose, type Step } from '../../sim/sequencer';
import {
  BASE_CUT, BOX_SLOTS, DEFAULT_PARAMS, GRIP_D, HEAD_DZ, LAYOUT, MOTION, PEDESTAL, PRODUCTS, along, createCore, polar, stationPoint,
  type Core, type Head, type Job, type Op, type RobotId, type RouterParams, type Station, type Unit,
} from './logic';

/**
 * Robot of the 3D cell. KUKA: the base turned on its pedestal so the cycle's base turn sits in the middle of A1's range,
 * the gripper turned 180° on the flange (A6 ±350°), the level tool lifted a little while turning (`dip` < 0: a straight
 * wrist is singular). The UR20 is only in the scenario table: with the tool level its wrist 1 hangs 0.16 m under the
 * flange and hits the box table when it puts a board in the far slots.
 */
export const ROBOTS = {
  kr6: { label: 'KUKA KR 6 R1840-2', model: KR6_R1840, pedW: 0.42, dip: -0.3, iters: 45, baseYaw: 167, flip: true,
    limits: [[-170, 170], [-185, 65], [-137, 163], [-185, 185], [-120, 120], [-350, 350]] as [number, number][] },
} satisfies Partial<Record<RobotId, { label: string; model: URModel; pedW: number; dip: number; iters: number; baseYaw: number; flip: boolean; limits: [number, number][] }>>;
export type CellRobotId = keyof typeof ROBOTS;
/** Cage around the cell (the supply posts reach the south wall: magazines and boxes are swapped from outside). */
export const CAGE = { xw: -2.75, xe: 2.75, zn: -2.75, zs: 1.95, h: 2.0 };
let IK_ITERS: number | null = null;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface CellStats {
  t: number; robotT: number; waitT: number;
  maxIkErr: number; minClear: number; minClearAt: string;
  /** Marks at the last statistics reset (boards out, machine run time per pair). */
  mark: { boards: number[]; ict: number[]; router: number[]; nok: number[] };
}
const deg2rad = (d: number) => (d * Math.PI) / 180;
/** The board is let go this high over the bottom of its slot (it drops in: the gripper bar stays clear of the box floor). */
const BOX_DROP = 0.04;

export function createRouterCell(scene: THREE.Scene, M: Materials, font: string, robotId: CellRobotId = 'kr6') {
  const ROBOT = ROBOTS[robotId], MOT = MOTION[robotId], MOVE = MOT.move, TUCK = MOT.tuck, SAFE = MOT.safe;
  const params: RouterParams = structuredClone(DEFAULT_PARAMS);
  let core: Core = createCore(params);
  const obstacles: Obstacle[] = [];
  const white = std(0xeef0f2, 0.05, 0.55), grey = std(0xb9bec5, 0.3, 0.5);
  const schunkBlue = std(0x123a6b, 0.2, 0.45), glass = new THREE.MeshStandardMaterial({ color: 0x9fb8c8, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1, depthWrite: false });
  const ON_TOP = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  function plate(text: string, w: number, h: number, bg = '#ffffff', fg = '#0b2f55') {
    const [c, g] = mk(512, Math.max(32, Math.round((512 * h) / w)));
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    let size = c.height * 0.6;
    g.font = `700 ${size}px ${font}`;
    const tw = g.measureText(text).width;
    if (tw > c.width * 0.9) { size *= (c.width * 0.9) / tw; g.font = `700 ${size}px ${font}`; }
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height * 0.54);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTex(c), ...ON_TOP }));
  }
  const lampMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.3 });

  /**
   * A post facing the robot: its front centre at angle `deg`, distance `a`; local +z points to the robot, local x runs
   * toward smaller angles (u = −x). `part` adds a box (local centre and size) that is also an obstacle.
   */
  function post(deg: number, a: number) {
    const g = new THREE.Group(), p = polar(deg, a, 0);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = deg2rad(deg) - Math.PI / 2;
    scene.add(g);
    g.updateMatrixWorld(true);
    const part = (name: string, x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material | null) => {
      if (mat) g.add(at(box(w, h, d, mat), x, y, z));
      const c = g.localToWorld(new THREE.Vector3(x, y, z));
      obstacles.push(orientedObstacle(name, c.x, c.y, c.z, w, h, d, g.rotation.y));
    };
    return { g, part };
  }

  // ---------- ICT: cabinet, fixture on top, a cover that slides over the board while it tests ----------
  interface IctView { cover: THREE.Object3D; lamps: THREE.MeshStandardMaterial[] }
  const icts: IctView[] = [];
  const L = LAYOUT;
  for (let i = 0; i < 3; i++) {
    const I = L.ict, { g, part } = post(I.deg[i], I.a);
    const cab = std(0xe9ecef, 0.1, 0.5);
    part(`ICT 0${i + 1}`, 0, (I.top - 0.04) / 2, -I.d / 2, I.w, I.top - 0.04, I.d, cab);
    g.add(at(box(I.w + 0.01, 0.04, I.d + 0.01, std(0x8aa0b6, 0.2, 0.5)), 0, I.top - 0.02, -I.d / 2)); // grey-blue top
    part(`dispositivo do ICT 0${i + 1}`, 0, I.top + 0.015, -I.jigIn, 0.42, 0.03, 0.3, std(0x1d2026, 0.3, 0.55));
    // pins and the TERADYNE plate of the fixture (as in the photo)
    for (let k = 0; k < 8; k++) g.add(at(box(0.3, 0.004, 0.012, std(0x9aa1a9, 0.6, 0.3)), 0, I.top + 0.032, -I.jigIn - 0.1 + k * 0.028));
    const tp = plate('TERADYNE', 0.08, 0.016, '#1d2026', '#d4a73a'); tp.rotation.x = -Math.PI / 2; tp.position.set(0.15, I.top + 0.031, -I.jigIn + 0.11); g.add(tp);
    // cover: parked behind the fixture, slides over it while the board tests
    part(`guia da tampa do ICT 0${i + 1}`, 0, I.top + 0.05, -0.6, 0.46, 0.06, 0.2, grey);
    const cover = new THREE.Group();
    cover.add(at(box(0.44, 0.03, 0.32, std(0x5f6b78, 0.4, 0.4)), 0, 0, 0));
    cover.add(at(box(0.3, 0.02, 0.06, M.yellow), 0, 0.025, 0.1));
    cover.position.set(0, I.top + 0.075, -0.55);
    g.add(cover);
    // front: blue-framed panels with the work instructions, name plate, small stack light at the back corner
    for (const sx of [-0.18, 0.18]) g.add(at(box(0.26, 0.34, 0.006, std(0x2563eb, 0.1, 0.5)), sx, 0.5, 0.004));
    for (const sx of [-0.18, 0.18]) g.add(at(box(0.23, 0.3, 0.006, std(0xf8fafc, 0, 0.7)), sx, 0.5, 0.008));
    const np = plate(`ICT 0${i + 1}`, 0.22, 0.06); np.position.set(0, 0.78, 0.006); g.add(np);
    part(`coluna do ICT 0${i + 1}`, I.w / 2 - 0.05, I.top + 0.25, -I.d + 0.05, 0.04, 0.5, 0.04, M.alu);
    const lamps = [0x22c55e, 0xf59e0b].map((c, k) => { const m = lampMat(c); g.add(at(cyl(0.03, 0.03, 0.05, m, 16), I.w / 2 - 0.05, I.top + 0.54 + k * 0.055, -I.d + 0.05)); return m; });
    // monitor on the back corner, facing outward (maintenance side)
    part(`monitor do ICT 0${i + 1}`, -I.w / 2 + 0.2, I.top + 0.32, -I.d + 0.04, 0.36, 0.24, 0.04, M.black);
    part(`braço do monitor do ICT 0${i + 1}`, -I.w / 2 + 0.2, I.top + 0.1, -I.d + 0.04, 0.04, 0.2, 0.04, M.aluDark);
    for (const sx of [-1, 1]) for (const sz of [0, 1]) g.add(at(cyl(0.025, 0.025, 0.03, M.dark, 10), sx * (I.w / 2 - 0.06), 0.015, -0.06 - sz * (I.d - 0.12)));
    shadowify(g);
    icts.push({ cover, lamps });
  }

  // ---------- Router (SCHUNK depaneler): lower cabinet, upper cabin with a window, loading tray in front ----------
  interface RouterView { tray: THREE.Object3D; lamps: THREE.MeshStandardMaterial[]; trayU: number }
  const routers: RouterView[] = [];
  /** Router 02 is the newer generation (grey and blue); 01 and 03 the older one (white), as in the photos. */
  for (let i = 0; i < 3; i++) {
    const R = L.router, { g, part } = post(R.deg[i], R.a), newer = i === 1;
    const body = newer ? std(0xc9ced4, 0.25, 0.45) : white, trim = newer ? schunkBlue : std(0xdfe3e7, 0.1, 0.5);
    const tx = -R.trayU[i]; // local x of the tray (u = −x)
    part(`Router 0${i + 1}`, 0, 0.45, -R.d / 2, R.w, 0.9, R.d, body); // lower cabinet
    part(`Router 0${i + 1}`, 0, (1.0 + R.h) / 2, -R.d / 2 - 0.05, R.w, R.h - 1.0, R.d - 0.1, body); // upper cabin
    g.add(at(box(R.w - 0.02, 0.1, 0.02, M.black), 0, 0.95, -0.05)); // slot the tray slides through
    g.add(at(box(0.8, 0.55, 0.01, glass), -0.08, 1.4, -0.045)); // window
    g.add(at(box(0.84, 0.59, 0.006, std(0x3a3f47, 0.3, 0.5)), -0.08, 1.4, -0.052));
    g.add(at(box(0.5, 0.25, 0.3, std(0x6b7280, 0.5, 0.4)), -0.08, 1.35, -0.4)); // spindle head behind the glass
    if (newer) { g.add(at(box(R.w, 0.12, 0.012, trim), 0, 1.78, -0.044)); g.add(at(box(R.w, 0.45, 0.012, trim), 0, 0.55, 0.006)); }
    else for (const s of [-1, 1]) g.add(at(box(0.035, 1.8, 0.012, std(0x9aa1a9, 0.3, 0.5)), s * (R.w / 2 - 0.0175), 0.92, 0.006));
    const logo = plate('SCHUNK', 0.24, 0.06, '#123a6b', '#ffffff'); logo.position.set(-R.w / 2 + 0.2, 1.78, -0.035); g.add(logo);
    const np = plate(`ROUTER 0${i + 1}`, 0.3, 0.06); np.position.set(0.35, 1.78, -0.035); g.add(np);
    // loading tray: base and the pin fixture, slides into the machine
    const tray = new THREE.Group();
    tray.position.set(tx, 0, R.trayOut / 2);
    g.add(tray);
    tray.add(at(box(R.trayW, 0.05, R.trayOut, std(0x9aa1a9, 0.6, 0.35)), 0, R.trayY - 0.025, 0));
    for (let k = 0; k < 12; k++) tray.add(at(cyl(0.004, 0.004, 0.017, std(0xd1d5db, 0.8, 0.25), 8), -0.12 + (k % 6) * 0.048, R.trayY + 0.0085, -0.05 + Math.floor(k / 6) * 0.1));
    part(`bandeja da Router 0${i + 1}`, tx, R.trayY - 0.025, R.trayOut / 2, R.trayW, 0.05, R.trayOut, null);
    part(`guia da bandeja da Router 0${i + 1}`, tx, (R.trayY - 0.05) / 2, R.trayOut / 2, R.trayW - 0.06, R.trayY - 0.05, R.trayOut - 0.04, grey);
    // stack light on the roof
    g.add(at(cyl(0.015, 0.015, 0.12, M.alu, 8), R.w / 2 - 0.15, R.h + 0.06, -0.3));
    const lamps = [0x22c55e, 0xf59e0b].map((c, k) => { const m = lampMat(c); g.add(at(cyl(0.035, 0.035, 0.06, m, 16), R.w / 2 - 0.15, R.h + 0.15 + k * 0.065, -0.3)); return m; });
    shadowify(g);
    routers.push({ tray, lamps, trayU: R.trayU[i] });
  }

  // ---------- supply posts (open side of the U): output box, NOK box, magazine loader ----------
  const S = L.supply;
  const nextBoard: THREE.Object3D[] = [];
  for (let i = 0; i < 3; i++) {
    const { g, part } = post(S.deg[i], S.a);
    // aluminium table under the box and the NOK box
    const tableTop = S.box.floor - 0.03;
    for (const sx of [-1, 1]) for (const sz of [0, 1]) g.add(at(box(0.035, tableTop, 0.035, M.alu), sx * (S.w / 2 - 0.02), tableTop / 2, -0.03 - sz * 0.33));
    part(`mesa do abastecimento ${i + 1}`, 0, tableTop - 0.015, -0.2, S.w, 0.03, 0.4, M.aluDark);
    // output box (bandeja PCBA): hollow, slots across; the boards stand in them
    const bx0 = -S.box.u1, bx1 = -S.box.u0, bz0 = -S.box.v1, bz1 = -S.box.v0, bh = S.box.top - S.box.floor + 0.02, by = S.box.floor - 0.02 + bh / 2;
    const boxMat = std(0x16181c, 0.2, 0.6);
    part(`caixa de saída ${i + 1}`, (bx0 + bx1) / 2, S.box.floor - 0.01, (bz0 + bz1) / 2, bx1 - bx0, 0.02, bz1 - bz0, boxMat); // floor
    // open towards the robot (a low lip only): the gripper bar stands behind the board it puts into the nearest slots
    part(`caixa de saída ${i + 1}`, (bx0 + bx1) / 2, by, bz0 + 0.005, bx1 - bx0, bh, 0.01, boxMat);
    part(`caixa de saída ${i + 1}`, (bx0 + bx1) / 2, S.box.floor - 0.005, bz1 - 0.005, bx1 - bx0, 0.03, 0.01, boxMat);
    for (const x of [bx0 + 0.005, bx1 - 0.005]) part(`caixa de saída ${i + 1}`, x, by, (bz0 + bz1) / 2, 0.01, bh, bz1 - bz0 - 0.02, boxMat);
    for (let k = 0; k <= BOX_SLOTS; k++) g.add(at(box(0.008, 0.025, 0.004, boxMat), bx0 + 0.014, S.box.floor + 0.012, slotZ(k) + 0.006));
    // NOK box: red, with a slot in the lid
    const red = std(0xc93636, 0.1, 0.5), nx0 = -S.nok.u1, nx1 = -S.nok.u0, nz0 = -S.nok.v1, nz1 = -S.nok.v0;
    part(`caixa NOK ${i + 1}`, (nx0 + nx1) / 2, (tableTop + S.nok.top) / 2, (nz0 + nz1) / 2, nx1 - nx0, S.nok.top - tableTop, nz1 - nz0, red);
    g.add(at(box(nx1 - nx0 - 0.03, 0.004, nz1 - nz0 - 0.04, std(0x050608, 0.2, 0.9)), (nx0 + nx1) / 2, S.nok.top + 0.002, (nz0 + nz1) / 2));
    const nk = plate('NOK', 0.08, 0.03, '#c93636', '#ffffff'); nk.position.set((nx0 + nx1) / 2, S.nok.top - 0.04, nz1 + 0.001); g.add(nk);
    // magazine loader: grey cabinet with the magazine behind it (swapped from outside), the next board lifted to the top
    const mz0 = -S.mag.v1, mz1 = -S.mag.v0;
    part(`carregador de magazine ${i + 1}`, 0, S.mag.top / 2, (mz0 + mz1) / 2, S.w - 0.02, S.mag.top, mz1 - mz0, std(0xd7dbe0, 0.2, 0.5));
    g.add(at(box(0.26, 0.02, 0.2, M.black), 0, S.mag.top + 0.0, -S.mag.pickV)); // lift plate under the board
    g.add(at(box(S.w - 0.06, 0.5, 0.16, std(0x111317, 0.2, 0.6)), 0, S.mag.top - 0.35, mz0 - 0.08)); // magazine (outside face)
    for (let k = 0; k < 14; k++) g.add(at(box(S.w - 0.08, 0.004, 0.17, std(0x3b414a, 0.3, 0.5)), 0, S.mag.top - 0.58 + k * 0.032, mz0 - 0.08));
    part(`magazine ${i + 1}`, 0, S.mag.top - 0.35, mz0 - 0.08, S.w - 0.06, 0.5, 0.16, null);
    const lp = plate(`ABASTECIMENTO · PAR 0${i + 1}`, 0.36, 0.05); lp.position.set(0, 0.55, mz1 + 0.001); g.add(lp);
    shadowify(g);
    // the next board waiting on the lift (drawn by product, refreshed by the page)
    const nb = new THREE.Group();
    nb.position.copy(g.localToWorld(new THREE.Vector3(0, S.mag.boardY, -S.mag.pickV)));
    nb.rotation.y = deg2rad(S.deg[i]) + Math.PI / 2;
    scene.add(nb);
    nextBoard.push(nb);
  }
  /** Local z of slot k of an output box (post frame): filled from the back, so the gripper never passes over a board. */
  function slotZ(k: number) { return -S.box.v1 + 0.025 + k * ((S.box.v1 - S.box.v0 - 0.05) / BOX_SLOTS); }

  // ---------- cage (mesh panels; a door on the west part of the south wall) ----------
  const cage = new THREE.Group();
  scene.add(cage);
  {
    const [mc, mg] = mk(128, 128);
    mg.clearRect(0, 0, 128, 128);
    mg.strokeStyle = 'rgba(30,34,40,0.9)'; mg.lineWidth = 3;
    for (let i = 0; i <= 128; i += 16) { mg.beginPath(); mg.moveTo(i, 0); mg.lineTo(i, 128); mg.stroke(); mg.beginPath(); mg.moveTo(0, i); mg.lineTo(128, i); mg.stroke(); }
    const meshTex = canvasTex(mc);
    meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
    const C = CAGE, frame = std(0xf2c230, 0.15, 0.45), postM = std(0x22252b, 0.3, 0.5);
    const panel = (x0: number, z0: number, x1: number, z1: number, y0 = 0.05, y1 = C.h) => {
      const len = Math.hypot(x1 - x0, z1 - z0), hh = y1 - y0;
      const tex = meshTex.clone(); tex.needsUpdate = true; tex.repeat.set(len / 0.24, hh / 0.24);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, hh), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 }));
      p.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      p.userData.noShadow = true;
      cage.add(p);
      const fr = new THREE.Group(); fr.position.copy(p.position); fr.rotation.y = p.rotation.y;
      for (const s of [-1, 1]) fr.add(at(box(len, 0.03, 0.025, frame), 0, s * (hh / 2 - 0.015), 0));
      cage.add(fr);
      obstacles.push(obstacleBox('gaiola', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, hh, Math.abs(z1 - z0) + 0.03));
    };
    panel(C.xw, C.zn, C.xe, C.zn); panel(C.xw, C.zn, C.xw, C.zs); panel(C.xe, C.zn, C.xe, C.zs);
    // south wall: between the supply posts (their magazines face out through it) and a door west of them
    const sp = S.deg.map(d => polar(d, S.a + S.d / 2, 0).x).sort((a, b) => a - b), half = S.w / 2 + 0.03;
    const door = [C.xw + 0.4, C.xw + 1.3];
    panel(C.xw, C.zs, door[0], C.zs); panel(door[1], C.zs, sp[0] - half - 0.25, C.zs);
    panel(sp[2] + half + 0.25, C.zs, C.xe, C.zs);
    for (const [x0, x1] of [[sp[0] + half, sp[1] - half], [sp[1] + half, sp[2] - half]]) if (x1 - x0 > 0.05) panel(x0, C.zs, x1, C.zs);
    for (const [x, z] of [[C.xw, C.zn], [C.xe, C.zn], [C.xw, C.zs], [C.xe, C.zs], [door[0], C.zs], [door[1], C.zs]]) cage.add(at(box(0.05, C.h + 0.04, 0.05, postM), x, (C.h + 0.04) / 2, z));
    // door leaf (closed) with the guard-locking switch
    panel(door[0] + 0.04, C.zs + 0.04, door[1] - 0.04, C.zs + 0.04, 0.06, C.h - 0.04);
    cage.add(at(box(0.06, 0.16, 0.08, M.yellow), door[1] - 0.1, 1.3, C.zs + 0.09));
    const sign = plate('PERIGO · ROBÔ EM OPERAÇÃO', 0.55, 0.09, '#f2c230', '#111111'); sign.position.set((door[0] + door[1]) / 2, 1.75, C.zs + 0.08); cage.add(sign);
  }
  const cageObstacles = new Set(obstacles.filter(o => o.name === 'gaiola'));

  // ---------- robot and double gripper ----------
  const arm = makeCobot(scene, M, { x: 0, z: 0, L1: 0.61, L2: 0.57, ped: PEDESTAL[robotId], pedW: ROBOT.pedW });
  arm.tool.rotation.order = 'YXZ';
  const gripper = new THREE.Group();
  arm.mount.add(gripper);
  gripper.add(at(cyl(0.045, 0.045, 0.04, M.aluDark, 20), 0, -0.02, 0));
  gripper.add(at(box(0.08, 0.05, 0.26, std(0x2d3a4a, 0.3, 0.45)), 0, -0.065, 0)); // bar carrying the two heads
  gripper.add(at(box(0.05, 0.03, 0.03, M.blue), 0.05, -0.05, 0)); // valve block
  const heads: Record<Head, { g: THREE.Group; fingers: THREE.Object3D[]; target: number }> = { A: null!, B: null! };
  for (const h of ['A', 'B'] as Head[]) {
    const g = new THREE.Group();
    g.position.z = h === 'A' ? HEAD_DZ : -HEAD_DZ;
    gripper.add(g);
    g.add(at(box(0.07, 0.04, 0.05, std(h === 'A' ? 0x3f6aa1 : 0x4b5563, 0.3, 0.45)), 0, -0.11, 0));
    g.add(at(box(0.2, 0.012, 0.03, M.alu), 0, -0.136, 0)); // finger rail
    const fingers = [-1, 1].map(s => { const f = new THREE.Group(); f.add(at(box(0.012, 0.06, 0.03, M.aluDark), 0, -0.171, 0)); f.add(at(box(0.004, 0.012, 0.028, M.rubber), -s * 0.008, -0.195, 0)); f.position.x = s * 0.115; g.add(f); return f; });
    heads[h] = { g, fingers, target: 0.115 };
  }
  shadowify(gripper);
  const sh = () => arm.shoulderY;
  const flangePose = (p: Pose): Pose => (ROBOT.flip ? [p[0], p[1], p[2], -(p[3] ?? 0), (p[4] ?? 0) + Math.PI] : p);
  const idle: Pose = [-Math.PI / 2, TUCK, SAFE - sh(), 0, 0];
  upgradeArm(scene, arm, idle, ROBOT.model);
  if (ROBOT.baseYaw || ROBOT.flip) {
    const ur = arm.ur!, yaw = deg2rad(ROBOT.baseYaw);
    ur.root.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), yaw);
    ur.root.updateMatrixWorld(true);
    ur.rootM.copy(ur.root.matrixWorld);
    ur.q[0] -= yaw;
    if (ROBOT.flip) {
      const adapter = arm.mount.parent!, flip = new THREE.Object3D();
      flip.rotation.y = Math.PI;
      adapter.add(flip);
      flip.add(arm.mount);
      ur.q[5] -= Math.PI;
    }
    urTrack(arm, flangePose(idle), 250);
  }
  const q0 = arm.ur!.q.slice();

  // ---------- poses ----------
  const wrapNear = (a: number, ref: number) => a + 2 * Math.PI * Math.round((ref - a) / (2 * Math.PI));
  /** Pose with the base turn kept inside one turn that never crosses BASE_CUT (the tool yaw turns with it). */
  const near = (p: Pose): (() => Pose) => () => {
    const q = p.slice();
    let k = 0;
    while (q[0] + k > BASE_CUT) k -= 2 * Math.PI;
    while (q[0] + k <= BASE_CUT - 2 * Math.PI) k += 2 * Math.PI;
    q[0] += k; q[4] += k;
    return q;
  };
  /** Board-holding point of a station for head h, `dy` above it (the box: the slot of its next board). */
  function stationTarget(s: Station) {
    if (s.at !== 'box') return stationPoint(s);
    const p = core.pairs[s.pair], deg = S.deg[s.pair], u = (S.box.u0 + S.box.u1) / 2;
    const w = sizeOf(p.product!.id)[1];
    return { deg, u, ...along(deg, S.a - slotZ(p.boxFill % BOX_SLOTS), u, S.box.floor + w / 2 + BOX_DROP) };
  }
  /** Tool down, head h over the point; the boards' long side along the post (tangent). */
  function headPose(s: Station, h: Head, dy: number): Pose {
    const p = stationTarget(s), phi = deg2rad(p.deg);
    if (s.at === 'box') {
      // tool level, pointing out of the cell: head A (the lower one) puts the board into the slot
      const ex = Math.cos(phi), ez = -Math.sin(phi);
      const f = poseAt(arm, p.x - ex * GRIP_D, p.z - ez * GRIP_D, p.y + HEAD_DZ + dy);
      return [f[0], f[1], f[2], Math.PI / 2, wrapNear(phi - Math.PI / 2, f[0] - Math.PI / 2)];
    }
    const psi = phi + Math.PI / 2; // head A on the outer side, the boards' long side along the post
    const sz = h === 'A' ? HEAD_DZ : -HEAD_DZ, ox = Math.sin(psi) * sz, oz = Math.cos(psi) * sz;
    const f = poseAt(arm, p.x - ox, p.z - oz, p.y + GRIP_D + dy);
    return [f[0], f[1], f[2], 0, wrapNear(psi, f[0] + Math.PI / 2)];
  }
  const travelTilt = (t: number) => (t > 1 ? t - ROBOT.dip : t);
  const reach = (a: Pose, b: Pose) => Math.hypot(b[1] - a[1], b[2] - a[2]);
  const actor = { seq: [] as Step[], pose: idle.slice() };
  const travel = (target: Pose): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - sh()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => MOVE * (0.25 + reach(a, b) * 1.5) },
    { toFn: () => { const t = near(target)(); return [t[0], TUCK, SAFE - sh(), travelTilt(t[3]), t[3] > 1 ? t[0] - Math.PI / 2 : t[4]]; }, durFn: (a, b) => MOVE * (0.3 + Math.max(Math.abs(b[0] - a[0]) * 0.4, Math.abs(b[4] - a[4] - (b[0] - a[0])) * 0.3)) },
    { toFn: near(target), durFn: (a, b) => MOVE * (0.3 + reach(a, b) * 1.5) },
  ];
  const dwell = (dur: number): Step => ({ toFn: () => actor.pose.slice(), dur });
  const ABOVE = 0.12;
  /** Where the tool is now (the station and the head), to skip the pull-in between two steps at the same station. */
  let at_: { key: string } | null = null;
  const keyOf = (s: Station) => `${s.pair}:${s.at}`;
  const fingerOpen = (h: Head) => { heads[h].target = 0.115; };
  const fingerClose = (h: Head) => { const c = core.held[h]; heads[h].target = c ? carriedLen(c.u, c.idx.length) / 2 + 0.005 : 0.115; };

  /** Steps of one robot step of the job. */
  function stepsOf(op: Op): Step[] {
    const s = op.st, h = op.head, same = at_?.key === keyOf(s), out: Step[] = [];
    const aboveP = () => headPose(s, h, op.kind === 'drop' ? 0.1 : ABOVE);
    out.push(...(same ? [{ toFn: () => near(aboveP())(), dur: MOVE * 0.35 }] : travel(aboveP())));
    out.push({ fn: () => { at_ = { key: keyOf(s) }; } });
    if (op.kind === 'wait') { out.push({ until: op.until! }); return out; }
    if (op.until) out.push({ until: op.until });
    if (op.kind === 'pick') {
      out.push({ fn: () => fingerOpen(h) });
      out.push({ toFn: () => near(headPose(s, h, 0.002))(), dur: MOVE * 0.45 });
      out.push({ fn: () => { op.eff(); fingerClose(h); sync(); } }, dwell(0.25));
    } else if (op.kind === 'drop') {
      out.push({ fn: () => { fingerOpen(h); op.eff(); sync(); } }, dwell(0.25));
    } else {
      out.push({ toFn: () => near(headPose(s, h, 0.004))(), dur: MOVE * 0.45 });
      out.push({ fn: () => { fingerOpen(h); op.eff(); sync(); } }, dwell(0.25));
    }
    out.push({ toFn: () => near(aboveP())(), dur: MOVE * 0.4 });
    return out;
  }
  const home = (): Step[] => [{ toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - sh()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => MOVE * (0.25 + reach(a, b) * 1.5), ready: true }];

  // ---------- boards ----------
  const boardGeo = new Map<string, THREE.BufferGeometry>();
  const pcb = std(0x1f6f3a, 0.1, 0.55), conn = std(0xeadfc8, 0.05, 0.6), chip = std(0x15171b, 0.2, 0.45), brown = std(0x7a4b2a, 0.1, 0.6);
  const tagMats = new Map<number, THREE.Material>();
  const sizeOf = (id: keyof typeof PRODUCTS) => PRODUCTS[id].size;
  /** One cut board (piece) of a product, long side along x, centred, lying flat. */
  function pieceMesh(u: Unit) {
    const [l, w] = sizeOf(u.product), pl = l / u.n, key = `${pl.toFixed(4)}x${w}`;
    let geo = boardGeo.get(key);
    if (!geo) { geo = new THREE.BoxGeometry(pl - 0.002, 0.0016, w); boardGeo.set(key, geo); }
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, pcb));
    g.add(at(box(Math.min(0.03, pl * 0.3), 0.012, 0.018, conn), pl * 0.2, 0.0068, -w * 0.25));
    g.add(at(box(Math.min(0.02, pl * 0.2), 0.01, 0.014, brown), pl * 0.2 + 0.03 > pl / 2 ? -pl * 0.1 : pl * 0.2 + 0.03, 0.0058, -w * 0.25));
    g.add(at(box(Math.min(0.025, pl * 0.3), 0.003, 0.025, chip), -pl * 0.15, 0.0023, w * 0.15));
    let tm = tagMats.get(PRODUCTS[u.product].color);
    if (!tm) { tm = std(PRODUCTS[u.product].color, 0.1, 0.5); tagMats.set(PRODUCTS[u.product].color, tm); }
    g.add(at(box(pl * 0.5, 0.0005, 0.008, tm), 0, 0.0011, w / 2 - 0.008));
    scene.add(g);
    return g;
  }
  /** Length taken by k pieces of a unit side by side (the gripper closes on their ends). */
  function carriedLen(u: Unit, k: number) { return (sizeOf(u.product)[0] / u.n) * k; }
  const views = new Map<number, { u: Unit; pieces: THREE.Group[]; loc: string[] }>();
  const dropping: { g: THREE.Object3D; t: number }[] = [];
  /** Place every board where the model says it is (called after each gripper action and every frame for the trays). */
  function sync() {
    const live = new Set(core.units.map(u => u.id));
    for (const [id, v] of views) if (!live.has(id)) {
      v.pieces.forEach((g, i) => { if (v.loc[i] === 'nok' || v.u.loc[i] === 'nok') dropping.push({ g, t: 0 }); else scene.remove(g); });
      views.delete(id);
    }
    for (const u of core.units) {
      let v = views.get(u.id);
      if (!v) { v = { u, pieces: Array.from({ length: u.n }, () => pieceMesh(u)), loc: Array(u.n).fill('') }; views.set(u.id, v); }
      const view = v;
      u.loc.forEach((loc, i) => {
        const g = view.pieces[i], key = loc === 'box' ? `box${u.slot[i]}` : loc;
        if (view.loc[i] === key && loc !== 'router' && loc !== 'ict') return;
        view.loc[i] = key;
        placePiece(u, i, g);
      });
    }
  }
  function placePiece(u: Unit, i: number, g: THREE.Group) {
    const loc = u.loc[i], [l] = sizeOf(u.product), pl = l / u.n;
    if (loc === 'A' || loc === 'B') {
      const c = core.held[loc]!, j = c.idx.indexOf(i), k = c.idx.length;
      heads[loc].g.add(g);
      g.position.set((j - (k - 1) / 2) * pl, -GRIP_D, 0);
      g.rotation.set(0, 0, 0);
      return;
    }
    if (g.parent !== scene) scene.attach(g);
    if (loc === 'box') {
      const deg = S.deg[u.pair], w = sizeOf(u.product)[1], uu = (S.box.u0 + S.box.u1) / 2;
      const p = along(deg, S.a - slotZ(u.slot[i]), uu, S.box.floor + w / 2 + 0.001);
      g.position.set(p.x, p.y, p.z);
      g.rotation.set(0, 0, 0); g.rotation.order = 'YXZ'; g.rotation.y = deg2rad(deg) - Math.PI / 2; g.rotation.x = Math.PI / 2;
      return;
    }
    if (loc === 'nok') { g.visible = false; return; }
    const st = stationPoint({ pair: u.pair, at: loc === 'ict' ? 'ict' : loc === 'router' ? 'router' : 'mag' });
    const deg = st.deg, phi = deg2rad(deg), tx = -Math.sin(phi), tz = -Math.cos(phi);
    const cutGap = u.cut ? 0.004 : 0;
    const off = (i - (u.n - 1) / 2) * (pl + cutGap);
    let x = st.x + tx * off, z = st.z + tz * off, y = st.y;
    if (loc === 'router') { const d = trayIn[u.pair]; x += Math.cos(phi) * d; z += -Math.sin(phi) * d; }
    if (loc === 'ict') y -= 0.003;
    g.position.set(x, y, z);
    g.rotation.order = 'YXZ'; g.rotation.set(0, deg2rad(deg) + Math.PI / 2, 0);
  }
  /** How far each Router tray has slid into its machine (m). */
  const trayIn = [0, 0, 0];
  const TRAY_RUN = 0.55, TRAY_T = 1.4;

  // ---------- collision check ----------
  let cageOn = true;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3();
  /** The gripper as capsules: the bar, each head with its fingers (and what it holds). */
  function toolCapsules(): Capsule[] {
    gripper.updateWorldMatrix(true, true);
    const cap = (o: THREE.Object3D, a: [number, number, number], b: [number, number, number], r: number): Capsule => ({ a: o.localToWorld(_a.set(...a)).clone(), b: o.localToWorld(_b.set(...b)).clone(), r, link: 7 });
    const out = [cap(gripper, [0, -0.065, -0.13], [0, -0.065, 0.13], 0.045)];
    for (const h of ['A', 'B'] as Head[]) {
      const c = core.held[h], half = c ? carriedLen(c.u, c.idx.length) / 2 + 0.004 : 0.115;
      out.push(cap(heads[h].g, [-half, -0.175, 0], [half, -0.175, 0], 0.022));
    }
    return out;
  }
  const LINK = ['base', 'coluna', 'braço', 'cotovelo', 'antebraço', 'punho', 'flange', 'garra'];
  function checkClearance(stats: CellStats) {
    const obs = cageOn ? obstacles : obstacles.filter(o => !cageObstacles.has(o));
    const c = armClearance(arm, obs);
    if (c.min < stats.minClear) { stats.minClear = c.min; stats.minClearAt = `${c.name} (${c.part})`; }
    for (const k of [...linkCapsules(arm, 0), ...toolCapsules()]) for (const o of obs) {
      const d = capsuleBoxGap(k, o);
      if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `${o.name} (${LINK[k.link] ?? 'garra'})`; }
    }
    const caps = linkCapsules(arm, 0.005);
    for (const a of caps) for (const b of caps) if (b.link - a.link >= 3) {
      const d = capsuleGap(a, b);
      if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `o próprio braço (${LINK[a.link]} × ${LINK[b.link]})`; }
    }
  }

  // ---------- state, statistics ----------
  const newStats = (): CellStats => ({
    t: 0, robotT: 0, waitT: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '',
    mark: { boards: core.pairs.map(p => p.boards), ict: core.pairs.map(p => p.ict.runT), router: core.pairs.map(p => p.router.runT), nok: core.pairs.map(p => p.nok) },
  });
  let stats = newStats();
  let job: Job | null = null, waiting = false;

  /** The next board on each loader: the product of its pair (none when the pair is off). */
  function drawNext() {
    nextBoard.forEach((nb, i) => {
      nb.clear();
      const p = core.pairs[i];
      if (!p.product) return;
      const u = { product: p.product.id, n: Math.max(1, Math.round(params.cut[p.product.id])) } as Unit;
      for (let k = 0; k < u.n; k++) { const g = pieceMesh(u); scene.remove(g); g.position.x = (k - (u.n - 1) / 2) * (p.product.size[0] / u.n); nb.add(g); }
    });
  }

  // ---------- step ----------
  let checkT = 0;
  function step(dt: number) {
    stats.t += dt;
    core.step(dt);
    // robot: the next step of its job, a new job, or back to the middle
    if (actor.seq.every(s => s.ready)) {
      let op: Op | null = null;
      while (!op) {
        if (!job) { job = core.nextJob(); if (!job) break; }
        const nx = job.next();
        if (nx.done) { job = null; continue; }
        op = nx.value;
      }
      if (op) { actor.seq.length = 0; actor.seq.push(...stepsOf(op)); }
      else if (!actor.seq.length && at_) { actor.seq.push(...home()); at_ = null; }
    }
    const busy = actor.seq.some(s => !s.ready);
    waiting = !!actor.seq[0]?.until && !actor.seq[0].until();
    if (busy && !waiting) stats.robotT += dt;
    if (waiting) stats.waitT += dt;
    runSeq(actor, dt);
    solve(arm, actor.pose);
    const err = urTrack(arm, flangePose(actor.pose), IK_ITERS ?? ROBOT.iters);
    if (stats.t > 3 && busy) stats.maxIkErr = Math.max(stats.maxIkErr, err);
    for (const h of ['A', 'B'] as Head[]) heads[h].fingers.forEach((f, i) => { const to = (i ? 1 : -1) * heads[h].target; f.position.x += (to - f.position.x) * Math.min(1, dt * 14); });
    arm.ledMat.emissive.setHex(busy ? LED.run : LED.wait);
    // machines: ICT covers, Router trays, lamps (steady: green running, amber waiting for the robot)
    core.pairs.forEach((p, i) => {
      const ict = icts[i], cov = ict.cover, closed = p.ict.state === 'run';
      const zTo = closed ? -L.ict.jigIn : -0.55;
      cov.position.z += (zTo - cov.position.z) * Math.min(1, dt * 4);
      ict.lamps[0].emissiveIntensity = closed ? 1.4 : 0.05;
      ict.lamps[1].emissiveIntensity = p.product && p.ict.state === 'done' ? 1.4 : 0.05;
      const r = p.router, rv = routers[i];
      const inside = r.state === 'run' && r.t > 0.3 && r.dur - r.t > TRAY_T;
      trayIn[i] = Math.max(0, Math.min(TRAY_RUN, trayIn[i] + (inside ? 1 : -1) * (TRAY_RUN / TRAY_T) * dt));
      rv.tray.position.z = L.router.trayOut / 2 - trayIn[i];
      rv.lamps[0].emissiveIntensity = r.state === 'run' ? 1.4 : 0.05;
      rv.lamps[1].emissiveIntensity = p.product && r.state === 'done' ? 1.4 : 0.05;
      if (r.unit) r.unit.loc.forEach((l, k) => { if (l === 'router') placePiece(r.unit!, k, views.get(r.unit!.id)?.pieces[k] ?? new THREE.Group()); });
      if (p.ict.unit) p.ict.unit.loc.forEach((l, k) => { if (l === 'ict') { const g = views.get(p.ict.unit!.id)?.pieces[k]; if (g) g.position.y = L.ict.jigY - 0.003; } });
    });
    for (const d of dropping.slice()) {
      d.t += dt;
      d.g.position.y -= dt * 0.8;
      if (d.t > 0.25) { scene.remove(d.g); dropping.splice(dropping.indexOf(d), 1); }
    }
    if ((checkT += dt) >= 1 / 15) { checkT = 0; checkClearance(stats); }
  }

  /** Start again with the current parameters (empty machines). */
  function reset() {
    for (const v of views.values()) v.pieces.forEach(g => g.parent?.remove(g));
    views.clear();
    for (const d of dropping) scene.remove(d.g);
    dropping.length = 0;
    core = createCore(params);
    job = null; at_ = null;
    actor.seq.length = 0; actor.pose = idle.slice();
    arm.ur!.q = q0.slice();
    trayIn.fill(0);
    for (const h of ['A', 'B'] as Head[]) heads[h].target = 0.115;
    stats = newStats();
    drawNext();
  }
  drawNext();

  return {
    params, arm, actor, step, reset, limits: ROBOT.limits, robot: ROBOT,
    get core() { return core; },
    get stats() { return stats; },
    resetStats() { stats = newStats(); },
    get waiting() { return waiting; },
    setCage(on: boolean) { cageOn = on; cage.visible = on; },
    get cageOn() { return cageOn; },
    /** Largest horizontal radius of the gripper's grip points right now (the reach the cycle uses). */
    toolRadius() { gripper.updateWorldMatrix(true, true); return Math.max(...(['A', 'B'] as Head[]).map(h => { const p = heads[h].g.localToWorld(new THREE.Vector3(0, -GRIP_D, 0)); return Math.hypot(p.x, p.z); })); },
  };
}
export type RouterCell = ReturnType<typeof createRouterCell>;
