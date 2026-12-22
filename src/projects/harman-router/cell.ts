// HARMAN Smart Router · robotic cell in a U: 3 ICTs, 3 Routers and their stations, one robot in the middle. REAL SCALE (m).
//
// Plan (logic.ts, LAYOUT and FACES): pair 01 on the west face, pair 02 on the back (north) face, pair 03 on the east
// face, each in the order of its flow — magazine unloader, NOK bin, ICT (Teradyne TestStation LH: a cover slides over
// the board while it tests), Router (SCHUNK SAR-1300: two trays in front, one cuts inside while the robot unloads and
// loads the other), output box (KLT with the PCBA insert: the boards stand in its slots). The open side of the U
// (south) is the access, closed by the cage door. Robot KUKA KR 20 R3100 on a pedestal in the middle, double gripper
// (heads A and B, 0.2 m apart; head A turns the board upright for the box).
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
import {
  BASE_CUT, BOX_PER_COL, DEFAULT_PARAMS, FACE_LEN, FACES, GRIP_D, HEAD_DZ, LAYOUT, MOTION, PEDESTAL, PRODUCTS, STATION_ORDER, STATION_START,
  UPRIGHT_TOP, createCore, facePoint, slotPlace, stationPoint,
  type At, type Core, type Head, type Job, type Op, type RobotId, type RouterParams, type Station, type Unit,
} from './logic';

/**
 * Robot of the 3D cell: the base turned on its pedestal so the cycle's base turn sits in the middle of A1's range, the
 * gripper turned 180° on the flange (A6 ±350°). Joint limits: KUKA's data sheet (RoboDK model).
 */
