// HARMAN Smart Router · robotic cell in a pinwheel: 3 ICTs, 3 Routers and their stations around one robot. REAL SCALE (m).
//
// Plan (logic.ts, LAYOUT and FACES): pair 01 on the west side, pair 02 on the north side, pair 03 on the east side, each
// in the order of its flow — magazine loader and conveyor (the robot picks at the conveyor's end), ICT (Teradyne
// TestStation LH: a cover slides over the board while it tests; closed on top behind the cover, its screen outside),
// Router (SCHUNK SAR-1300: two trays in front, one cuts inside while the robot unloads and loads the other; its console
// behind it), NOK and OK boxes side by side (KLT lengthwise with the PCBA insert: the boards stand in its slots). The
// operator works behind the machines, outside the cage: the conveyors pass under it in a hood up to the loader, a light
// curtain guards the opening behind the two boxes (KUKA SafeOperation keeps the robot out of the boxes' zone while it is
// interrupted). The south side is open, closed by the cage door. Robot KUKA KR 20 R3100 on a pedestal in the middle, double gripper (heads A and B, 0.2 m
// apart; head A turns the board upright for the box).
//
// The robot's decisions are the pure model's (logic.ts): this page only animates each step and checks that the arm,
// the gripper and the boards never touch anything (sim/robots/collision.ts). No shadows and nothing blinking.
// Sizes: the worst case of what is published for each machine (see LAYOUT). PROVISIONAL: board sizes, move times.
import * as THREE from 'three';
import { at, box, canvasTex, cyl, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { armClearance, capsuleBoxGap, capsuleGap, linkCapsules, obstacleBox, orientedObstacle, type Capsule, type Obstacle } from '../../sim/robots/collision';
import { LED, makeCobot, poseAt, solve, upgradeArm, urTrack } from '../../sim/robots/ur-arm';
import { KR20_R3100, type URModel } from '../../sim/robots/ur-kinematics';
import { runSeq, type Pose, type Step } from '../../sim/sequencer';
import { createOperator } from './operator';
import {
  BASE_CUT, BOX_PER_COL, BOX_SLOTS, NOK_SLOTS, DEFAULT_PARAMS, FACE_LEN, FACES, GRIP_D, HALF, HEAD_DZ, LAYOUT, MOTION, PEDESTAL, PRODUCTS, STATION_ORDER, STATION_START,
  UPRIGHT_TOP, createCore, facePoint, isBox, slotPlace, stationPoint,
  type At, type Core, type Head, type Job, type Op, type RobotId, type RouterParams, type Station, type Unit,
} from './logic';

/**
 * Robot of the 3D cell: the base turned on its pedestal so the cycle's base turn sits in the middle of A1's range, the
 * gripper turned 180° on the flange (A6 ±350°). Joint limits: KUKA's data sheet (0000-334-944 V6.1).
 */
export const ROBOTS = {
  kr20: { label: 'KUKA KR 20 R3100', model: KR20_R3100, pedW: 0.75, iters: 45, baseYaw: -90, flip: true,
    limits: [[-185, 185], [-175, 60], [-120, 170], [-350, 350], [-130, 130], [-350, 350]] as [number, number][] },
} satisfies Record<RobotId, { label: string; model: URModel; pedW: number; iters: number; baseYaw: number; flip: boolean; limits: [number, number][] }>;
export type CellRobotId = keyof typeof ROBOTS;
/**
 * Cage (NR-12): it runs along each side behind the robot's work points and in front of the operator's aisle — across
 * the conveyor (`feed`: a hood closes the conveyor from there to the loader, so the only opening is inside the loader),
 * on top of the ICT behind its cover's travel (`feed` too: the ICT's screen and stack light stay outside), against the
 * sides of the ICT and the Router (their bodies close the rest) and behind the NOK and OK boxes (`box`: an opening for
 * the box swap, guarded by a light curtain, `curtain` high); at the open south side, `south` from the robot, with the
 * door in the middle.
 */
export const CAGE = { feed: 1.0, box: 0.75, h: 2.0, south: HALF + 0.6, door: [-0.5, 0.5] as const, curtain: [0.6, 1.5] as const };
let IK_ITERS: number | null = null;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface CellStats {
  t: number; robotT: number; waitT: number;
  /** Operator accesses to the boxes (curtain interrupted), and how many times the gripper was in that zone then. */
  accesses: number; zoneBreach: number;
  maxIkErr: number; minClear: number; minClearAt: string;
  /** Joint range used (deg). */
  qMin: number[]; qMax: number[];
  /** Marks at the last statistics reset (boards out, machine run time per pair). */
  mark: { boards: number[]; ict: number[]; router: number[]; nok: number[] };
}
const deg2rad = (d: number) => (d * Math.PI) / 180;
/** The board goes down this close to what it rests on (the gripper never presses on it). */
const SET = 0.003;

export function createRouterCell(scene: THREE.Scene, M: Materials, font: string, robotId: CellRobotId = 'kr20') {
  const ROBOT = ROBOTS[robotId], MOT = MOTION[robotId], MOVE = MOT.move, TUCK = MOT.tuck, SAFE = MOT.safe;
  const params: RouterParams = structuredClone(DEFAULT_PARAMS);
  let core: Core = createCore(params);
  const obstacles: Obstacle[] = [];
  const L = LAYOUT;
  const white = std(0xeef0f2, 0.05, 0.55), grey = std(0xb9bec5, 0.3, 0.5), dark = std(0x1d2026, 0.3, 0.55);
  const schunkBlue = std(0x123a6b, 0.2, 0.45);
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
   * Drawing along face f: local x runs along the face (s), local z is ±dd (sg: +1 when local z points outward). `part`
   * adds a box (centre and sizes in s, y, dd) that is also an obstacle; `front` / `rear` turn a plane toward the robot
   * or away from it.
   */
  function faceKit(f: number) {
    const F = FACES[f], th = Math.atan2(-F.t[1], F.t[0]), sg = Math.sin(th) * F.n[0] + Math.cos(th) * F.n[1];
    const g = new THREE.Group();
    g.position.set(F.o[0], 0, F.o[1]);
    g.rotation.y = th;
    scene.add(g);
    g.updateMatrixWorld(true);
    const loc = (s: number, y: number, dd: number) => new THREE.Vector3(s, y, sg * dd);
    const add = <T extends THREE.Object3D>(o: T, s: number, y: number, dd: number): T => { o.position.copy(loc(s, y, dd)); g.add(o); return o; };
    const part = (name: string, s: number, y: number, dd: number, ws: number, h: number, wd: number, mat: THREE.Material | null) => {
      if (mat) add(box(ws, h, wd, mat), s, y, dd);
      const c = g.localToWorld(loc(s, y, dd));
      obstacles.push(orientedObstacle(name, c.x, c.y, c.z, ws, h, wd, th));
    };
    const front = <T extends THREE.Object3D>(o: T, s: number, y: number, dd: number): T => { add(o, s, y, dd); o.rotation.y = sg > 0 ? Math.PI : 0; return o; };
    const rear = <T extends THREE.Object3D>(o: T, s: number, y: number, dd: number): T => { add(o, s, y, dd); o.rotation.y = sg > 0 ? 0 : Math.PI; return o; };
    return { g, th, sg, loc, add, part, front, rear };
  }
  type Kit = ReturnType<typeof faceKit>;
  const kits = FACES.map((_, f) => faceKit(f));

  // ---------- magazine loader and conveyor: the loader pushes each board onto the conveyor, which brings it to its end ----------
  const nextBoard: THREE.Object3D[] = [];
  function drawFeed(i: number, k: Kit) {
    const G = L.feed, s0 = STATION_START.feed, sc = s0 + G.s, cab = std(0xd7dbe0, 0.2, 0.5), belt = std(0x24272c, 0.4, 0.8);
    // conveyor: frame, two belts under the boards' ends, legs, the stop at its end
    const fy = G.y - 0.07;
    k.part(`esteira 0${i + 1}`, sc, fy / 2 + 0.02, G.d / 2, G.w - 0.04, fy - 0.04, G.d, null);
    k.add(box(G.w - 0.04, 0.06, G.d, cab), sc, fy - 0.03, G.d / 2);
    for (const ds of [-1, 1]) for (const dd of [0.08, G.d - 0.08]) k.add(box(0.04, fy - 0.06, 0.04, M.alu), sc + ds * (G.w / 2 - 0.04), (fy - 0.06) / 2, dd);
    // rails 6 mm under the boards, the belts on them (their tops 1 mm under the boards: no two faces in one plane)
    for (const ds of [-1, 1]) {
      k.part(`trilho da esteira 0${i + 1}`, sc + ds * G.rail, (fy + G.y - 0.006) / 2, G.d / 2, 0.03, G.y - 0.006 - fy, G.d, M.aluDark);
      k.add(box(0.02, 0.004, G.d - 0.02, belt), sc + ds * G.rail, G.y - 0.003, G.d / 2);
    }
    k.part(`batente da esteira 0${i + 1}`, sc, G.y - 0.004, 0.015, 0.22, 0.02, 0.02, M.yellow);
    // hood (tunnel) over the conveyor from the cage to the loader: the boards go in only inside the loader
    const hl = G.d - CAGE.feed, hc = CAGE.feed + hl / 2, hy = G.y + 0.07, hood = std(0xc9ced4, 0.3, 0.45);
    k.part(`túnel da esteira 0${i + 1}`, sc, hy, hc, G.w - 0.02, 0.006, hl - 0.004, hood);
    for (const ds of [-1, 1]) k.add(box(0.006, hy - fy - 0.003, hl - 0.004, hood), sc + ds * (G.w / 2 - 0.013), (hy + fy) / 2, hc);
    // loader: base cabinet, aluminium frame with the magazine on its elevator, pusher, touch screen at the outer end
    const L0 = G.d, ld = G.loader, lc = L0 + ld.d / 2;
    k.part(`loader 0${i + 1}`, sc, 0.3, lc, ld.w, 0.6, ld.d, cab);
    for (const ds of [-1, 1]) for (const dd of [L0 + 0.02, L0 + ld.d - 0.02]) k.add(box(0.035, ld.h - 0.605, 0.035, M.alu), sc + ds * (ld.w / 2 - 0.02), 0.6 + (ld.h - 0.605) / 2, dd);
    for (const ds of [-1, 1]) k.add(box(0.006, ld.h - 0.65, ld.d - 0.08, std(0xe5e7eb, 0.1, 0.6)), sc + ds * (ld.w / 2 - 0.006), 0.6 + (ld.h - 0.6) / 2, lc);
    k.part(`loader 0${i + 1}`, sc, ld.h - 0.015, lc, ld.w, 0.03, ld.d, M.aluDark);
    // the magazine on its elevator, its top 20 mm under the loader's top plate
    const [ml, mw, mh] = G.magazine, md = L0 + 0.12 + ml / 2, my = ld.h - 0.05 - mh / 2;
    k.add(box(mw, mh, ml, std(0x2b2f36, 0.3, 0.55)), sc, my, md);
    for (let n = 0; n < 12; n++) k.add(box(mw - 0.02, 0.004, ml + 0.006, std(0x9aa1a9, 0.4, 0.4)), sc, my - mh / 2 + 0.043 + n * 0.042, md);
    k.add(box(0.2, 0.03, 0.03, M.blue), sc, G.y, md + ml / 2 + 0.08); // pusher
    k.add(box(0.3, 0.22, 0.03, M.black), sc + 0.2, 1.05, L0 + ld.d + 0.02);
    k.rear(box(0.27, 0.19, 0.004, std(0x1e3a5f, 0.1, 0.3)), sc + 0.2, 1.05, L0 + ld.d + 0.036);
    k.rear(plate(`LOADER 0${i + 1}`, 0.36, 0.06), sc - 0.15, 0.45, L0 + ld.d + 0.001);
    shadowify(k.g);
    const nb = new THREE.Group(), p = stationPoint({ pair: i, at: 'feed' });
    nb.position.set(p.x, p.y, p.z);
    nb.rotation.y = p.psi;
    scene.add(nb);
    nextBoard[i] = nb;
  }

  // ---------- ICT (Teradyne TestStation LH): cabinet, fixture on top, a cover that slides over the board ----------
  interface IctView { cover: THREE.Object3D; lamps: THREE.MeshStandardMaterial[]; kit: Kit; swivel: THREE.Object3D; screen: Screen }
  /** A screen showing live text: a canvas on a plane, unlit (steady, it never flickers), redrawn a few times a second. */
  interface Screen { mesh: THREE.Mesh; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; w: number; h: number }
  function screenFace(w: number, h: number): Screen {
    const [c, g] = mk(512, Math.round((512 * h) / w));
    const tex = canvasTex(c);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
    return { mesh, g, tex, w: c.width, h: c.height };
  }
  const icts: IctView[] = [];
  const COVER = { open: 0.78, shut: L.ict.dd, y: 1.085 };
  /** The ICT monitor's swivel axis: 0.2 m clear of the cage (it sweeps a 0.2 m radius). */
  /** The ICT's swivel arm: pole axis (s from the ICT's centre, dd), monitor centre and keyboard heights, tray (width,
   *  depth), the radius the monitor and tray sweep (the cage is at dd CAGE.feed). */
  const MON = { s: 0.25, dd: 1.45, y: 1.38, kb: 1.06, tray: [0.5, 0.3] as const, r: 0.395 };
  function drawIct(i: number, k: Kit) {
    const I = L.ict, s0 = STATION_START.ict, sc = s0 + I.s;
    k.part(`ICT 0${i + 1}`, sc, (I.top - 0.04) / 2, I.d / 2, I.w, I.top - 0.04, I.d, std(0xe9ecef, 0.1, 0.5));
    k.part(`ICT 0${i + 1}`, sc, I.top - 0.02, I.d / 2, I.w + 0.01, 0.04, I.d + 0.01, std(0x8aa0b6, 0.2, 0.5));
    // fixture: plate under the board (its top 3 mm under the board), pins, the TERADYNE plate
    k.part(`dispositivo do ICT 0${i + 1}`, sc, (I.top + I.jigY - SET - 0.001) / 2, I.dd, 0.42, I.jigY - SET - 0.001 - I.top, 0.42, dark);
    for (let n = 0; n < 8; n++) k.add(box(0.3, 0.003, 0.01, std(0x9aa1a9, 0.6, 0.3)), sc, I.jigY - SET - 0.004, I.dd - 0.16 + n * 0.045);
    const tp = plate('TERADYNE', 0.1, 0.02, '#1d2026', '#d4a73a'); tp.rotation.x = -Math.PI / 2; k.add(tp, sc + 0.13, I.jigY - SET - 0.0005, I.dd + 0.17);
    // cover: rides on two rails, parked behind the fixture
    for (const ds of [-0.25, 0.25]) k.part(`guia da tampa do ICT 0${i + 1}`, sc + ds, (I.top + 1.065) / 2, 0.525, 0.03, 1.065 - I.top, 0.85, grey);
    const cover = new THREE.Group();
    cover.add(at(box(0.5, 0.03, 0.32, std(0x5f6b78, 0.4, 0.4)), 0, 0, 0));
    cover.add(at(box(0.3, 0.02, 0.06, M.yellow), 0, 0.025, 0));
    k.add(cover, sc, COVER.y, COVER.open);
    k.part(`tampa do ICT 0${i + 1}`, sc, COVER.y + 0.005, COVER.open, 0.5, 0.04, 0.32, null);
    // front: blue-framed panels with the work instructions, name plate
    for (const ds of [-0.2, 0.2]) { k.front(box(0.3, 0.36, 0.006, std(0x2563eb, 0.1, 0.5)), sc + ds, 0.5, -0.003); k.front(box(0.27, 0.32, 0.006, std(0xf8fafc, 0, 0.7)), sc + ds, 0.5, -0.006); }
    k.front(plate(`ICT 0${i + 1}`, 0.24, 0.06), sc, 0.8, -0.007);
    // back, outside the cage: monitor, keyboard and mouse on a swivel arm (HARMAN's photo). The arm comes off the ICT's
    // back under its top to a pole (MON.dd out); on the pole, the monitor and the keyboard tray turn together: their
    // front faces the operator's aisle and turns 180° for maintenance, toward the inside, through the polycarbonate
    // over the ICT. Everything it sweeps stays clear of the cage. The stack light is on the loader's side.
    const ms = sc + MON.s, my = MON.y, ay = I.top - 0.12;
    k.add(box(0.14, 0.14, 0.012, M.aluDark), ms, ay, I.d + 0.006);
    k.add(box(0.05, 0.05, MON.dd - I.d - 0.006, M.alu), ms, ay, (I.d + 0.006 + MON.dd) / 2);
    k.add(cyl(0.025, 0.025, my - 0.14 - (ay - 0.02), M.alu, 14), ms, (ay - 0.02 + my - 0.14) / 2, MON.dd);
    k.part(`braço do monitor do ICT 0${i + 1}`, ms, ay, (I.d + MON.dd) / 2, 0.06, 0.06, MON.dd - I.d, null);
    const swivel = new THREE.Group(); // origin on the pole's axis at the floor; local +z: where the screen faces
    const blackM = std(0x1b1d21, 0.2, 0.6);
    swivel.add(at(cyl(0.04, 0.04, 0.026, M.aluDark, 16), 0, my - 0.145, 0)); // joint under the monitor
    swivel.add(at(box(0.48, 0.3, 0.04, M.black), 0, my, 0));
    const ictScreen = screenFace(0.44, 0.26);
    swivel.add(at(ictScreen.mesh, 0, my, 0.0215));
    swivel.add(at(box(0.1, 0.1, 0.02, M.aluDark), 0, my - 0.02, -0.028)); // VESA mount
    swivel.add(at(cyl(0.035, 0.035, 0.05, M.aluDark, 16), 0, MON.kb, 0)); // keyboard arm's collar on the pole
    swivel.add(at(box(0.05, 0.03, MON.tray[1] / 2, blackM), 0, MON.kb, 0.03 + MON.tray[1] / 4));
    swivel.add(at(box(MON.tray[0], 0.015, MON.tray[1], blackM), 0, MON.kb + 0.022, 0.06 + MON.tray[1] / 2)); // tray
    swivel.add(at(box(0.44, 0.02, 0.14, std(0x2b2f36, 0.2, 0.7)), -0.04, MON.kb + 0.0395, 0.06 + MON.tray[1] / 2 - 0.02)); // keyboard
    swivel.add(at(box(0.06, 0.03, 0.1, std(0x2b2f36, 0.2, 0.7)), 0.21, MON.kb + 0.0445, 0.06 + MON.tray[1] / 2)); // mouse
    k.add(swivel, ms, 0, MON.dd);
    swivel.rotation.y = k.sg > 0 ? 0 : Math.PI; // out
    k.part(`monitor do ICT 0${i + 1}`, ms, (MON.kb + my + 0.15) / 2, MON.dd, 2 * MON.r, my + 0.15 - MON.kb + 0.03, 2 * MON.r, null); // what it sweeps
    k.part(`coluna do ICT 0${i + 1}`, sc - I.w / 2 + 0.06, I.top + 0.25, I.d - 0.06, 0.04, 0.5, 0.04, M.alu);
    const lamps = [0x22c55e, 0xf59e0b].map((c, n) => { const m = lampMat(c); k.add(cyl(0.03, 0.03, 0.05, m, 16), sc - I.w / 2 + 0.06, I.top + 0.54 + n * 0.055, I.d - 0.06); return m; });
    shadowify(k.g);
    icts[i] = { cover, lamps, kit: k, swivel, screen: ictScreen };
  }

  // ---------- Router (SCHUNK SAR-1300): shuttle with two trays in front, the body, the console behind it ----------
  interface RouterView { trays: THREE.Object3D[]; lamps: THREE.MeshStandardMaterial[]; kit: Kit; beam: THREE.Object3D; car: THREE.Object3D; spindle: THREE.Object3D; screen: Screen }
  /** Cutting chamber: from the body's front to `back` (dd), bed to `top` (y); window and the tray slot under it; the
   *  axes: beam height, the tool tip's height down (on the boards) and up, the parked spindle (s from the body's start,
   *  dd). */
  const ROUTER_CH = { back: L.router.shuttle + 0.92, top: 1.6, wall: 0.03, winW: 1.15, win: [1.0, 1.55] as const, slot: 0.98, beamY: 1.5, down: L.router.trayY + 0.012, up: L.router.trayY + 0.07, park: [L.router.body / 2, L.router.shuttle + 0.8] as const };
  const windowMat = new THREE.MeshStandardMaterial({ color: 0xdbe7ee, transparent: true, opacity: 0.12, roughness: 0.05, metalness: 0, depthWrite: false, side: THREE.DoubleSide });
  /** Tool path of one cut (s from the Router's start, dd; z 1 down, 0 up): from the park, around each board of the
   *  panel on tray k (2 mm outside its edge), back to the park. Each leg takes time in proportion to its length (a
   *  lift or a plunge counts as 0.1 m). Kept per tray while the same panel is in it. */
  const cutLegs = new Map<string, { pts: number[][]; cum: number[] }>();
  function legsFor(k: number, u: Unit) {
    const key = `${k}:${u.id}`;
    let legs = cutLegs.get(key);
    if (legs) return legs;
    if (cutLegs.size > 12) cutLegs.clear();
    const R = L.router, cs = R.trayS[k], cdd = R.dd + R.run, [l, w] = sizeOf(u.product), pl = l / u.n, m = 0.002;
    const park = [ROUTER_CH.park[0], ROUTER_CH.park[1], 0], pts = [park];
    for (let n = 0; n < u.n; n++) {
      const c = cs + (n - (u.n - 1) / 2) * pl, s0 = c - pl / 2 - m, s1 = c + pl / 2 + m, d0 = cdd - w / 2 - m, d1 = cdd + w / 2 + m;
      const ring = [[s0, d0], [s1, d0], [s1, d1], [s0, d1], [s0, d0]];
      pts.push([s0, d0, 0], ...ring.map(([a, b]) => [a, b, 1]), [s0, d0, 0]);
    }
    pts.push(park);
    const cum = [0];
    for (let n = 1; n < pts.length; n++) cum.push(cum[n - 1] + Math.hypot(pts[n][0] - pts[n - 1][0], pts[n][1] - pts[n - 1][1]) + 0.1 * Math.abs(pts[n][2] - pts[n - 1][2]));
    legs = { pts, cum };
    cutLegs.set(key, legs);
    return legs;
  }
  function cutPoint(k: number, unit: Unit, f: number) {
    const { pts, cum } = legsFor(k, unit), w = Math.max(0, Math.min(1, f)) * cum[cum.length - 1];
    let n = 1;
    while (n < pts.length - 1 && cum[n] < w) n++;
    const u = (w - cum[n - 1]) / (cum[n] - cum[n - 1] || 1), a = pts[n - 1], b = pts[n];
    return { s: a[0] + (b[0] - a[0]) * u, dd: a[1] + (b[1] - a[1]) * u, z: a[2] + (b[2] - a[2]) * u };
  }
  const routers: RouterView[] = [];
  /** Router 02 is the newer generation (grey and blue); 01 and 03 the older one (white), as in the photos. */
  function drawRouter(i: number, k: Kit) {
    const R = L.router, s0 = STATION_START.router, newer = i === 1, sb = s0 + R.body / 2;
    const body = newer ? std(0xc9ced4, 0.25, 0.45) : white, trim = newer ? schunkBlue : std(0xdfe3e7, 0.1, 0.5);
    const baseH = R.trayY - 0.05;
    k.part(`Router 0${i + 1}`, sb, baseH / 2, R.shuttle / 2, R.body, baseH, R.shuttle, body); // shuttle base
    // body: a shell around the cutting chamber (bed, roof, sides, the drives and cabinet behind it), so the cut shows
    // through the front window; the tray slides in through the open slot under the window
    const D0 = R.shuttle, C = ROUTER_CH, wf = (R.body - C.winW) / 2;
    k.part(`Router 0${i + 1}`, sb, R.h / 2, D0 + R.depth / 2, R.body, R.h, R.depth, null); // the robot never goes in
    k.add(box(R.body, baseH, C.back - D0, body), sb, baseH / 2, (D0 + C.back) / 2);
    k.add(box(R.body, R.h, D0 + R.depth - C.back, body), sb, R.h / 2, (C.back + D0 + R.depth) / 2);
    k.add(box(R.body, R.h - C.top, C.back - D0, body), sb, (C.top + R.h) / 2, (D0 + C.back) / 2);
    for (const ds of [-1, 1]) {
      k.add(box(C.wall, C.top - baseH, C.back - D0 - 0.02, body), sb + ds * (R.body / 2 - C.wall / 2), (baseH + C.top) / 2, (D0 + 0.02 + C.back) / 2);
      k.add(box(wf, C.top - baseH, 0.02, body), sb + ds * (R.body / 2 - wf / 2), (baseH + C.top) / 2, D0 + 0.01);
    }
    k.add(box(C.winW, C.top - C.win[1], 0.02, body), sb, (C.win[1] + C.top) / 2, D0 + 0.01);
    k.add(box(C.winW, C.win[0] - C.slot, 0.02, std(0x3a3f47, 0.3, 0.5)), sb, (C.slot + C.win[0]) / 2, D0 + 0.01); // sill
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(C.winW, C.win[1] - C.win[0]), windowMat);
    pane.renderOrder = 2;
    k.add(pane, sb, (C.win[0] + C.win[1]) / 2, D0 + 0.01);
    k.add(box(1.0, 0.01, 0.03, new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xf8fafc, emissiveIntensity: 0.9, roughness: 0.3 })), sb, C.top - 0.006, D0 + 0.12); // light inside, always on
    // the cutting axes: rails on the sides, the beam (along the trays), the carriage on it, the spindle on its Z slide
    const railM = std(0x9aa1a9, 0.6, 0.35), rl = C.back - 0.02 - (D0 + 0.1);
    for (const ds of [-1, 1]) k.add(box(0.04, 0.05, rl, railM), sb + ds * (R.body / 2 - C.wall - 0.019), C.beamY, D0 + 0.1 + rl / 2);
    const beam = k.add(box(R.body - 2 * (C.wall + 0.03), 0.07, 0.08, std(0x5f6b78, 0.4, 0.4)), sb, C.beamY, C.park[1]);
    const car = k.add(box(0.16, 0.16, 0.18, schunkBlue), sb, C.beamY, C.park[1]);
    const spindle = new THREE.Group(); // origin at the tool's tip
    spindle.add(at(cyl(0.004, 0.004, 0.035, std(0xd1d5db, 0.8, 0.25), 8), 0, 0.0175, 0));
    spindle.add(at(cyl(0.015, 0.02, 0.03, M.aluDark, 12), 0, 0.05, 0));
    spindle.add(at(cyl(0.045, 0.045, 0.28, std(0xe5e7eb, 0.3, 0.4), 18), 0, 0.205, 0));
    spindle.add(at(cyl(0.02, 0.02, 0.2, M.alu, 10), 0, 0.445, 0));
    k.add(spindle, sb, C.up, C.park[1]);
    // trims and strips 4 mm inside the body's sides (never in the plane of a side), the plates 7 mm in front of them
    if (newer) { k.front(box(R.body - 0.008, 0.14, 0.012, trim), sb, R.h - 0.12, R.shuttle - 0.007); k.front(box(R.body - 0.008, 0.3, 0.012, trim), sb, baseH - 0.2, -0.007); }
    else for (const ds of [-1, 1]) k.front(box(0.035, R.h - 0.1, 0.012, std(0x9aa1a9, 0.3, 0.5)), sb + ds * (R.body / 2 - 0.0215), R.h / 2, R.shuttle - 0.007);
    k.front(plate('SCHUNK', 0.3, 0.075, '#123a6b', '#ffffff'), s0 + 0.25, 1.86, R.shuttle - 0.02);
    k.front(plate(`ROUTER 0${i + 1}`, 0.36, 0.075), s0 + R.body - 0.3, 1.86, R.shuttle - 0.02);
    // console behind the body (operator screen and keyboard facing the operator's aisle)
    const [cw, cd] = R.console, cdd = R.shuttle + R.depth + L.gap + cd / 2;
    k.part(`console da Router 0${i + 1}`, sb, 0.55, cdd, cw, 1.1, cd, std(0xdfe3e7, 0.1, 0.5));
    k.part(`monitor da Router 0${i + 1}`, sb, 1.4, cdd + cd / 2 - 0.05, 0.48, 0.32, 0.05, M.black);
    const routerScreen = screenFace(0.44, 0.28);
    k.rear(routerScreen.mesh, sb, 1.4, cdd + cd / 2 - 0.0245);
    // two trays: base plate and the pin fixture; they slide into the machine for the cut
    const trays = R.trayS.map((ts, n) => {
      const t = new THREE.Group();
      k.add(t, s0 + ts, 0, R.dd);
      t.add(at(box(R.trayW, 0.05, R.trayL, std(0x9aa1a9, 0.6, 0.35)), 0, R.trayY - 0.025, 0));
      for (let p = 0; p < 12; p++) t.add(at(cyl(0.004, 0.004, 0.017, std(0xd1d5db, 0.8, 0.25), 8), -0.12 + (p % 6) * 0.048, R.trayY + 0.0085, -0.05 + Math.floor(p / 6) * 0.1));
      k.part(`bandeja ${n + 1} da Router 0${i + 1}`, s0 + ts, R.trayY - 0.025, R.dd, R.trayW, 0.05, R.trayL, null);
      return t;
    });
    // stack light on the roof
    k.add(cyl(0.015, 0.015, 0.12, M.alu, 8), s0 + R.body - 0.15, R.h + 0.06, R.shuttle + 0.3);
    const lamps = [0x22c55e, 0xf59e0b].map((c, n) => { const m = lampMat(c); k.add(cyl(0.035, 0.035, 0.06, m, 16), s0 + R.body - 0.15, R.h + 0.15 + n * 0.065, R.shuttle + 0.3); return m; });
    shadowify(k.g);
    routers[i] = { trays, lamps, kit: k, beam, car, spindle, screen: routerScreen };
  }

  // ---------- NOK and OK boxes: KLT lengthwise on a stand, the PCBA insert with two channels of slots ----------
  function drawBox(i: number, k: Kit, at: 'box' | 'nok') {
    const B = L[at], s0 = STATION_START[at], sc = s0 + B.w / 2, [kl, kd, kh] = B.klt, floor = B.rim - B.floorDepth, ok = at === 'box';
    const tableTop = B.rim - kh, dc = B.d / 2, name = ok ? 'caixa OK' : 'caixa NOK';
    for (const ds of [-1, 1]) for (const dd of [0.03, B.d - 0.03]) k.add(box(0.035, tableTop - 0.02, 0.035, M.alu), sc + ds * (B.w / 2 - 0.03), (tableTop - 0.02) / 2, dd);
    k.part(`mesa da ${name} 0${i + 1}`, sc, tableTop - 0.01, dc, B.w, 0.02, B.d, M.aluDark);
    const klt = std(0x1c1f24, 0.2, 0.6), wall = 0.012, ins = std(0x15171b, 0.2, 0.8);
    k.part(`${name} 0${i + 1}`, sc, (tableTop + floor) / 2, dc, kl - 2 * wall, floor - tableTop, kd - 2 * wall, ins); // insert
    for (const dd of [dc - kd / 2 + wall / 2, dc + kd / 2 - wall / 2]) k.part(`${name} 0${i + 1}`, sc, (tableTop + B.rim) / 2, dd, kl, kh, wall, klt);
    for (const ds of [-1, 1]) k.part(`${name} 0${i + 1}`, sc + ds * (kl / 2 - wall / 2), (tableTop + B.rim) / 2, dc, wall, kh, kd - 2 * wall - 0.002, klt);
    // the insert's middle ridge between the two channels, and the slot ribs (each board stands between two)
    k.part(`divisória da ${name} 0${i + 1}`, s0 + (B.colS[0] + B.colS[1]) / 2, (floor + floor + 0.06) / 2, dc, 0.006, 0.06, kd - 2 * wall - 0.004, ins);
    // the same insert in both boxes: 20 slots per channel (the robot uses those it reaches)
    const rib = std(0x3b414a, 0.3, 0.5);
    for (const cs of B.colS) for (let n = 0; n <= BOX_PER_COL; n++) k.add(box(0.17, 0.015, 0.004, rib), s0 + cs, floor + 0.0075, L.box.dd0 + B.pitch / 2 - n * B.pitch);
    k.front(plate(ok ? `OK 0${i + 1}` : `NOK 0${i + 1}`, 0.2, 0.06, ok ? '#16a34a' : '#c93636', '#ffffff'), sc, B.rim - 0.08, dc - kd / 2 - 0.001);
    k.rear(plate(ok ? `OK 0${i + 1} · PCBA` : `NOK 0${i + 1}`, 0.26, 0.06, ok ? '#16a34a' : '#c93636', '#ffffff'), sc, B.rim - 0.08, dc + kd / 2 + 0.001);
    shadowify(k.g);
  }
  const DRAW: Record<At, (i: number, k: Kit) => void> = { feed: drawFeed, ict: drawIct, router: drawRouter, nok: (i, k) => drawBox(i, k, 'nok'), box: (i, k) => drawBox(i, k, 'box') };
  kits.forEach((k, i) => { for (const a of STATION_ORDER) DRAW[a](i, k); });

  /** Light curtain of each pair's boxes: interrupted while the operator reaches in (the robot keeps out of that zone). */
  const curtainOn = [false, false, false];
  const curtainLamp = [0, 1, 2].map(() => new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.1, roughness: 0.3 }));
  const setCurtain = (i: number, on: boolean) => {
    curtainOn[i] = on;
    const c = on ? 0xef4444 : 0x22c55e;
    curtainLamp[i].color.setHex(c); curtainLamp[i].emissive.setHex(c);
  };

  // ---------- cage (NR-12): mesh panels between the robot and the operator's aisles, the door at the open south side ----------
  const cage = new THREE.Group();
  scene.add(cage);
  {
    const [mc, mg] = mk(128, 128);
    mg.clearRect(0, 0, 128, 128);
    mg.strokeStyle = 'rgba(30,34,40,0.9)'; mg.lineWidth = 3;
    for (let n = 0; n <= 128; n += 16) { mg.beginPath(); mg.moveTo(n, 0); mg.lineTo(n, 128); mg.stroke(); mg.beginPath(); mg.moveTo(0, n); mg.lineTo(128, n); mg.stroke(); }
    const meshTex = canvasTex(mc);
    meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
    const C = CAGE, frame = std(0xf2c230, 0.15, 0.45), postM = std(0x22252b, 0.3, 0.5);
    const panel = (x0: number, z0: number, x1: number, z1: number, y0 = 0.05, y1 = C.h) => {
      const len = Math.hypot(x1 - x0, z1 - z0), hh = y1 - y0;
      if (len < 0.01) return;
      const tex = meshTex.clone(); tex.needsUpdate = true; tex.repeat.set(len / 0.24, hh / 0.24);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, hh), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 }));
      p.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      p.userData.noShadow = true; p.renderOrder = 1;
      cage.add(p);
      const fr = new THREE.Group(); fr.position.copy(p.position); fr.rotation.y = p.rotation.y;
      for (const s of [-1, 1]) fr.add(at(box(len, 0.03, 0.025, frame), 0, s * (hh / 2 - 0.015), 0));
      cage.add(fr);
      obstacles.push(obstacleBox('gaiola', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, hh, Math.abs(z1 - z0) + 0.03));
    };
    /** Clear polycarbonate panel in a frame (fixed draw order after the mesh: nothing re-sorts, nothing flickers). */
    const polyMat = new THREE.MeshStandardMaterial({ color: 0xdbe7ee, transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0, depthWrite: false, side: THREE.DoubleSide });
    const clear = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0), hh = y1 - y0;
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, hh), polyMat);
      p.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      p.userData.noShadow = true; p.renderOrder = 2;
      cage.add(p);
      const fr = new THREE.Group(); fr.position.copy(p.position); fr.rotation.y = p.rotation.y;
      for (const s of [-1, 1]) fr.add(at(box(len, 0.03, 0.025, frame), 0, s * (hh / 2 - 0.015), 0));
      cage.add(fr);
      obstacles.push(obstacleBox('gaiola', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, hh, Math.abs(z1 - z0) + 0.03));
    };
    const post = (x: number, z: number, y0 = 0, y1 = C.h + 0.04) => {
      cage.add(at(box(0.05, y1 - y0, 0.05, postM), x, (y0 + y1) / 2, z));
      obstacles.push(obstacleBox('gaiola', x, (y0 + y1) / 2, z, 0.05, y1 - y0, 0.05));
    };
    type P = { x: number; z: number };
    /** A run of the fence in panels of at most 1.2 m, a post at each joint (and at its end when `end`), as high as the
     *  run (from the floor when it starts there). */
    const run = (a: P, b: P, y0 = 0.05, y1 = C.h, end = false) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.2)), p0 = y0 <= 0.05 ? 0 : y0, p1 = y1 + 0.04;
      for (let k = 0; k < n; k++) {
        const u = k / n, v = (k + 1) / n;
        panel(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u, a.x + (b.x - a.x) * v, a.z + (b.z - a.z) * v, y0, y1);
        post(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u, p0, p1);
      }
      if (end) post(b.x, b.z, p0, p1);
    };
    const fp = (f: number, s: number, dd: number): P => { const p = facePoint(f, s, dd, 0); return { x: p.x, z: p.z }; };
    const S = STATION_START, ictEnd = S.ict + L.ict.w, rEnd = S.router + L.router.w, yel = std(0xf2c230, 0.2, 0.45);
    // the SafeOperation zone of the boxes, marked on the floor outside the curtain (where the operator stands)
    const [hc, hg] = mk(256, 64);
    hg.fillStyle = '#f2c230'; hg.fillRect(0, 0, 256, 64);
    hg.fillStyle = '#1d2026';
    for (let x = -64; x < 256; x += 32) { hg.beginPath(); hg.moveTo(x, 64); hg.lineTo(x + 16, 64); hg.lineTo(x + 80, 0); hg.lineTo(x + 64, 0); hg.closePath(); hg.fill(); }
    const hatch = new THREE.MeshStandardMaterial({ map: canvasTex(hc), roughness: 0.8, ...ON_TOP });
    for (let f = 0; f < 3; f++) {
      // across the conveyor (over its hood), on top of the ICT, the ICT–Router joint
      const top = L.feed.y + 0.075;
      run(fp(f, 0, C.feed), fp(f, S.feed + L.feed.w + 0.025, C.feed), top);
      run(fp(f, 0, C.feed), fp(f, S.feed + L.feed.w + 0.025, C.feed), 0.05, L.feed.y - 0.13);
      // over the ICT: clear polycarbonate (its monitor, outside, turns to face the inside for maintenance)
      { const a = fp(f, S.ict, C.feed), b = fp(f, ictEnd, C.feed); clear(a.x, a.z, b.x, b.z, L.ict.top + 0.01, C.h); post(a.x, a.z, L.ict.top + 0.01, C.h + 0.04); }
      run(fp(f, ictEnd, C.feed), fp(f, S.router, C.feed), 0.05, C.h, true);
      // behind the NOK and OK boxes: mesh over and under the opening, the light curtain at both ends
      run(fp(f, rEnd, C.box), fp(f, FACE_LEN, C.box), C.curtain[1] + 0.05);
      run(fp(f, rEnd, C.box), fp(f, FACE_LEN, C.box), 0.05, C.curtain[0] - 0.05);
      for (const s of [rEnd + 0.03, FACE_LEN - 0.03]) {
        const p = fp(f, s, C.box);
        cage.add(at(box(0.04, C.curtain[1] - C.curtain[0] + 0.1, 0.04, yel), p.x, (C.curtain[0] + C.curtain[1]) / 2, p.z));
        obstacles.push(obstacleBox('cortina de luz', p.x, (C.curtain[0] + C.curtain[1]) / 2, p.z, 0.04, C.curtain[1] - C.curtain[0] + 0.1, 0.04));
        const q = fp(f, s, C.box + 0.045); // the curtain's status light, outside: green clear, red interrupted (steady)
        cage.add(at(box(0.05, 0.05, 0.05, curtainLamp[f]), q.x, C.curtain[1] + 0.03, q.z));
      }
      const zs = (rEnd + FACE_LEN) / 2, zl = FACE_LEN - rEnd, zc = fp(f, zs, C.box + 0.45), zone = new THREE.Mesh(new THREE.PlaneGeometry(zl, 0.8), hatch);
      zone.rotation.set(-Math.PI / 2, 0, kits[f].th); zone.position.set(zc.x, 0.004, zc.z); zone.userData.noShadow = true; cage.add(zone);
      const sp = plate('CORTINA DE LUZ · SAFEOPERATION', 0.5, 0.06, '#f2c230', '#111111'), spp = fp(f, zs, C.box + 0.02);
      sp.position.set(spp.x, C.curtain[1] + 0.3, spp.z); sp.rotation.y = kits[f].th + (kits[f].sg > 0 ? 0 : Math.PI); cage.add(sp);
      // corner: to the next side's conveyor crossing
      if (f < 2) {
        const a = fp(f, FACE_LEN, C.box), b = fp(f + 1, 0, C.feed), t = FACES[f].t, d = (b.x - a.x) * t[0] + (b.z - a.z) * t[1];
        const c = { x: a.x + t[0] * d, z: a.z + t[1] * d };
        run(a, c); run(c, b);
      }
    }
    // open south side: from the end of pair 03 to the start of pair 01, the door in the middle
    const e = fp(2, FACE_LEN, C.box), w = fp(0, 0, C.feed), [d0, d1] = C.door;
    run(e, { x: e.x, z: C.south }); run({ x: e.x, z: C.south }, { x: d1, z: C.south }, 0.05, C.h, true);
    run({ x: d0, z: C.south }, { x: w.x, z: C.south }); run({ x: w.x, z: C.south }, w, 0.05, C.h, true);
    panel(d0 + 0.04, C.south + 0.04, d1 - 0.04, C.south + 0.04, 0.06, C.h - 0.04); // door leaf (closed)
    cage.add(at(box(0.06, 0.16, 0.08, M.yellow), d1 - 0.1, 1.3, C.south + 0.09)); // guard-locking switch
    const sign = plate('PERIGO · ROBÔ EM OPERAÇÃO', 0.55, 0.09, '#f2c230', '#111111'); sign.position.set((d0 + d1) / 2, 1.75, C.south + 0.08); cage.add(sign);
  }
  const cageObstacles = new Set(obstacles.filter(o => o.name === 'gaiola'));

  // ---------- robot and double gripper ----------
  const arm = makeCobot(scene, M, { x: 0, z: 0, L1: 1.29, L2: 1.64, ped: PEDESTAL[robotId], pedW: ROBOT.pedW });
  arm.tool.rotation.order = 'YXZ';
  const gripper = new THREE.Group();
  arm.mount.add(gripper);
  gripper.add(at(cyl(0.045, 0.045, 0.04, M.aluDark, 20), 0, -0.02, 0));
  gripper.add(at(box(0.08, 0.05, 0.26, std(0x2d3a4a, 0.3, 0.45)), 0, -0.065, 0)); // bar carrying the two heads
  gripper.add(at(box(0.05, 0.03, 0.03, M.blue), 0.05, -0.05, 0)); // valve block
  interface HeadView { g: THREE.Group; fingers: THREE.Object3D[]; target: number; swivel: number; swivelTo: number }
  const heads: Record<Head, HeadView> = { A: null!, B: null! };
  for (const h of ['A', 'B'] as Head[]) {
    const g = new THREE.Group();
    g.position.z = h === 'A' ? HEAD_DZ : -HEAD_DZ;
    gripper.add(g);
    g.add(at(box(0.07, 0.04, 0.05, std(h === 'A' ? 0x3f6aa1 : 0x4b5563, 0.3, 0.45)), 0, -0.11, 0));
    g.add(at(box(0.2, 0.012, 0.03, M.alu), 0, -0.136, 0)); // finger rail
    const fingers = [-1, 1].map(s => { const f = new THREE.Group(); f.add(at(box(0.012, 0.06, 0.03, M.aluDark), 0, -0.171, 0)); f.add(at(box(0.004, 0.012, 0.028, M.rubber), -s * 0.008, -0.195, 0)); f.position.x = s * 0.115; g.add(f); return f; });
    heads[h] = { g, fingers, target: 0.115, swivel: 0, swivelTo: 0 };
  }
  shadowify(gripper);
  const sh = () => arm.shoulderY;
  const flangePose = (p: Pose): Pose => (ROBOT.flip ? [p[0], p[1], p[2], -(p[3] ?? 0), (p[4] ?? 0) + Math.PI] : p);
  const idle: Pose = [Math.PI / 2, TUCK, SAFE - sh(), 0, Math.PI];
  upgradeArm(scene, arm, idle, ROBOT.model);
  {
    const ur = arm.ur!, yaw = deg2rad(ROBOT.baseYaw);
    if (yaw) {
      ur.root.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), yaw);
      ur.root.updateMatrixWorld(true);
      ur.rootM.copy(ur.root.matrixWorld);
      ur.q[0] -= yaw;
    }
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
  const sizeOf = (id: keyof typeof PRODUCTS) => PRODUCTS[id].size;
  /** Tool down, head h over the station's point, `dy` above where the board rests (in the box: standing in its slot).
   *  In the NOK box the board is in head B: the gripper turns 180° there so that head B is the outer one. */
  function headPose(s: Station, h: Head, dy: number): Pose {
    const p0 = stationPoint(s), p = s.at === 'nok' && h === 'B' ? { ...p0, psi: p0.psi + Math.PI } : p0;
    const sz = h === 'A' ? HEAD_DZ : -HEAD_DZ, ox = Math.sin(p.psi) * sz, oz = Math.cos(p.psi) * sz;
    const w = sizeOf(core.pairs[s.pair].product!.id)[1];
    const y = isBox(s.at) ? p.y + w + UPRIGHT_TOP + dy : p.y + GRIP_D + dy;
    const f = poseAt(arm, p.x - ox, p.z - oz, y);
    return [f[0], f[1], f[2], 0, wrapNear(p.psi, f[0] + Math.PI / 2)];
  }
  const reach = (a: Pose, b: Pose) => Math.hypot(b[1] - a[1], b[2] - a[2]);
  const actor = { seq: [] as Step[], pose: idle.slice() };
  /**
   * Pull in (straight up to the safe height, then in), turn, reach out (at the safe height, then straight down): the
   * tool never passes low over a machine. Each move takes as long as the straight one of the scenario table
   * (logic.ts, travelTime), split between its two legs.
   */
  const safeY = () => SAFE - sh();
  function legs(from: () => Pose, mid: (a: Pose) => Pose, to: (a: Pose) => Pose, base: number, ready = false): Step[] {
    let total = 0, frac = 0;
    return [
      { toFn: () => mid(from()), durFn: a => {
        const m = mid(a), b = to(a), up = Math.abs(m[2] - a[2]) + Math.abs(m[1] - a[1]), rest = Math.abs(b[2] - m[2]) + Math.abs(b[1] - m[1]);
        total = MOVE * (base + reach(a, b) * 1.5); frac = up + rest > 1e-9 ? up / (up + rest) : 0.5;
        return total * frac;
      } },
      { toFn: () => to(actor.pose), durFn: () => total * (1 - frac), ready },
    ];
  }
  const cur = () => actor.pose.slice();
  const retract = (ready = false) => legs(cur, a => [a[0], a[1], Math.max(a[2], safeY()), 0, a[4]], a => [a[0], TUCK, Math.max(a[2], safeY()), 0, a[4]], 0.25, ready);
  const travel = (target: Pose): Step[] => [
    ...retract(),
    { toFn: () => { const t = near(target)(); return [t[0], TUCK, safeY(), 0, t[4]]; }, durFn: (a, b) => MOVE * (0.3 + Math.max(Math.abs(b[0] - a[0]) * 0.4, Math.abs(b[4] - a[4] - (b[0] - a[0])) * 0.3)) },
    ...legs(cur, a => { const t = near(target)(); return [t[0], t[1], Math.max(a[2], t[2]), 0, t[4]]; }, () => near(target)(), 0.3),
  ];
  const dwell = (dur: number): Step => ({ toFn: () => actor.pose.slice(), dur });
  const ABOVE = 0.12;
  /** Where the tool is now (the station), to skip the pull-in between two steps at the same station. */
  let at_: { key: string } | null = null;
  const keyOf = (s: Station) => `${s.pair}:${s.at}`;
  const fingerOpen = (h: Head) => { heads[h].target = 0.115; };
  const fingerClose = (h: Head) => { const c = core.held[h]; heads[h].target = c ? carriedLen(c.u, c.idx.length) / 2 + 0.005 : 0.115; };

  /** Steps of one robot step of the job. */
  function stepsOf(op: Op): Step[] {
    const s = op.st, h = op.head, same = at_?.key === keyOf(s), out: Step[] = [];
    const aboveP = () => headPose(s, h, ABOVE);
    if (op.kind === 'boxPut') out.push({ fn: () => { heads[h].swivelTo = 1; } });
    out.push(...(same ? [{ toFn: () => near(aboveP())(), dur: MOVE * 0.35 }] : travel(aboveP())));
    out.push({ fn: () => { at_ = { key: keyOf(s) }; } });
    if (op.kind === 'wait') { out.push({ until: op.until! }); return out; }
    if (op.until) out.push({ until: op.until });
    if (op.kind === 'pick') {
      out.push({ fn: () => fingerOpen(h) });
      out.push({ toFn: () => near(headPose(s, h, SET))(), dur: MOVE * 0.45 });
      out.push({ fn: () => { op.eff(); fingerClose(h); sync(); } }, dwell(0.25));
    } else {
      out.push({ toFn: () => near(headPose(s, h, SET))(), dur: MOVE * 0.45 });
      out.push({ fn: () => { fingerOpen(h); op.eff(); heads[h].swivel = heads[h].swivelTo = 0; sync(); } }, dwell(0.25));
    }
    out.push({ toFn: () => near(aboveP())(), dur: MOVE * 0.4 });
    return out;
  }
  const home = (): Step[] => retract(true);

  // ---------- boards ----------
  const boardGeo = new Map<string, THREE.BufferGeometry>();
  const pcb = std(0x1f6f3a, 0.1, 0.55), conn = std(0xeadfc8, 0.05, 0.6), chip = std(0x15171b, 0.2, 0.45), brown = std(0x7a4b2a, 0.1, 0.6);
  const tagMats = new Map<number, THREE.Material>();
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
  /** Place every board where the model says it is (called after each gripper action). */
  function sync() {
    const live = new Set(core.units.map(u => u.id));
    for (const [id, v] of views) if (!live.has(id)) {
      v.pieces.forEach(g => scene.remove(g));
      views.delete(id);
    }
    for (const u of core.units) {
      let v = views.get(u.id);
      if (!v) {
        v = { u, pieces: Array.from({ length: u.n }, () => pieceMesh(u)), loc: Array(u.n).fill('') }; views.set(u.id, v);
        if (++fed[u.pair] % MAG === 0) operator.request({ kind: 'mag', pair: u.pair });
      }
      const view = v;
      u.loc.forEach((loc, i) => {
        const key = loc === 'box' || loc === 'nok' ? `${loc}${u.slot[i]}` : loc;
        if (view.loc[i] === key && loc !== 'router') return;
        view.loc[i] = key;
        placePiece(u, i, view.pieces[i]);
      });
    }
  }
  /** Where the pieces of a unit lie side by side along x: piece i among those with it (same slot, same head). */
  const sideBy = (idx: number[], i: number, pl: number) => (idx.indexOf(i) - (idx.length - 1) / 2) * pl;
  function placePiece(u: Unit, i: number, g: THREE.Group) {
    const loc = u.loc[i], [l, w] = sizeOf(u.product), pl = l / u.n;
    if (loc === 'A' || loc === 'B') {
      const c = core.held[loc]!;
      heads[loc].g.add(g);
      g.userData.held = { x: sideBy(c.idx, i, pl), w };
      poseHeld(loc, g);
      return;
    }
    if (g.parent !== scene) scene.attach(g);
    g.userData.held = null;
    g.rotation.order = 'YXZ';
    if (loc === 'box' || loc === 'nok') {
      const sp = slotPlace(u.slot[i], loc), F = FACES[u.pair], p = facePoint(u.pair, sp.s, sp.dd, L[loc].rim - L[loc].floorDepth + w / 2 + 0.001);
      const same = u.loc.map((x, k) => (x === loc && u.slot[k] === u.slot[i] ? k : -1)).filter(k => k >= 0), off = sideBy(same, i, pl);
      const psi = Math.atan2(F.n[0], F.n[1]);
      g.position.set(p.x + Math.cos(psi) * off, p.y, p.z - Math.sin(psi) * off);
      g.rotation.set(Math.PI / 2, psi, 0);
      return;
    }
    const st = stationPoint({ pair: u.pair, at: loc === 'ict' ? 'ict' : loc === 'router' ? 'router' : 'feed', k: u.tray }), F = FACES[u.pair];
    const off = (i - (u.n - 1) / 2) * (pl + (u.cut ? 0.004 : 0)), ex = Math.cos(st.psi), ez = -Math.sin(st.psi);
    let x = st.x + ex * off, z = st.z + ez * off, y = st.y;
    if (loc === 'router') { const d = trayIn[u.pair][u.tray]; x += F.n[0] * d; z += F.n[1] * d; }
    if (loc === 'ict') y -= SET;
    g.position.set(x, y, z);
    g.rotation.set(0, st.psi, 0);
  }
  /** A held piece: flat under the head, or turned upright by the head's swivel (its top edge UPRIGHT_TOP under the flange). */
  function poseHeld(h: Head, g: THREE.Object3D) {
    const d = g.userData.held as { x: number; w: number }, s = heads[h].swivel;
    g.position.set(d.x, -(GRIP_D + (UPRIGHT_TOP + d.w / 2 - GRIP_D) * s), 0);
    g.rotation.set((s * Math.PI) / 2, 0, 0);
  }
  /** How far each Router tray has slid into its machine (m). */
  const trayIn = [0, 1, 2].map(() => [0, 0]);
  const TRAY_T = 1.4;

  // ---------- collision check ----------
  let cageOn = true;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3();
  /** The gripper as capsules: the bar, each head with its fingers, and the edges of the boards it holds. */
  function toolCapsules(): Capsule[] {
    gripper.updateWorldMatrix(true, true);
    const cap = (o: THREE.Object3D, a: [number, number, number], b: [number, number, number], r: number): Capsule => ({ a: o.localToWorld(_a.set(...a)).clone(), b: o.localToWorld(_b.set(...b)).clone(), r, link: 7 });
    const out = [cap(gripper, [0, -0.065, -0.13], [0, -0.065, 0.13], 0.045)];
    for (const h of ['A', 'B'] as Head[]) {
      const c = core.held[h], half = c ? carriedLen(c.u, c.idx.length) / 2 + 0.004 : heads[h].target;
      out.push(cap(heads[h].g, [-half, -0.175, 0], [half, -0.175, 0], 0.022));
      if (!c) continue;
      const w = sizeOf(c.u.product)[1], hl = half - 0.006;
      if (heads[h].swivel > 0.5) {
        const top = -UPRIGHT_TOP, bot = top - w;
        out.push(cap(heads[h].g, [-hl, bot, 0], [hl, bot, 0], 0.002), cap(heads[h].g, [-hl, top, 0], [-hl, bot, 0], 0.002), cap(heads[h].g, [hl, top, 0], [hl, bot, 0], 0.002));
      } else for (const z of [-w / 2, w / 2]) out.push(cap(heads[h].g, [-hl, -GRIP_D, z], [hl, -GRIP_D, z], 0.002));
    }
    return out;
  }
  const LINK = ['base', 'coluna', 'braço', 'cotovelo', 'antebraço', 'punho', 'flange', 'garra'];
  function checkClearance(stats: CellStats) {
    const obs = cageOn ? obstacles : obstacles.filter(o => !cageObstacles.has(o));
    // capsules of the links and of the tool against every obstacle; the fine check of the arm (armClearance) only
    // against the obstacles that are near (the cell has many and the arm is long)
    const near: Obstacle[] = [], tc = [...linkCapsules(arm, 0), ...toolCapsules()];
    for (const o of obs) {
      let g = Infinity;
      for (const k of tc) {
        const d = capsuleBoxGap(k, o);
        if (d < g) g = d;
        if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `${o.name} (${LINK[k.link] ?? 'garra'})`; }
      }
      if (g < 0.3) near.push(o);
    }
    const c = armClearance(arm, near);
    if (c.min < stats.minClear) { stats.minClear = c.min; stats.minClearAt = `${c.name} (${c.part})`; }
    const caps = linkCapsules(arm, 0.005);
    for (const a of caps) for (const b of caps) if (b.link - a.link >= 3) {
      const d = capsuleGap(a, b);
      if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `o próprio braço (${LINK[a.link]} × ${LINK[b.link]})`; }
    }
  }

  // ---------- state, statistics ----------
  const newStats = (): CellStats => ({
    t: 0, robotT: 0, waitT: 0, accesses: 0, zoneBreach: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '', qMin: Array(6).fill(Infinity), qMax: Array(6).fill(-Infinity),
    mark: { boards: core.pairs.map(p => p.boards), ict: core.pairs.map(p => p.ict.runT), router: core.pairs.map(p => p.router.runT), nok: core.pairs.map(p => p.nok) },
  });
  let stats = newStats();
  let job: Job | null = null, waiting = false;

  /** The next board on each nest: the product of its pair (none when the pair is off). */
  function drawNext() {
    nextBoard.forEach((nb, i) => {
      nb.clear();
      const p = core.pairs[i];
      if (!p.product) return;
      const u = { product: p.product.id, n: Math.max(1, Math.round(params.cut[p.product.id])) } as Unit;
      for (let k = 0; k < u.n; k++) { const g = pieceMesh(u); scene.remove(g); g.position.x = (k - (u.n - 1) / 2) * (p.product.size[0] / u.n); nb.add(g); }
    });
  }

  // ---------- screens: what the ICT tests and what the Router cuts ----------
  const fmtT = (x: number) => `${Math.max(0, x).toFixed(1).replace('.', ',')} s`;
  function screenBase(sc: Screen, title: string, sub: string) {
    const { g, w, h } = sc;
    g.fillStyle = '#0d1b2a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1e3a5f'; g.fillRect(0, 0, w, 44);
    g.fillStyle = '#ffffff'; g.font = `700 24px ${font}`; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(title, 14, 23);
    g.textAlign = 'right'; g.font = `600 20px ${font}`; g.fillStyle = '#cfe0f5'; g.fillText(sub, w - 14, 23);
    g.textAlign = 'left';
  }
  function bar(g: CanvasRenderingContext2D, x: number, y: number, w: number, f: number, col: string) {
    g.fillStyle = '#24364d'; g.fillRect(x, y, w, 14);
    g.fillStyle = col; g.fillRect(x, y, w * Math.max(0, Math.min(1, f)), 14);
  }
  function drawIctScreen(i: number) {
    const sc = icts[i].screen, g = sc.g, p = core.pairs[i], m = p.ict, u = m.unit;
    screenBase(sc, `ICT 0${i + 1} · TestStation`, p.product ? p.product.name : 'parado');
    let state = 'AGUARDANDO PLACA', col = '#94a3b8';
    if (!p.product) state = 'PAR PARADO';
    else if (m.state === 'run') { state = `TESTANDO · ${Math.round((100 * m.t) / (m.dur || 1))}%`; col = '#fbbf24'; }
    else if (m.state === 'done' && u) { state = u.pass ? 'PASS' : 'FAIL'; col = u.pass ? '#22c55e' : '#ef4444'; }
    g.fillStyle = col; g.font = `700 40px ${font}`; g.fillText(state, 14, 82);
    if (m.state === 'run') bar(g, 14, 110, sc.w - 28, m.t / (m.dur || 1), '#fbbf24');
    g.fillStyle = '#e2e8f0'; g.font = `600 20px ${font}`;
    if (u && p.product) {
      g.fillText(`Placa: ${p.product.boards[u.type].name}`, 14, 148);
      g.fillText(`Serial: ${u.sn}   Teste nº ${u.tests}${m.state === 'run' ? `   faltam ${fmtT(m.dur - m.t)}` : ''}`, 14, 176);
    }
    g.fillStyle = '#9fb3c8'; g.font = `600 19px ${font}`;
    g.fillText(`1º teste: ${p.firstTests}   falhas: ${p.firstFails}   retestes: ${p.retests}   NOK: ${p.nok}`, 14, sc.h - 22);
    sc.tex.needsUpdate = true;
  }
  function drawRouterScreen(i: number) {
    const sc = routers[i].screen, g = sc.g, p = core.pairs[i];
    screenBase(sc, `Router 0${i + 1} · SAR-1300`, p.product ? p.product.name : 'parado');
    p.router.trays.forEach((tr, k) => {
      const y = 70 + k * 82, u = tr.unit;
      let state = 'VAZIA', col = '#94a3b8';
      if (tr.state === 'wait') { state = 'NA FILA DO CORTE'; col = '#60a5fa'; }
      else if (tr.state === 'run') { state = `CORTANDO · ${Math.round((100 * tr.t) / (tr.dur || 1))}%`; col = '#fbbf24'; }
      else if (tr.state === 'done') { state = 'CORTADA · RETIRAR'; col = '#22c55e'; }
      g.fillStyle = '#e2e8f0'; g.font = `700 22px ${font}`; g.fillText(`Bandeja ${k + 1}`, 14, y);
      g.fillStyle = col; g.fillText(state, 130, y);
      if (tr.state === 'run') bar(g, 14, y + 18, sc.w - 28, tr.t / (tr.dur || 1), '#fbbf24');
      g.fillStyle = '#9fb3c8'; g.font = `600 18px ${font}`;
      if (u && p.product) g.fillText(`${p.product.boards[u.type].name} · ${u.sn} · ${u.n} placa${u.n > 1 ? 's' : ''}${tr.state === 'run' ? ` · faltam ${fmtT(tr.dur - tr.t)}` : ''}`, 14, y + 48);
    });
    g.fillStyle = '#9fb3c8'; g.font = `600 19px ${font}`;
    g.fillText(`Placas na caixa OK: ${p.boards}   caixas trocadas: ${p.boxes}`, 14, sc.h - 22);
    sc.tex.needsUpdate = true;
  }
  let screenAt = -1;

  // ---------- operator (outside the cage): magazines and box swaps; only the picture ----------
  /** The robot is in the boxes' zone of pair i: above one of its boxes, or on its way to put a board there. */
  const robotInZone = (i: number) =>
    at_?.key === `${i}:box` || at_?.key === `${i}:nok` ||
    (!!curOp && isBox(curOp.st.at) && curOp.st.pair === i && !(hold && !hold.ready) && actor.seq.some(st => !st.ready));
  const operator = createOperator(scene, {
    canEnter: t => !robotInZone(t.pair),
    enter: t => { setCurtain(t.pair, true); stats.accesses++; },
    leave: t => setCurtain(t.pair, false),
    swap: t => { if (t.kind !== 'mag') { core.swap(t.pair, t.kind); sync(); } },
  });
  let curOp: Op | null = null, hold: Step | null = null;
  /** The box of this put is full: the robot waits for the operator's swap. */
  const boxFull = (op: Op) => { const p = core.pairs[op.st.pair]; return op.st.at === 'box' ? p.boxFill >= BOX_SLOTS : p.nokFill >= NOK_SLOTS; };
  /** Panels per magazine (one per level, as drawn). */
  const MAG = 12;
  const fed = [0, 0, 0];
  let maint = false;
  const ictTurn = [0, 0, 0];

  /** With a curtain interrupted, the gripper's heads must stay out of that pair's boxes zone (up to the curtain). */
  function checkZones() {
    if (!curtainOn.some(Boolean)) return;
    gripper.updateWorldMatrix(true, true);
    for (const h of ['A', 'B'] as Head[]) {
      const w = heads[h].g.localToWorld(new THREE.Vector3(0, -GRIP_D, 0));
      curtainOn.forEach((on, f) => {
        if (!on) return;
        const F = FACES[f], dx = w.x - F.o[0], dz = w.z - F.o[1], sF = dx * F.t[0] + dz * F.t[1], dF = dx * F.n[0] + dz * F.n[1];
        if (sF > STATION_START.box - 0.05 && sF < FACE_LEN + 0.05 && dF > -0.05 && dF < CAGE.box && w.y < CAGE.h) stats.zoneBreach++;
      });
    }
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
      if (op) {
        actor.seq.length = 0;
        curOp = op; hold = null;
        // into the boxes only with the curtain clear and the box not full (it waits where it is, out of the zone)
        if (isBox(op.st.at)) {
          const o = op, clear = () => !curtainOn[o.st.pair] && !boxFull(o);
          // it waits out of the zone: if it is above that pair's boxes (the full box's last put), it goes back first
          if (!clear() && (at_?.key === `${o.st.pair}:box` || at_?.key === `${o.st.pair}:nok`)) { actor.seq.push(...home()); at_ = null; }
          hold = { until: clear };
          actor.seq.push(hold);
        }
        actor.seq.push(...stepsOf(op));
      }
      else if (!actor.seq.length && at_) { actor.seq.push(...home()); at_ = null; }
    }
    const busy = actor.seq.some(s => !s.ready);
    waiting = !!actor.seq[0]?.until && !actor.seq[0].until();
    if (busy && !waiting) stats.robotT += dt;
    if (waiting) stats.waitT += dt;
    runSeq(actor, dt);
    solve(arm, actor.pose);
    const err = urTrack(arm, flangePose(actor.pose), IK_ITERS ?? ROBOT.iters);
    if (stats.t > 3 && busy) {
      stats.maxIkErr = Math.max(stats.maxIkErr, err);
      arm.ur!.q.forEach((q, j) => { const d = (q * 180) / Math.PI; stats.qMin[j] = Math.min(stats.qMin[j], d); stats.qMax[j] = Math.max(stats.qMax[j], d); });
    }
    for (const h of ['A', 'B'] as Head[]) {
      const hv = heads[h];
      hv.fingers.forEach((f, i) => { const to = (i ? 1 : -1) * hv.target; f.position.x += (to - f.position.x) * Math.min(1, dt * 14); });
      if (hv.swivel !== hv.swivelTo) {
        hv.swivel = hv.swivelTo > hv.swivel ? Math.min(hv.swivelTo, hv.swivel + dt / 0.6) : Math.max(hv.swivelTo, hv.swivel - dt / 0.6);
        for (const g of hv.g.children) if (g.userData.held) poseHeld(h, g);
      }
    }
    arm.ledMat.emissive.setHex(busy ? LED.run : LED.wait);
    // machines: ICT covers, Router trays, lamps (steady: green running, amber waiting for the robot)
    core.pairs.forEach((p, i) => {
      const ict = icts[i], closed = p.ict.state === 'run';
      const zTo = ict.kit.sg * (closed ? COVER.shut : COVER.open);
      ict.cover.position.z += (zTo - ict.cover.position.z) * Math.min(1, dt * 4);
      ict.lamps[0].emissiveIntensity = closed ? 1.4 : 0.05;
      ict.lamps[1].emissiveIntensity = p.product && p.ict.state === 'done' ? 1.4 : 0.05;
      const R = p.router, rv = routers[i];
      R.trays.forEach((tr, k) => {
        const inside = tr.state === 'run' && tr.t > 0.3 && tr.dur - tr.t > TRAY_T;
        const was = trayIn[i][k];
        trayIn[i][k] = Math.max(0, Math.min(L.router.run, was + (inside ? 1 : -1) * (L.router.run / TRAY_T) * dt));
        rv.trays[k].position.z = rv.kit.sg * (L.router.dd + trayIn[i][k]);
        if (trayIn[i][k] !== was && tr.unit) tr.unit.loc.forEach((l, n) => { const g = views.get(tr.unit!.id)?.pieces[n]; if (l === 'router' && g) placePiece(tr.unit!, n, g); });
      });
      // the cutting axes follow the cut of the tray inside (from the park and back to it)
      const C = ROUTER_CH, s0 = STATION_START.router;
      let q = { s: C.park[0], dd: C.park[1], z: 0 };
      R.trays.forEach((tr, k) => { if (tr.state === 'run' && tr.unit && trayIn[i][k] >= L.router.run - 1e-6) { const a = 0.3 + TRAY_T, b = tr.dur - TRAY_T; q = cutPoint(k, tr.unit, (tr.t - a) / Math.max(0.1, b - a)); } });
      const sg = rv.kit.sg;
      rv.beam.position.z = sg * q.dd;
      rv.car.position.set(s0 + q.s, C.beamY, sg * q.dd);
      rv.spindle.position.set(s0 + q.s, C.up + (C.down - C.up) * q.z, sg * q.dd);
      // the ICT's monitor and keyboard: out, or turned inward for maintenance
      ictTurn[i] = Math.max(0, Math.min(1, ictTurn[i] + (maint ? 1 : -1) * dt / 1.5));
      const e = ictTurn[i] * ictTurn[i] * (3 - 2 * ictTurn[i]);
      ict.swivel.rotation.y = (sg > 0 ? 0 : Math.PI) + Math.PI * e;
      // box swaps for the operator
      if (p.boxFill >= BOX_SLOTS) operator.request({ kind: 'box', pair: i });
      if (p.nokFill >= NOK_SLOTS) operator.request({ kind: 'nok', pair: i });
      rv.lamps[0].emissiveIntensity = R.trays.some(x => x.state === 'run') ? 1.4 : 0.05;
      rv.lamps[1].emissiveIntensity = p.product && R.trays.some(x => x.state === 'done') ? 1.4 : 0.05;
    });
    if ((checkT += dt) >= 1 / 15) { checkT = 0; checkClearance(stats); checkZones(); }
    operator.update(dt);
    const now = performance.now();
    if (now - screenAt > 400) { screenAt = now; for (let i = 0; i < 3; i++) { drawIctScreen(i); drawRouterScreen(i); } }
  }

  /** Start again with the current parameters (empty machines). */
  function reset() {
    for (const v of views.values()) v.pieces.forEach(g => g.parent?.remove(g));
    views.clear();
    core = createCore(params);
    job = null; at_ = null;
    actor.seq.length = 0; actor.pose = idle.slice();
    arm.ur!.q = q0.slice();
    trayIn.forEach(t => t.fill(0));
    operator.reset(); fed.fill(0); curOp = null; hold = null;
    for (let i = 0; i < 3; i++) setCurtain(i, false);
    for (const h of ['A', 'B'] as Head[]) { heads[h].target = 0.115; heads[h].swivel = heads[h].swivelTo = 0; }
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
    /** Maintenance: the ICT monitors and keyboards turned toward the inside of the cell. */
    setMaintenance(on: boolean) { maint = on; },
    get maintenance() { return maint; },
    /** Light curtain of each pair's boxes interrupted (the operator reaches in). */
    get curtains() { return curtainOn.slice(); },
    operator,
    /** Largest horizontal radius of the gripper's grip points right now (the reach the cycle uses). */
    toolRadius() { gripper.updateWorldMatrix(true, true); return Math.max(...(['A', 'B'] as Head[]).map(h => { const p = heads[h].g.localToWorld(new THREE.Vector3(0, -GRIP_D, 0)); return Math.hypot(p.x, p.z); })); },
  };
}
export type RouterCell = ReturnType<typeof createRouterCell>;