export const ROBOTS = {
  kr20: { label: 'KUKA KR 20 R3100', model: KR20_R3100, pedW: 0.75, iters: 45, baseYaw: -90, flip: true,
    limits: [[-185, 185], [-175, 60], [-120, 170], [-350, 350], [-125, 125], [-350, 350]] as [number, number][] },
} satisfies Record<RobotId, { label: string; model: URModel; pedW: number; iters: number; baseYaw: number; flip: boolean; limits: [number, number][] }>;
export type CellRobotId = keyof typeof ROBOTS;
/** Cage: a rectangle 0.15 m outside the Routers' backs and the boxes, the door in the middle of the open (south) side. */
export const CAGE = { behind: 0.15, h: 2.0, south: FACES[0].o[1] + FACE_LEN + 0.1, door: [-0.5, 0.5] as const };
const ROUTER_DEPTH = LAYOUT.router.shuttle + LAYOUT.router.depth;
export const CAGE_BOX = {
  xw: -(LAYOUT.side + ROUTER_DEPTH + CAGE.behind), xe: LAYOUT.side + ROUTER_DEPTH + CAGE.behind,
  zn: -(LAYOUT.back + ROUTER_DEPTH + CAGE.behind), zs: CAGE.south,
};
let IK_ITERS: number | null = null;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface CellStats {
  t: number; robotT: number; waitT: number;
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

  // ---------- magazine unloader: cabinet, the magazine's elevator behind it, the lift and the nest on top ----------
  const nextBoard: THREE.Object3D[] = [];
  function drawMag(i: number, k: Kit) {
    const G = L.mag, s0 = STATION_START.mag, sc = s0 + G.s, cab = std(0xd7dbe0, 0.2, 0.5);
    k.part(`descarregador de magazine 0${i + 1}`, sc, G.top / 2, 0.25, G.w, G.top, 0.5, cab);
    k.part(`ninho do magazine 0${i + 1}`, sc, G.top + 0.009, G.dd, 0.12, 0.018, 0.2, M.black);
    for (const ds of [-0.035, 0.035]) k.add(box(0.012, 0.004, 0.24, M.alu), sc + ds, G.top + 0.002, G.dd + 0.05); // lift guides
    // the magazine's elevator: aluminium frame, side panels, the magazine (slots) inside
    const [h0, h1] = G.house, hd = h1 - h0, hc = (h0 + h1) / 2, hs = s0 + (G.houseS[0] + G.houseS[1]) / 2, hw = G.houseS[1] - G.houseS[0];
    k.add(box(G.w, 0.6, hd, cab), sc, 0.3, hc); // base under the elevator
    k.part(`elevador do magazine 0${i + 1}`, hs, G.houseH / 2, hc, hw, G.houseH, hd, null);
    for (const ds of [-1, 1]) for (const dd of [h0 + 0.015, h1 - 0.015]) k.add(box(0.03, G.houseH - 0.6, 0.03, M.alu), hs + ds * (hw / 2 - 0.015), 0.6 + (G.houseH - 0.6) / 2, dd);
    for (const ds of [-1, 1]) k.add(box(0.006, G.houseH - 0.65, hd - 0.03, std(0xe5e7eb, 0.1, 0.6)), hs + ds * (hw / 2 - 0.004), 0.6 + (G.houseH - 0.6) / 2, hc);
    k.add(box(hw, 0.03, hd, M.aluDark), hs, G.houseH - 0.015, hc);
    const mz = new THREE.Group();
    k.add(mz, hs, 0, hc);
    mz.add(at(box(0.355, G.magH, 0.32, std(0x2b2f36, 0.3, 0.55)), 0, G.feedY + 0.03, 0));
    for (let n = 0; n < 12; n++) mz.add(at(box(0.33, 0.004, 0.33, std(0x9aa1a9, 0.4, 0.4)), 0, G.feedY - G.magH / 2 + 0.06 + n * 0.042, 0));
    k.front(plate(`MAGAZINE 0${i + 1}`, 0.36, 0.06), sc, 0.62, -0.001);
    shadowify(k.g);
    const nb = new THREE.Group(), p = stationPoint({ pair: i, at: 'mag' });
    nb.position.set(p.x, p.y, p.z);
    nb.rotation.y = p.psi;
    scene.add(nb);
    nextBoard[i] = nb;
  }

  // ---------- NOK bin: red, a slot in the lid ----------
  function drawNok(i: number, k: Kit) {
    const N = L.nok, sc = STATION_START.nok + N.s, red = std(0xc93636, 0.1, 0.5);
    k.part(`caixa NOK 0${i + 1}`, sc, N.top / 2, N.d / 2, N.w, N.top, N.d, red);
    k.add(box(N.w - 0.06, 0.004, 0.2, std(0x050608, 0.2, 0.9)), sc, N.top + 0.002, N.dd);
    k.front(plate('NOK', 0.16, 0.06, '#c93636', '#ffffff'), sc, N.top - 0.12, -0.001);
  }

  // ---------- ICT (Teradyne TestStation LH): cabinet, fixture on top, a cover that slides over the board ----------
  interface IctView { cover: THREE.Object3D; lamps: THREE.MeshStandardMaterial[]; kit: Kit }
  const icts: IctView[] = [];
  const COVER = { open: 0.78, shut: L.ict.dd, y: 1.085 };
  function drawIct(i: number, k: Kit) {
    const I = L.ict, s0 = STATION_START.ict, sc = s0 + I.s;
    k.part(`ICT 0${i + 1}`, sc, (I.top - 0.04) / 2, I.d / 2, I.w, I.top - 0.04, I.d, std(0xe9ecef, 0.1, 0.5));
    k.part(`ICT 0${i + 1}`, sc, I.top - 0.02, I.d / 2, I.w + 0.01, 0.04, I.d + 0.01, std(0x8aa0b6, 0.2, 0.5));
    // fixture: plate under the board (its top 3 mm under the board), pins, the TERADYNE plate
    k.part(`dispositivo do ICT 0${i + 1}`, sc, (I.top + I.jigY - SET - 0.001) / 2, I.dd, 0.42, I.jigY - SET - 0.001 - I.top, 0.42, dark);
    for (let n = 0; n < 8; n++) k.add(box(0.3, 0.003, 0.01, std(0x9aa1a9, 0.6, 0.3)), sc, I.jigY - SET - 0.004, I.dd - 0.16 + n * 0.045);
    const tp = plate('TERADYNE', 0.1, 0.02, '#1d2026', '#d4a73a'); tp.rotation.x = -Math.PI / 2; k.add(tp, sc + 0.13, I.jigY - SET - 0.0005, I.dd + 0.17);
    // cover: rides on two rails, parked behind the fixture
    for (const ds of [-0.25, 0.25]) k.part(`guia da tampa do ICT 0${i + 1}`, sc + ds, (I.top + 1.065) / 2, 0.55, 0.03, 1.065 - I.top, 0.9, grey);
    const cover = new THREE.Group();
    cover.add(at(box(0.5, 0.03, 0.32, std(0x5f6b78, 0.4, 0.4)), 0, 0, 0));
    cover.add(at(box(0.3, 0.02, 0.06, M.yellow), 0, 0.025, 0));
    k.add(cover, sc, COVER.y, COVER.open);
    k.part(`tampa do ICT 0${i + 1}`, sc, COVER.y + 0.005, COVER.open, 0.5, 0.04, 0.32, null);
    // front: blue-framed panels with the work instructions, name plate
    for (const ds of [-0.2, 0.2]) { k.front(box(0.3, 0.36, 0.006, std(0x2563eb, 0.1, 0.5)), sc + ds, 0.5, -0.003); k.front(box(0.27, 0.32, 0.006, std(0xf8fafc, 0, 0.7)), sc + ds, 0.5, -0.006); }
    k.front(plate(`ICT 0${i + 1}`, 0.24, 0.06), sc, 0.8, -0.007);
    // back: monitor and the stack light (maintenance side)
    k.part(`monitor do ICT 0${i + 1}`, sc - 0.2, I.top + 0.32, I.d - 0.06, 0.4, 0.26, 0.04, M.black);
    k.part(`braço do monitor do ICT 0${i + 1}`, sc - 0.2, I.top + 0.1, I.d - 0.06, 0.04, 0.2, 0.04, M.aluDark);
    k.part(`coluna do ICT 0${i + 1}`, sc + I.w / 2 - 0.06, I.top + 0.25, I.d - 0.06, 0.04, 0.5, 0.04, M.alu);
    const lamps = [0x22c55e, 0xf59e0b].map((c, n) => { const m = lampMat(c); k.add(cyl(0.03, 0.03, 0.05, m, 16), sc + I.w / 2 - 0.06, I.top + 0.54 + n * 0.055, I.d - 0.06); return m; });
    shadowify(k.g);
    icts[i] = { cover, lamps, kit: k };
  }

  // ---------- Router (SCHUNK SAR-1300): shuttle with two trays in front, the body, the console beside it ----------
  interface RouterView { trays: THREE.Object3D[]; lamps: THREE.MeshStandardMaterial[]; kit: Kit }
  const routers: RouterView[] = [];
  /** Router 02 is the newer generation (grey and blue); 01 and 03 the older one (white), as in the photos. */
  function drawRouter(i: number, k: Kit) {
    const R = L.router, s0 = STATION_START.router, newer = i === 1, sb = s0 + R.body / 2;
    const body = newer ? std(0xc9ced4, 0.25, 0.45) : white, trim = newer ? schunkBlue : std(0xdfe3e7, 0.1, 0.5);
    const baseH = R.trayY - 0.05;
    k.part(`Router 0${i + 1}`, sb, baseH / 2, R.shuttle / 2, R.body, baseH, R.shuttle, body); // shuttle base
    k.part(`Router 0${i + 1}`, sb, R.h / 2, R.shuttle + R.depth / 2, R.body, R.h, R.depth, body);
    k.front(box(R.body - 0.1, 0.12, 0.01, M.black), sb, baseH + 0.06, R.shuttle - 0.004); // slot the trays slide through
    k.front(box(0.9, 0.5, 0.01, std(0x3a3f47, 0.3, 0.5)), sb, 1.45, R.shuttle - 0.006);
    k.front(box(0.86, 0.46, 0.01, glass), sb, 1.45, R.shuttle - 0.012);
    if (newer) { k.front(box(R.body, 0.14, 0.012, trim), sb, R.h - 0.12, R.shuttle - 0.007); k.front(box(R.body, 0.3, 0.012, trim), sb, baseH - 0.2, -0.007); }
    else for (const ds of [-1, 1]) k.front(box(0.035, R.h - 0.1, 0.012, std(0x9aa1a9, 0.3, 0.5)), sb + ds * (R.body / 2 - 0.0175), R.h / 2, R.shuttle - 0.007);
    k.front(plate('SCHUNK', 0.3, 0.075, '#123a6b', '#ffffff'), s0 + 0.25, 1.86, R.shuttle - 0.014);
    k.front(plate(`ROUTER 0${i + 1}`, 0.36, 0.075), s0 + R.body - 0.3, 1.86, R.shuttle - 0.014);
    // console beside the body (operator screen and keyboard facing out of the cell)
    const cs = s0 + R.body + (R.w - R.body) / 2, cw = R.w - R.body - 0.02;
    k.part(`console da Router 0${i + 1}`, cs, 0.55, R.shuttle + 0.5, cw, 1.1, 0.8, std(0xdfe3e7, 0.1, 0.5));
    k.part(`monitor da Router 0${i + 1}`, cs, 1.4, R.shuttle + 0.75, 0.48, 0.32, 0.05, M.black);
    k.rear(box(0.44, 0.28, 0.004, std(0x1e3a5f, 0.1, 0.3)), cs, 1.4, R.shuttle + 0.78);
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
    routers[i] = { trays, lamps, kit: k };
  }

  // ---------- output box: KLT on a stand, the PCBA insert with two columns of slots ----------
  function drawBox(i: number, k: Kit) {
    const B = L.box, s0 = STATION_START.box, sc = s0 + B.w / 2, [kl, kd, kh] = B.klt, floor = B.rim - B.floorDepth;
    const tableTop = B.rim - kh, dc = B.d / 2;
    for (const ds of [-1, 1]) for (const dd of [0.03, B.d - 0.03]) k.add(box(0.035, tableTop - 0.02, 0.035, M.alu), sc + ds * (B.w / 2 - 0.03), (tableTop - 0.02) / 2, dd);
    k.part(`mesa da caixa 0${i + 1}`, sc, tableTop - 0.01, dc, B.w, 0.02, B.d, M.aluDark);
    const klt = std(0x2a3340, 0.2, 0.6), wall = 0.012;
    k.part(`caixa de saída 0${i + 1}`, sc, (tableTop + floor) / 2, dc, kl - 2 * wall, floor - tableTop, kd - 2 * wall, std(0x15171b, 0.2, 0.8)); // insert
    for (const dd of [dc - kd / 2 + wall / 2, dc + kd / 2 - wall / 2]) k.part(`caixa de saída 0${i + 1}`, sc, (tableTop + B.rim) / 2, dd, kl, kh, wall, klt);
    for (const ds of [-1, 1]) k.part(`caixa de saída 0${i + 1}`, sc + ds * (kl / 2 - wall / 2), (tableTop + B.rim) / 2, dc, wall, kh, kd - 2 * wall, klt);
    k.part(`divisória da caixa 0${i + 1}`, s0 + (B.colS[0] + B.colS[1]) / 2, (floor + B.rim) / 2, dc, 0.01, B.rim - floor, kd - 2 * wall, klt);
    // slot ribs (each board stands between two)
    for (const cs of B.colS) for (let n = 0; n <= BOX_PER_COL; n++) k.add(box(0.24, 0.015, 0.004, std(0x3b414a, 0.3, 0.5)), s0 + cs, floor + 0.0075, B.dd0 + B.pitch / 2 - n * B.pitch);
    k.front(plate(`CAIXA 0${i + 1} · PCBA`, 0.3, 0.06, '#e5e7eb', '#0b2f55'), sc, B.rim - 0.08, dc - kd / 2 - 0.001);
    shadowify(k.g);
  }
  const DRAW: Record<At, (i: number, k: Kit) => void> = { mag: drawMag, nok: drawNok, ict: drawIct, router: drawRouter, box: drawBox };
  kits.forEach((k, i) => { for (const a of STATION_ORDER) DRAW[a](i, k); });

  // ---------- cage (NR-12): mesh panels closing the whole cell in a rectangle, the door at the open side of the U ----------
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
      p.userData.noShadow = true;
      cage.add(p);
      const fr = new THREE.Group(); fr.position.copy(p.position); fr.rotation.y = p.rotation.y;
      for (const s of [-1, 1]) fr.add(at(box(len, 0.03, 0.025, frame), 0, s * (hh / 2 - 0.015), 0));
      cage.add(fr);
      obstacles.push(obstacleBox('gaiola', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, hh, Math.abs(z1 - z0) + 0.03));
    };
    const post = (x: number, z: number) => cage.add(at(box(0.05, C.h + 0.04, 0.05, postM), x, (C.h + 0.04) / 2, z));
    // one closed rectangle around the whole cell, the Routers' backs 0.15 m inside it; the door in the front (south)
    const { xw, xe, zn, zs } = CAGE_BOX, [d0, d1] = C.door;
    /** A side of the fence in panels of at most 1.2 m, with a post at each joint. */
    const side = (x0: number, z0: number, x1: number, z1: number) => {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.2));
      for (let k = 0; k < n; k++) {
        const a = k / n, b = (k + 1) / n;
        panel(x0 + (x1 - x0) * a, z0 + (z1 - z0) * a, x0 + (x1 - x0) * b, z0 + (z1 - z0) * b);
        post(x0 + (x1 - x0) * a, z0 + (z1 - z0) * a);
      }
    };
    side(xw, zn, xe, zn); side(xe, zn, xe, zs); side(xw, zs, xw, zn);
    side(xe, zs, d1, zs); side(d0, zs, xw, zs);
    for (const x of [d0, d1]) post(x, zs);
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
  /** Tool down, head h over the station's point, `dy` above where the board rests (in the box: standing in its slot). */
  function headPose(s: Station, h: Head, dy: number): Pose {
    const p = stationPoint(s), sz = h === 'A' ? HEAD_DZ : -HEAD_DZ, ox = Math.sin(p.psi) * sz, oz = Math.cos(p.psi) * sz;
    const w = sizeOf(core.pairs[s.pair].product!.id)[1];
    const y = s.at === 'box' ? p.y + w + UPRIGHT_TOP + dy : p.y + GRIP_D + dy;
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
    const aboveP = () => headPose(s, h, op.kind === 'drop' ? 0.1 : ABOVE);
    if (op.kind === 'boxPut') out.push({ fn: () => { heads[h].swivelTo = 1; } });
    out.push(...(same ? [{ toFn: () => near(aboveP())(), dur: MOVE * 0.35 }] : travel(aboveP())));
    out.push({ fn: () => { at_ = { key: keyOf(s) }; } });
    if (op.kind === 'wait') { out.push({ until: op.until! }); return out; }
    if (op.until) out.push({ until: op.until });
    if (op.kind === 'pick') {
      out.push({ fn: () => fingerOpen(h) });
      out.push({ toFn: () => near(headPose(s, h, SET))(), dur: MOVE * 0.45 });
      out.push({ fn: () => { op.eff(); fingerClose(h); sync(); } }, dwell(0.25));
    } else if (op.kind === 'drop') {
      out.push({ fn: () => { fingerOpen(h); op.eff(); sync(); } }, dwell(0.25));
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
  const dropping: { g: THREE.Object3D; t: number }[] = [];
  /** Place every board where the model says it is (called after each gripper action). */
  function sync() {
    const live = new Set(core.units.map(u => u.id));
    for (const [id, v] of views) if (!live.has(id)) {
      v.pieces.forEach((g, i) => { if (v.u.loc[i] === 'nok') dropping.push({ g, t: 0 }); else scene.remove(g); });
      views.delete(id);
    }
    for (const u of core.units) {
      let v = views.get(u.id);
      if (!v) { v = { u, pieces: Array.from({ length: u.n }, () => pieceMesh(u)), loc: Array(u.n).fill('') }; views.set(u.id, v); }
      const view = v;
      u.loc.forEach((loc, i) => {
        const key = loc === 'box' ? `box${u.slot[i]}` : loc;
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
    if (loc === 'box') {
      const sp = slotPlace(u.slot[i]), F = FACES[u.pair], p = facePoint(u.pair, sp.s, sp.dd, L.box.rim - L.box.floorDepth + w / 2 + 0.001);
      const same = u.loc.map((x, k) => (x === 'box' && u.slot[k] === u.slot[i] ? k : -1)).filter(k => k >= 0), off = sideBy(same, i, pl);
      const psi = Math.atan2(F.n[0], F.n[1]);
      g.position.set(p.x + Math.cos(psi) * off, p.y, p.z - Math.sin(psi) * off);
      g.rotation.set(Math.PI / 2, psi, 0);
      return;
    }
    if (loc === 'nok') { g.visible = false; return; }
    const st = stationPoint({ pair: u.pair, at: loc === 'ict' ? 'ict' : loc === 'router' ? 'router' : 'mag', k: u.tray }), F = FACES[u.pair];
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
    t: 0, robotT: 0, waitT: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '', qMin: Array(6).fill(Infinity), qMax: Array(6).fill(-Infinity),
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
      rv.lamps[0].emissiveIntensity = R.trays.some(x => x.state === 'run') ? 1.4 : 0.05;
      rv.lamps[1].emissiveIntensity = p.product && R.trays.some(x => x.state === 'done') ? 1.4 : 0.05;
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
    trayIn.forEach(t => t.fill(0));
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
    /** Largest horizontal radius of the gripper's grip points right now (the reach the cycle uses). */
    toolRadius() { gripper.updateWorldMatrix(true, true); return Math.max(...(['A', 'B'] as Head[]).map(h => { const p = heads[h].g.localToWorld(new THREE.Vector3(0, -GRIP_D, 0)); return Math.hypot(p.x, p.z); })); },
  };
}
export type RouterCell = ReturnType<typeof createRouterCell>;
