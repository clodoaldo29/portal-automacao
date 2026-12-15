// HARMAN WCM · robotic cell for OP4–OP7 of the FA-03 WCM line. REAL SCALE (metres).
//
// Layout from HARMAN's drawing (Layout WCM.dwg): the robot stands where HARMAN marked it, in the free floor between the
// AFT rack, the Laser Mark and the CSL. One fixed robot (no track) serves:
// - the AFT rack (4 test boxes, 2 × 2, as in the video), front toward the robot;
// - the Laser Mark + label machine; the CSL machine;
// - the infeed: a short belt from Screw WCM 2 (FA02), through the gap between FA02 and the AFT (green mark);
// - the outfeed: a short belt to the manual packing (green mark), and a locked NOK drawer through the cage wall.
// Changes to the drawing: Kanban 4 is gone (the robot buffers) and the AFT rack moves 48 cm down to the Laser (in the
// Kanban 4 place), so that its boxes are within reach and the robot keeps 0.75 m from the cage walls. The other posts of the drawing are shown for context, as plain blocks.
//
// Flow: infeed → AFT (first failure: retest in ANOTHER box; second failure: NOK) → Laser Mark → CSL → packing.
// A closed NR-12 cage (the machines close their own sides) surrounds the robot; it can be hidden.
// Layout rule: the gripper only enters the machine windows; the collision check (sim/robots/collision.ts) confirms the
// arm, the gripper and the module never touch anything. No shadows and nothing blinking (user preference).
//
// PROVISIONAL: module and machine sizes (from the drawing and the video), failure rates.
import * as THREE from 'three';
import { buildConveyor } from '../../sim/conveyor';
import { createRng } from '../../sim/des';
import { at, box, canvasTex, cyl, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { armClearance, capsuleBoxGap, capsuleGap, linkCapsules, obstacleBox, type Obstacle } from '../../sim/robots/collision';
import { LED, makeCobot, poseAt, solve, upgradeArm, urTrack } from '../../sim/robots/ur-arm';
import { KR10_R1440, UR10E, UR20, type URModel } from '../../sim/robots/ur-kinematics';
import { runSeq, type Pose, type Step } from '../../sim/sequencer';
import { Track, line } from '../../sim/track';
import { DEFAULT_WCM, newUnit, testPasses, type WcmParams } from './logic';

// ---------- layout ----------
/** Robot axis in the drawing (metres): world x = drawing x − RX, world z = −(drawing y − RY). */
const RX = 5.25, RY = 2.35;
export const dwg = (x: number, y: number): [number, number] => [x - RX, -(y - RY)];
/**
 * Robots to choose from (HARMAN uses only UR or KUKA). `ped`: pedestal height: the UR10e shoulder near 1.08 m; the UR20
 * one lower (0.89 m: its long upper arm would lift the elbow to the cage top), the KUKA A2 too (0.875 m), so its arm slopes down to the machine windows and the wrist stays bent (straight is a wrist
 * singularity). `tuck`: tool radius while turning (the long UR20 arm folds less, or its elbow swings into the cage). `move`: time scale of the moves, from the joint speeds in the data sheets: UR10e 120/120/180 °/s on the
 * main axes, UR20 120/120/150, KUKA KR 10 R1440-2 220/210/270 (≈ 1.8 × the UR10e). PROVISIONAL: real cycle times
 * depend on the programmed speeds and accelerations.
 */
export const ROBOTS = {
  ur10e: { label: 'UR10e', model: UR10E, ped: 0.9, pedW: 0.36, move: 0.75, tuck: 0.38, safe: 1.3, dip: 0, iters: 10 },
  ur20: { label: 'UR20', model: UR20, ped: 0.65, pedW: 0.36, move: 0.8, tuck: 0.5, safe: 1.3, dip: 0, iters: 10 },
  kuka: { label: 'KUKA KR 10 R1440-2', model: KR10_R1440, ped: 0.45, pedW: 0.42, move: 0.42, tuck: 0.4, safe: 1.3, dip: 0.35, iters: 30 },
} satisfies Record<string, RobotSpec>;
interface RobotSpec { label: string; model: URModel; ped: number; pedW: number; move: number; tuck: number; safe: number; dip: number; iters: number }
export type RobotId = keyof typeof ROBOTS;
export const isRobotId = (s: string | null): s is RobotId => !!s && s in ROBOTS;
/** WCM module (wireless charging module): length, width, thickness. PROVISIONAL (from the video). */
export const MOD = { l: 0.17, h: 0.12, t: 0.035 };
/** Module centre in a box: 5 mm behind the front face. */
const SEAT_IN = 0.005 + MOD.t / 2;
/** Flange → grip point along the tool axis; approach distance in front of a window. */
const GRIP_D = 0.2, APPROACH = 0.1;
/** Window for a standing module, with room for the open fingers. */
const WIN = { w: 0.27, h: 0.17 };
/** AFT rack (drawing: x 5.98–7.13, moved to y 2.30–3.37): front plane, 2 columns (z) × 2 rows of boxes. */
const AFT = { x: dwg(5.98, 0)[0], z0: dwg(0, 3.37)[1], z1: dwg(0, 2.3)[1], depth: 1.15, cols: [dwg(0, 3.1)[1], dwg(0, 2.53)[1]], rows: [1.36, 1.05], y0: 0.75, y1: 1.62, h: 1.95 };
/** Laser Mark (drawing: x 5.93–7.08, y 1.49–2.29): front plane x, z range; one window. */
const LASER = { x: dwg(5.93, 0)[0], z0: dwg(0, 2.29)[1], z1: dwg(0, 1.49)[1], depth: 1.15, y: 1.06, h: 1.95 };
/** CSL (drawing: x 4.30–5.25, y 0.65–1.65): x range, front plane z; one window. */
const CSL = { x0: dwg(4.3, 0)[0], x1: dwg(5.25, 0)[0], z: dwg(0, 1.65)[1], depth: 1.0, y: 1.06, h: 1.8 };
/** Infeed belt along z in the FA02 / AFT gap (from the FA02 corner to the pick point); outfeed belt along x to packing. */
const IN = { x: dwg(5.72, 0)[0], z0: dwg(0, 3.95)[1], z1: dwg(0, 2.86)[1], top: 0.8, pick: dwg(0, 2.95)[1], speed: 0.15, w: 0.3 };
const OUT = { z: dwg(0, 2.1)[1], x0: dwg(4.68, 0)[0], x1: dwg(3.45, 0)[0], top: 0.85, place: dwg(4.75, 0)[0], speed: 0.2, w: 0.22 };
/** NOK cabinet through the west wall: hatch inside (x from xIn to hatch), locked drawer outside (face at xOut). */
const NOKC = { z: dwg(0, 2.7)[1], xIn: dwg(4.72, 0)[0], hatch: dwg(4.48, 0)[0], xOut: dwg(4.08, 0)[0], top: 0.95, w: 0.36 };
/** NR-12 cage: west and north walls, FA02 side, height, mesh; door on the north wall (FA02 aisle). */
const CAGE = { xw: dwg(4.3, 0)[0], zn: dwg(0, 3.1)[1], xFa: dwg(5.25, 0)[0], zGap: dwg(0, 3.42)[1], h: 2.0, mesh: 0.03, door: [dwg(4.42, 0)[0], dwg(5.12, 0)[0]] as const };
/** HMI outside the cage, on the aisle north-west of the cell, facing the people who come along it. */
const HMI = { x: -1.95, z: -0.55, ry: -2.6 };
/** Robot travel: tool radius when turning, flange height while turning. */
/** Base turn limit (rad, base angle measured from +x toward −z): about 115°, to the north-north-west. */
const BASE_CUT = 2.0;
/** IK iterations per frame: the robot's own (the KUKA wrist passes near its singularity and needs more), unless set. */
let IK_ITERS: number | null = null;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface WcmStats {
  t: number; loaded: number; ok: number; nok: number;
  firstTests: number; firstFails: number; retests: number; recovered: number; falseNok: number; realNok: number;
  robotT: number; aftT: number; laserT: number; cslT: number;
  maxIkErr: number; minClear: number; minClearAt: string;
}
const newStats = (): WcmStats => ({
  t: 0, loaded: 0, ok: 0, nok: 0, firstTests: 0, firstFails: 0, retests: 0, recovered: 0, falseNok: 0, realNok: 0,
  robotT: 0, aftT: 0, laserT: 0, cslT: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '',
});
export const modulesPerHour = (s: WcmStats) => (s.t > 300 && s.ok + s.nok >= 3 ? ((s.ok + s.nok) / s.t) * 3600 : null);

interface Attempt { box: string; pass: boolean }
interface Unit { obj: THREE.Group; sn: string; defect: boolean; attempts: Attempt[]; laser: boolean; csl: boolean; z: number }
type SlotState = 'free' | 'reserved' | 'seated' | 'testing' | 'done' | 'picking';
type Kind = 'aft' | 'laser' | 'csl';
interface Slot {
  id: string; kind: Kind;
  /** Seat (module centre) in world, insertion direction (into the machine). */
  g: THREE.Vector3; n: THREE.Vector3;
  state: SlotState; unit: Unit | null; t: number; firstLoad: boolean;
  show: (s: Slot) => void;
}
export interface TraceRow { sn: string; a1: string; a2: string; laser: string; csl: string; dest: 'OK' | 'NOK' }

const serial = (n: number) => `HW26-${String(73000 + n).padStart(6, '0')}`;
const wrapNear = (a: number, ref: number) => a + 2 * Math.PI * Math.round((ref - a) / (2 * Math.PI));

export function createWcmCell(scene: THREE.Scene, M: Materials, font: string, robotId: RobotId = 'ur10e', tune: Partial<RobotSpec> = {}) {
  const ROBOT: RobotSpec = { ...ROBOTS[robotId], ...tune };
  const SAFE = ROBOT.safe;
  /** Tool tilt while turning: a level tool is dipped by `dip` (industrial arm: a level tool in line with a level arm is
   *  a wrist singularity). */
  const travelTilt = (t: number) => (t > 1 ? t - ROBOT.dip : t);
  /** Move time scale: inside a closed cage the cobot does not need the reduced collaborative speeds. */
  const MOVE = ROBOT.move, TUCK = ROBOT.tuck;
  const params: WcmParams = { ...DEFAULT_WCM };
  let rng = createRng(23);
  const white = std(0xeef0f2, 0.05, 0.55), frameBlack = std(0x3a3f47, 0.3, 0.5), panelBlue = std(0x9cc7e6, 0.1, 0.5);
  const silver = std(0xc9ced4, 0.55, 0.38);
  const obstacles: Obstacle[] = [];
  const solid = (name: string, x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material, parent: THREE.Object3D = scene) => {
    parent.add(at(box(w, h, d, mat), x, y, z));
    obstacles.push(obstacleBox(name, x, y, z, w, h, d));
  };
  /** Flat on a surface: drawn in front of it, so the two never fight over depth (no shimmering stripes). */
  const ON_TOP = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  function plate(text: string, w: number, h: number, bg = '#ffffff', fg = '#0b2f55') {
    const [c, g] = mk(512, Math.max(32, Math.round((512 * h) / w)));
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#1b2430'; g.lineWidth = 6; g.strokeRect(3, 3, c.width - 6, c.height - 6);
    let size = c.height * 0.55;
    g.font = `700 ${size}px ${font}`;
    const tw = g.measureText(text).width;
    if (tw > c.width * 0.9) { size *= (c.width * 0.9) / tw; g.font = `700 ${size}px ${font}`; } // long text: smaller letters, never cut
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height * 0.54);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTex(c), ...ON_TOP }));
  }
  /** Machine screens: canvases redrawn once a second with the state of their positions. */
  const screens: { kind: Kind; g: CanvasRenderingContext2D; tex: THREE.Texture }[] = [];
  function screen(kind: Kind, w: number, h: number) {
    const [c, g] = mk(512, Math.round((512 * h) / w));
    const tex = canvasTex(c);
    screens.push({ kind, g, tex });
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, ...ON_TOP }));
  }
  const lampMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.3 });

  /**
   * Laser Mark rotary table (as in the video): two fixtures back to back. The robot loads and unloads the front one
   * while the module in the back one is marked; the table turns 180° to swap them.
   */
  interface Rotary { kind: 'laser' | 'csl'; back: Unit | null; t: number; done: boolean; turn: number; pivot: THREE.Vector3; n: THREE.Vector3; plate: THREE.Object3D | null; q: THREE.Quaternion[] }
  const newRotary = (kind: 'laser' | 'csl'): Rotary => ({ kind, back: null, t: 0, done: false, turn: -1, pivot: new THREE.Vector3(), n: new THREE.Vector3(), plate: null, q: [] });
  const rotaries: Rotary[] = [];
  const rotaryOf = (k: Kind) => rotaries.find(r => r.kind === k);
  const ROTARY_D = 0.17, ROTARY_TURN = 2;
  const busyRot = (r?: Rotary) => !!r && !!r.back && !r.done && r.turn < 0;

  // ---------- machines: a front panel with windows (cavities behind them), the body behind ----------
  const slots: Slot[] = [];
  /**
   * Machine whose front face is at world (x, z), turned by ry (local +z points to the robot). Front panel from y0 to y1
   * with windows in columns `cols` (local x) and rows `rows` (y). Returns the group and helpers.
   */
  function station(name: string, x: number, z: number, ry: number, o: { w: number; depth: number; y0: number; y1: number; h: number; cols: number[]; rows: number[]; body: THREE.Material }) {
    const cavity = 0.1, win = WIN;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
    g.updateMatrixWorld(true);
    const part = (pname: string, lx: number, y: number, lz: number, w: number, h: number, d: number, mat: THREE.Material) => {
      g.add(at(box(w, h, d, mat), lx, y, lz));
      const b = new THREE.Box3(new THREE.Vector3(lx - w / 2, y - h / 2, lz - d / 2), new THREE.Vector3(lx + w / 2, y + h / 2, lz + d / 2)).applyMatrix4(g.matrixWorld);
      obstacles.push({ name: pname, box: b });
    };
    const { w, depth, y0, y1, h } = o, hh = y1 - y0;
    part(name, 0, y0 / 2, -depth / 2, w, y0 - 0.004, depth, o.body); // base
    part(name, 0, (y1 + h) / 2 + 0.002, -depth / 2, w, h - y1 - 0.004, depth, o.body); // top
    part(name, 0, (y0 + y1) / 2, -cavity - (depth - cavity) / 2, w, hh, depth - cavity, o.body); // body behind the cavities
    const cols = [...o.cols].sort((a, b) => a - b), edges = [-w / 2, ...cols.flatMap(c => [c - win.w / 2, c + win.w / 2]), w / 2];
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i + 1];
      if (b - a > 0.002) part(`painel ${name}`, (a + b) / 2, (y0 + y1) / 2, -cavity / 2, b - a, hh, cavity, o.body);
    }
    const rows = [...o.rows].sort((a, b) => a - b), ys = [y0, ...rows.flatMap(r => [r - win.h / 2, r + win.h / 2]), y1];
    for (const c of cols) for (let i = 0; i < ys.length; i += 2) {
      const a = ys[i], b = ys[i + 1];
      if (b - a > 0.002) part(`painel ${name}`, c, (a + b) / 2, -cavity / 2, win.w, b - a, cavity, o.body);
    }
    for (const c of cols) for (const r of rows) {
      for (const s of [-1, 1]) g.add(at(box(0.012, win.h + 0.024, 0.006, frameBlack), c + s * (win.w / 2 + 0.006), r, 0.003));
      for (const s of [-1, 1]) g.add(at(box(win.w + 0.024, 0.012, 0.006, frameBlack), c, r + s * (win.h / 2 + 0.006), 0.003));
      g.add(at(box(win.w, win.h, 0.004, frameBlack), c, r, -cavity + 0.002));
      for (const cx of [-0.06, 0.06]) g.add(at(box(0.045, 0.03, 0.02, std(0x2b2f36, 0.3, 0.5)), c + cx, r - 0.02, -cavity + 0.014));
      for (const s of [-1, 1]) g.add(at(box(0.016, win.h - 0.03, cavity - 0.01, M.aluDark), c + s * (win.w / 2 - 0.008), r, -cavity / 2));
    }
    const seat = (c: number, r: number) => g.localToWorld(new THREE.Vector3(c, r, -SEAT_IN));
    const inward = new THREE.Vector3(0, 0, -1).transformDirection(g.matrixWorld);
    return { g, part, seat, inward };
  }
  /** Status lamps (FAIL / PASS / RUN) beside a window, in the machine's local frame. */
  function lamps(g: THREE.Group, x: number, y: number) {
    g.add(at(box(0.036, 0.11, 0.006, panelBlue), x, y, 0.003));
    const fail = lampMat(0xef4444), pass = lampMat(0x22c55e), run = lampMat(0xf5b301);
    [fail, pass, run].forEach((m, i) => g.add(at(box(0.02, 0.012, 0.006, m), x, y + 0.03 - i * 0.03, 0.007)));
    return { fail, pass, run };
  }
  const lampShow = (L: { fail: THREE.MeshStandardMaterial; pass: THREE.MeshStandardMaterial; run: THREE.MeshStandardMaterial }, s: Slot) => {
    const last = s.unit?.attempts[s.unit.attempts.length - 1], shown = s.state === 'done' || s.state === 'picking';
    L.run.emissiveIntensity = (rotaryOf(s.kind) ? busyRot(rotaryOf(s.kind)) : s.state === 'testing') ? 1.4 : 0.05;
    const ok = s.kind === 'aft' ? last?.pass : true;
    L.pass.emissiveIntensity = shown && s.unit && ok ? 1.8 : 0.05;
    L.fail.emissiveIntensity = shown && s.unit && s.kind === 'aft' && last && !last.pass ? 1.8 : 0.05;
  };

  // AFT rack: 4 test boxes in an aluminium frame (2 × 2), faces the robot (−x)
  {
    const w = AFT.z1 - AFT.z0, zc = (AFT.z0 + AFT.z1) / 2;
    const cols = AFT.cols.map(c => c - zc); // ry = −π/2: local x runs along world +z
    const st = station('rack AFT', AFT.x, zc, -Math.PI / 2, { w, depth: AFT.depth, y0: AFT.y0, y1: AFT.y1, h: AFT.h, cols, rows: AFT.rows, body: silver });
    // aluminium frame posts at the front corners
    for (const s of [-1, 1]) st.g.add(at(box(0.04, AFT.h, 0.04, M.alu), s * (w / 2 - 0.02), AFT.h / 2, 0.021));
    let k = 0;
    for (const c of cols) for (const r of AFT.rows) {
      k++;
      const id = `AFT ${k}`;
      const L = lamps(st.g, c + Math.sign(c || 1) * (WIN.w / 2 + 0.05), r);
      const n = plate(String(k), 0.045, 0.036);
      n.position.set(c + Math.sign(c || 1) * (WIN.w / 2 + 0.05), r + 0.1, 0.004);
      st.g.add(n);
      slots.push({ id, kind: 'aft', g: st.seat(c, r), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false, show: s => lampShow(L, s) });
    }
    const p = plate('AFT · 4 CAIXAS', 0.34, 0.06);
    p.position.set(0, AFT.y1 + 0.12, 0.004);
    st.g.add(p);
    st.part('monitor AFT', 0, AFT.h + 0.2, -0.3, 0.04, 0.4, 0.04, M.aluDark);
    st.part('monitor AFT', 0, AFT.h + 0.42, -0.25, 0.48, 0.3, 0.03, M.black);
    const scr = screen('aft', 0.44, 0.26);
    scr.position.set(0, AFT.h + 0.42, -0.233);
    st.g.add(scr);
    shadowify(st.g);
  }

  // Laser Mark + label (one window, faces the robot (−x)) and CSL (one window, faces the robot (−z))
  function processMachine(kind: 'laser' | 'csl', label: string, x: number, z: number, ry: number, w: number, depth: number, y: number, h: number) {
    const st = station(label, x, z, ry, { w, depth, y0: y - 0.25, y1: y + 0.25, h, cols: [0], rows: [y], body: white });
    st.g.add(at(box(w * 0.9, 0.02, 0.004, M.yellow), 0, y - 0.32, 0.002));
    for (const s of [-1, 1]) st.g.add(at(box(0.03, 0.5, 0.03, M.yellow), s * (WIN.w / 2 + 0.09), y, 0.016)); // light curtain columns at the window
    const L = lamps(st.g, WIN.w / 2 + 0.16, y);
    const p = plate(label, Math.min(0.5, w * 0.6), 0.07);
    p.position.set(0, y + 0.4, 0.004);
    st.g.add(p);
    const scr = screen(kind, 0.3, 0.18);
    scr.position.set(-w / 4, y + 0.62, 0.004);
    st.g.add(at(box(0.33, 0.21, 0.01, M.black), -w / 4, y + 0.62, -0.002));
    st.g.add(scr);
    slots.push({ id: kind === 'laser' ? 'LASER' : 'CSL', kind, g: st.seat(0, y), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false, show: s => lampShow(L, s) });
    if (kind === 'laser') {
      // rotary fixture: a dark plate between the two fixtures, turning with the table
      const rotary = newRotary(kind);
      rotaries.push(rotary);
      rotary.n.copy(st.inward);
      rotary.pivot.copy(st.seat(0, y)).addScaledVector(st.inward, ROTARY_D);
      const pl = at(box(WIN.w - 0.05, WIN.h - 0.03, 0.012, std(0x23272e, 0.3, 0.5)), 0, 0, 0);
      pl.position.copy(rotary.pivot);
      pl.rotation.y = Math.atan2(st.inward.x, st.inward.z);
      scene.add(pl);
      rotary.plate = pl;
    }
    shadowify(st.g);
    return st;
  }
  processMachine('laser', 'LASER MARK + ETIQUETA', LASER.x, (LASER.z0 + LASER.z1) / 2, -Math.PI / 2, LASER.z1 - LASER.z0, LASER.depth, LASER.y, LASER.h);
  processMachine('csl', 'CSL', (CSL.x0 + CSL.x1) / 2, CSL.z, Math.PI, CSL.x1 - CSL.x0, CSL.depth, CSL.y, CSL.h);
  const aftSlots = slots.filter(s => s.kind === 'aft'), laserSlot = slots.find(s => s.kind === 'laser')!, cslSlot = slots.find(s => s.kind === 'csl')!;

  // ---------- the other posts of the drawing (context: blocks with their names) ----------
  /**
   * A post of the drawing, for context: a bench (top at `bench`) and, for the machine cells, an aluminium-profile frame up
   * to `h` (posts and top rails only, so it does not hide the cell). Plate with the name on the aisle side.
   */
  function block(name: string, x0: number, x1: number, y0: number, y1: number, bench: number, h: number, faceSouth = true, mat: THREE.Material = table) {
    const [ax, az] = dwg(x0, y1), [bx, bz] = dwg(x1, y0), cx = (ax + bx) / 2, cz = (az + bz) / 2, w = bx - ax, d = bz - az;
    solid(name, cx, bench / 2, cz, w, bench, d, mat);
    if (h > bench) {
      const t = 0.035;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) scene.add(at(box(t, h - bench, t, M.alu), cx + sx * (w / 2 - t / 2), (h + bench) / 2, cz + sz * (d / 2 - t / 2)));
      for (const sz of [-1, 1]) scene.add(at(box(w, t, t, M.alu), cx, h - t / 2, cz + sz * (d / 2 - t / 2)));
      for (const sx of [-1, 1]) scene.add(at(box(t, t, d, M.alu), cx + sx * (w / 2 - t / 2), h - t / 2, cz));
      scene.add(at(box(w * 0.5, 0.25, d * 0.4, M.cabinet), cx, bench + 0.125, cz)); // fixture on the bench
    }
    if (bench < 0.5) return; // low items (pallet): no plate
    const p = plate(name, Math.min(0.6, w * 0.85), 0.07);
    p.position.set(cx, bench - 0.1, faceSouth ? bz + 0.001 : az - 0.001);
    if (!faceSouth) p.rotation.y = Math.PI;
    scene.add(p);
  }
  const table = std(0xd2d6db, 0.1, 0.6);
  block('TESTE FUNCIONAL 1', 0.4, 1.27, 3.78, 4.9, 0.9, 1.9);
  block('FLOW TESTE FUNC.', 1.3, 2.0, 3.83, 5.0, 0.85, 0);
  block('TESTE FUNCIONAL 2', 2.25, 3.1, 3.73, 4.85, 0.9, 1.9);
  block('FLOW HEAT SINK', 3.12, 3.5, 3.73, 5.2, 0.85, 0);
  block('SCREW WCM 1', 3.6, 4.25, 3.7, 4.9, 0.9, 1.9);
  block('FLOW COVER', 4.3, 4.7, 3.73, 5.15, 0.85, 0);
  block('SCREW WCM 2 · FA02', 4.8, 5.55, 3.65, 4.75, 0.9, 1.9);
  block('ETIQUETAS', 5.27, 5.72, 0.95, 1.55, 1.0, 0, false);
  block('EMBALAGEM', 3.1, 4.2, 0.88, 1.65, 0.9, 0, false);
  block('OQC', 2.37, 3.0, 0.78, 1.68, 0.9, 0, false);
  block('PALLET', 1.35, 2.37, 1.25, 2.37, 0.15, 0, false, std(0xa57a45, 0.05, 0.8));
  block('CAIXA VAZIA', 0.7, 1.18, 0.72, 1.9, 0.9, 1.6, false);
  // pallet load and the packing tape roll (visual)
  { const [px, pz] = dwg(1.86, 1.81); scene.add(at(box(0.9, 0.7, 0.9, std(0xc9a46a, 0.05, 0.85)), px, 0.5, pz)); }
  { const [px, pz] = dwg(3.43, 1.38); scene.add(at(cyl(0.12, 0.12, 0.08, M.dark, 20), px, 0.94, pz)); }

  // ---------- belts ----------
  const inTex = buildConveyor(scene, M, new Track([line(IN.x, IN.z0, IN.x, IN.z1)], false), IN.w, IN.top, { evenLegs: true });
  const outTex = buildConveyor(scene, M, new Track([line(OUT.x0, OUT.z, OUT.x1, OUT.z)], false), OUT.w, OUT.top, { evenLegs: true });
  obstacles.push(obstacleBox('esteira de entrada', IN.x, (IN.top - 0.005) / 2, (IN.z0 + IN.z1) / 2, IN.w + 0.1, IN.top - 0.005, IN.z1 - IN.z0));
  for (const s of [-1, 1]) obstacles.push(obstacleBox('guia da esteira de entrada', IN.x + s * (IN.w / 2 + 0.03), IN.top + 0.02, (IN.z0 + IN.z1) / 2, 0.05, 0.05, IN.z1 - IN.z0));
  obstacles.push(obstacleBox('esteira de saída', (OUT.x0 + OUT.x1) / 2, (OUT.top - 0.005) / 2, OUT.z, OUT.x0 - OUT.x1, OUT.top - 0.005, OUT.w + 0.1));
  for (const s of [-1, 1]) obstacles.push(obstacleBox('guia da esteira de saída', (OUT.x0 + OUT.x1) / 2, OUT.top + 0.02, OUT.z + s * (OUT.w / 2 + 0.03), OUT.x0 - OUT.x1, 0.05, 0.05));
  solid('batente da entrada', IN.x, IN.top + 0.02, IN.pick + MOD.h / 2 + 0.022, IN.w - 0.04, 0.03, 0.02, M.yellow);
  const outSign = plate('PARA A EMBALAGEM', 0.3, 0.05);
  outSign.position.set((OUT.x1 + CAGE.xw) / 2, OUT.top - 0.08, OUT.z + OUT.w / 2 + 0.062);
  scene.add(outSign);

  // ---------- NOK cabinet: closed box through the west wall; hatch on top inside, locked drawer outside ----------
  const red = std(0xc93636, 0.1, 0.5);
  const ncx = (NOKC.xIn + NOKC.xOut) / 2;
  solid('armário NOK', ncx, (NOKC.top - 0.005) / 2, NOKC.z, NOKC.xIn - NOKC.xOut, NOKC.top - 0.005, NOKC.w, M.cabinet);
  scene.add(at(box(NOKC.xIn - NOKC.hatch - 0.04, 0.004, NOKC.w - 0.04, std(0x15171b, 0.2, 0.8)), (NOKC.xIn + NOKC.hatch) / 2, NOKC.top - 0.002, NOKC.z));
  for (const s of [-1, 1]) solid('borda da gaveta NOK', (NOKC.xIn + NOKC.hatch) / 2, NOKC.top + 0.02, NOKC.z + s * (NOKC.w / 2 - 0.0075), NOKC.xIn - NOKC.hatch, 0.04, 0.015, red);
  scene.add(at(box(0.015, 0.04, NOKC.w, red), NOKC.hatch - 0.0075, NOKC.top + 0.02, NOKC.z));
  {
    const d = new THREE.Group();
    d.position.set(NOKC.xOut, 0, NOKC.z); d.rotation.y = -Math.PI / 2; // drawer face looks west (−x)
    scene.add(d);
    d.add(at(box(NOKC.w - 0.04, 0.4, 0.02, std(0xb22a2a, 0.1, 0.5)), 0, 0.5, 0.01));
    d.add(at(box(0.18, 0.025, 0.03, M.alu), 0, 0.63, 0.035));
    d.add(at(cyl(0.02, 0.02, 0.02, M.alu, 16), 0.12, 0.63, 0.03).rotateX(Math.PI / 2));
    const sign = plate('NOK · TRANCADO', 0.32, 0.055);
    sign.position.set(0, 0.86, 0.001);
    d.add(sign);
  }
  const [nc, ng] = mk(256, 96);
  const nokTex = canvasTex(nc);
  {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.055), new THREE.MeshBasicMaterial({ map: nokTex, toneMapped: false, ...ON_TOP }));
    m.position.set(NOKC.xOut - 0.001, 0.77, NOKC.z); m.rotation.y = -Math.PI / 2;
    scene.add(m);
  }
  let nokIn = 0;
  const drawNok = () => {
    ng.fillStyle = '#111'; ng.fillRect(0, 0, 256, 96);
    ng.fillStyle = '#ff3b30'; ng.font = `700 58px ${font}`; ng.textAlign = 'center'; ng.textBaseline = 'middle';
    ng.fillText(`NOK ${nokIn}`, 128, 52);
    nokTex.needsUpdate = true;
  };
  drawNok();
  const dropping: { obj: THREE.Object3D; u: number }[] = [];

  // ---------- NR-12 cage: mesh panels to the floor; the machines close their own sides ----------
  const cage = new THREE.Group();
  scene.add(cage);
  const [mc, mg] = mk(128, 128);
  mg.clearRect(0, 0, 128, 128);
  mg.strokeStyle = 'rgba(30,34,40,0.9)'; mg.lineWidth = 3;
  for (let i = 0; i <= 128; i += 16) { mg.beginPath(); mg.moveTo(i, 0); mg.lineTo(i, 128); mg.stroke(); mg.beginPath(); mg.moveTo(0, i); mg.lineTo(128, i); mg.stroke(); }
  const meshTex = canvasTex(mc);
  meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
  meshTex.anisotropy = 8;
  // blended, not cut out: far away the wires fade to a light grey instead of shimmering
  const meshMat = (tex: THREE.Texture) => new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 });
  const C = CAGE, H = C.h;
  const frame = std(0xf2c230, 0.15, 0.45), post = std(0x22252b, 0.3, 0.5);
  function panel(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) {
    const len = Math.hypot(x1 - x0, z1 - z0), hh = y1 - y0;
    if (len < 0.01 || hh < 0.01) return;
    const tex = meshTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(len / C.mesh / 8, hh / C.mesh / 8);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, hh), meshMat(tex));
    p.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    p.userData.noShadow = true;
    cage.add(p);
    const fr = new THREE.Group();
    fr.position.copy(p.position);
    fr.rotation.y = p.rotation.y;
    for (const s of [-1, 1]) fr.add(at(box(len, 0.03, 0.025, frame), 0, s * (hh / 2 - 0.015), 0));
    for (const s of [-1, 1]) fr.add(at(box(0.03, hh - 0.06, 0.025, frame), s * (len / 2 - 0.015), 0, 0));
    cage.add(fr);
    obstacles.push(obstacleBox('gaiola NR-12', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, hh, Math.abs(z1 - z0) + 0.03));
  }
  const postAt = (x: number, z: number) => { cage.add(at(box(0.05, H + 0.04, 0.05, post), x, (H + 0.04) / 2, z)); obstacles.push(obstacleBox('poste da gaiola', x, (H + 0.04) / 2, z, 0.05, H + 0.04, 0.05)); };
  const gap = 0.03;
  // west wall (CSL corner → north corner): output belt window (curtain), NOK cabinet (panel above it)
  const zCsl = CSL.z, zOutA = OUT.z - 0.2, zOutB = OUT.z + 0.2, zNokA = NOKC.z - NOKC.w / 2 - 0.03, zNokB = NOKC.z + NOKC.w / 2 + 0.03;
  for (const [a, b, y0, y1] of [
    [C.zn, zNokA, 0.02, H], [zNokA, zNokB, NOKC.top + 0.03, H], [zNokB, zOutA, 0.02, H],
    [zOutA, zOutB, OUT.top + 0.3, H], [zOutA, zOutB, 0.02, OUT.top - 0.12], [zOutB, zCsl, 0.02, H],
  ] as const) panel(C.xw, a + gap, C.xw, b - gap, y0, y1);
  // north wall (to the FA02 aisle), with the door; FA02 side; the gap to the AFT rack with the infeed window
  panel(C.xw + gap, C.zn, C.door[0] - gap, C.zn, 0.02, H);
  panel(C.door[1] + gap, C.zn, C.xFa - gap, C.zn, 0.02, H);
  panel(C.xFa, C.zn - gap, C.xFa, C.zGap + gap, 0.02, H);
  const inA = IN.x - 0.22, inB = IN.x + 0.22;
  panel(C.xFa + gap, C.zGap, inA - gap, C.zGap, 0.02, H);
  panel(inA + gap, C.zGap, inB - gap, C.zGap, IN.top + 0.3, H); panel(inA + gap, C.zGap, inB - gap, C.zGap, 0.02, IN.top - 0.12);
  panel(inB + gap, C.zGap, AFT.x - 0.02, C.zGap, 0.02, H);
  // between the AFT rack and the Laser, and between the Laser and the CSL (south side)
  panel(CSL.x1 + gap, CSL.z - 0.02, LASER.x - gap, CSL.z - 0.02, 0.02, H);
  for (const [x, z] of [[C.xw, C.zn], [C.xw, zNokA], [C.xw, zNokB], [C.xw, zOutA], [C.xw, zOutB], [C.xw, zCsl], [C.door[0], C.zn], [C.door[1], C.zn], [C.xFa, C.zn], [C.xFa, C.zGap], [inA, C.zGap], [inB, C.zGap]] as const) postAt(x, z);
  // light curtains at the belt windows
  for (const z of [zOutA + 0.05, zOutB - 0.05]) cage.add(at(box(0.035, 0.4, 0.035, M.yellow), C.xw + 0.05, OUT.top + 0.12, z));
  for (const x of [inA + 0.05, inB - 0.05]) cage.add(at(box(0.035, 0.4, 0.035, M.yellow), x, IN.top + 0.12, C.zGap + 0.05));
  // door (closed): leaf, handle, guard-locking switch with a steady lamp, lockout hasp and padlock, escape release inside
  const yel = std(0xf2c230, 0.1, 0.4), redM = std(0xd62828, 0.1, 0.4), lit = (c: number) => std(c, 0, 0.4, { emissive: new THREE.Color(c), emissiveIntensity: 0.8 });
  panel(C.door[0] + 0.04, C.zn - 0.04, C.door[1] - 0.04, C.zn - 0.04, 0.06, H - 0.04);
  cage.add(at(box(0.03, 0.22, 0.04, M.dark), C.door[1] - 0.12, 1.05, C.zn - 0.08));
  cage.add(at(box(0.08, 0.16, 0.06, yel), C.door[1] - 0.1, 1.3, C.zn - 0.09));
  cage.add(at(box(0.03, 0.03, 0.02, lit(0x22c55e)), C.door[1] - 0.1, 1.34, C.zn - 0.125));
  cage.add(at(box(0.06, 0.08, 0.02, M.alu), C.door[1] - 0.1, 1.15, C.zn - 0.07));
  cage.add(at(box(0.04, 0.05, 0.02, redM), C.door[1] - 0.1, 1.1, C.zn - 0.085));
  cage.add(at(box(0.04, 0.12, 0.05, redM), C.door[1] - 0.1, 1.3, C.zn + 0.04));
  const estop = (x: number, y: number, z: number, ry: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    g.add(at(box(0.08, 0.08, 0.06, yel), 0, 0, 0));
    g.add(at(cyl(0.028, 0.028, 0.025, redM, 18), 0, 0, 0.042).rotateX(Math.PI / 2));
    cage.add(g);
    return g;
  };
  // access control box next to the door, on the FA02 aisle side: emergency stop, access request, reset, mode key
  {
    const ctrl = new THREE.Group();
    ctrl.position.set(C.door[0] - 0.2, 0, C.zn - 0.1); ctrl.rotation.y = Math.PI;
    cage.add(ctrl);
    ctrl.add(at(box(0.05, 1.3, 0.05, post), 0, 0.65, -0.05));
    ctrl.add(at(box(0.2, 0.36, 0.1, std(0xd7dbe0, 0.2, 0.5)), 0, 1.3, 0));
    ctrl.add(at(box(0.07, 0.07, 0.02, yel), 0, 1.42, 0.055));
    ctrl.add(at(cyl(0.025, 0.025, 0.025, redM, 18), 0, 1.42, 0.075).rotateX(Math.PI / 2));
    ([[0x22c55e, -0.05], [0x2563eb, 0.05]] as const).forEach(([c, dx]) => ctrl.add(at(cyl(0.018, 0.018, 0.02, std(c, 0.1, 0.4), 14), dx, 1.3, 0.06).rotateX(Math.PI / 2)));
    ctrl.add(at(box(0.035, 0.035, 0.02, M.dark), 0, 1.19, 0.06));
    const s = plate('ACESSO · REARME', 0.22, 0.04);
    s.position.set(0, 1.53, 0.051);
    ctrl.add(s);
  }
  // emergency stops: at the outfeed end (packing), on the NOK drawer side, inside next to the door
  estop(OUT.x1 + 0.1, OUT.top + 0.05, OUT.z + OUT.w / 2 + 0.12, 0);
  estop(C.xw - 0.06, 1.25, NOKC.z + NOKC.w / 2 + 0.2, -Math.PI / 2);
  estop(C.door[0] + 0.12, 1.3, C.zn + 0.05, 0);
  // signs and floor stripes
  const warn = (txt: string, x: number, y: number, z: number, ry: number, w = 0.5) => { const p = plate(txt, w, 0.09, '#f2c230', '#111111'); p.position.set(x, y, z); p.rotation.y = ry; cage.add(p); };
  const dmid = (C.door[0] + C.door[1]) / 2;
  warn('PERIGO · ROBÔ EM OPERAÇÃO', dmid, 1.78, C.zn - 0.07, Math.PI, 0.55);
  warn('SOMENTE PESSOAL AUTORIZADO', dmid, 1.66, C.zn - 0.07, Math.PI, 0.55);
  warn('PERIGO · ROBÔ EM OPERAÇÃO', C.xw - 0.03, 1.6, (zOutB + zCsl) / 2, -Math.PI / 2, 0.3);
  warn('PERIGO · ROBÔ EM OPERAÇÃO', C.xw - 0.03, 1.6, NOKC.z, -Math.PI / 2, 0.3);
  const floorMat = std(0xf2c230, 0, 0.7);
  const stripe = (x0: number, z0: number, x1: number, z1: number) => cage.add(at(box(Math.max(0.07, Math.abs(x1 - x0)), 0.004, Math.max(0.07, Math.abs(z1 - z0)), floorMat), (x0 + x1) / 2, 0.003, (z0 + z1) / 2));
  const o = 0.12;
  stripe(C.xw - o, C.zn - o, C.xw - o, zNokA); stripe(C.xw - o, zNokB, C.xw - o, zOutA); stripe(C.xw - o, zOutB, C.xw - o, zCsl);
  stripe(C.xw - o, C.zn - o, C.door[0] - 0.05, C.zn - o); stripe(C.door[1] + 0.05, C.zn - o, C.xFa, C.zn - o);
  shadowify(cage);
  const cageObstacles = new Set(obstacles.filter(x => x.name === 'gaiola NR-12' || x.name === 'poste da gaiola'));

  // ---------- HMI and stack light (outside the cage; steady lamps, nothing blinks) ----------
  const [hc, hg] = mk(760, 440);
  const hTex = canvasTex(hc);
  const hmi = new THREE.Group();
  hmi.position.set(HMI.x, 0, HMI.z);
  hmi.rotation.y = HMI.ry;
  scene.add(hmi);
  hmi.add(at(box(0.6, 1.4, 0.45, M.cabinet), 0, 0.7, 0));
  hmi.add(at(box(0.12, 0.1, 0.08, M.aluDark), 0, 1.45, 0.02));
  const mon = new THREE.Group();
  mon.position.set(0, 1.74, 0.05);
  mon.rotation.x = -0.18;
  hmi.add(mon);
  mon.add(at(box(0.74, 0.45, 0.05, M.black), 0, 0, 0));
  const hscr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.405), new THREE.MeshBasicMaterial({ map: hTex, toneMapped: false, ...ON_TOP }));
  hscr.position.set(0, 0, 0.032);
  mon.add(hscr);
  shadowify(hmi);
  obstacles.push(obstacleBox('IHM', HMI.x, 1.0, HMI.z, 0.9, 2.0, 0.9));
  { const e = estop(0, 0, 0, 0); cage.remove(e); e.position.set(0.2, 1.3, 0.245); hmi.add(e); }
  const stack = new THREE.Group();
  stack.position.set(C.xw + 0.1, H + 0.02, zCsl - 0.1); // at the packing corner, in view of the packing operator
  scene.add(stack);
  stack.add(at(cyl(0.02, 0.02, 0.25, M.alu, 8), 0, 0.12, 0));
  const lights = [0xef4444, 0xf59e0b, 0x22c55e].map((c, i) => { const m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.35 }); stack.add(at(cyl(0.06, 0.06, 0.09, m, 16), 0, 0.3 + (2 - i) * 0.1, 0)); return m; });
  stack.add(at(cyl(0.065, 0.065, 0.03, M.dark, 16), 0, 0.6, 0));

  // ---------- robot and parallel gripper ----------
  const arm = makeCobot(scene, M, { x: 0, z: 0, L1: 0.61, L2: 0.57, ped: ROBOT.ped, pedW: ROBOT.pedW });
  arm.tool.rotation.order = 'YXZ';
  const gripper = new THREE.Group();
  arm.mount.add(gripper);
  gripper.add(at(cyl(0.045, 0.045, 0.04, M.aluDark, 20), 0, -0.02, 0));
  gripper.add(at(box(0.1, 0.07, 0.08, std(0x2d3a4a, 0.3, 0.45)), 0, -0.075, 0));
  gripper.add(at(box(0.24, 0.025, 0.055, M.alu), 0, -0.1225, 0));
  gripper.add(at(box(0.05, 0.03, 0.03, M.blue), 0, -0.06, 0.055));
  const FINGER = { open: 0.115, closed: MOD.l / 2 + 0.008 };
  const fingers = [-1, 1].map(s => {
    const f = new THREE.Group();
    f.add(at(box(0.014, 0.07, 0.045, M.aluDark), 0, -0.168, 0)); // finger tips 5 mm above the module bottom
    f.add(at(box(0.006, 0.03, 0.04, M.rubber), -s * 0.009, -0.19, 0));
    f.position.x = s * FINGER.open;
    gripper.add(f);
    return f;
  });
  const grip = new THREE.Object3D();
  grip.position.y = -GRIP_D;
  gripper.add(grip);
  shadowify(gripper);
  let fingerTarget = FINGER.open;

  const shoulder = () => arm.shoulderY;
  /** Tool down over (x, z), grip point at height y; module long side along the given world angle (half turns). */
  function downPose(x: number, y: number, z: number): Pose {
    const p = poseAt(arm, x, z, y + GRIP_D);
    return [p[0], p[1], p[2], 0, Math.PI * Math.round((p[0] - Math.PI / 2) / Math.PI)];
  }
  /** Tool level, pointing along n (into a machine), grip point at g. */
  function facePose(g: THREE.Vector3, n: THREE.Vector3): Pose {
    const p = poseAt(arm, g.x - n.x * GRIP_D, g.z - n.z * GRIP_D, g.y);
    return [p[0], p[1], p[2], Math.PI / 2, wrapNear(Math.atan2(-n.x, -n.z), p[0] - Math.PI / 2)];
  }
  const _v = new THREE.Vector3();
  const seatPose = (s: Slot) => facePose(s.g, s.n);
  const approachPose = (s: Slot) => facePose(_v.copy(s.g).addScaledVector(s.n, -APPROACH), s.n);
  const PICK_Y = IN.top + MOD.t / 2 + 0.001, PLACE_Y = OUT.top + MOD.t / 2 + 0.003, NOK_Y = NOKC.top + MOD.t / 2 + 0.003, NOK_X = (NOKC.xIn + NOKC.hatch) / 2;
  const pickPose = downPose(IN.x, PICK_Y, IN.pick), pickAbove = downPose(IN.x, PICK_Y + 0.12, IN.pick);
  const placePose = downPose(OUT.place, PLACE_Y, OUT.z), placeAbove = downPose(OUT.place, PLACE_Y + 0.12, OUT.z);
  const nokPose = downPose(NOK_X, NOK_Y, NOKC.z), nokAbove = downPose(NOK_X, NOK_Y + 0.12, NOKC.z);
  const idle: Pose = [-Math.PI / 2, TUCK, SAFE - shoulder(), 0, -Math.PI];
  upgradeArm(scene, arm, idle, ROBOT.model);
  const q0 = arm.ur!.q.slice();

  // ---------- modules ----------
  const housing = std(0x2b2e33, 0.2, 0.55), coil = std(0xc77b30, 0.6, 0.4), alu = std(0xb9bec4, 0.7, 0.35);
  const [sc, sg] = mk(128, 48);
  sg.fillStyle = '#fff'; sg.fillRect(0, 0, 128, 48);
  sg.fillStyle = '#111'; for (let i = 0, x = 6; x < 122; i++) { const w = ((i * 7919) % 3) + 1; if (i % 2 === 0) sg.fillRect(x, 6, w * 1.6, 22); x += w * 1.6; }
  sg.font = `600 13px ${font}`; sg.fillText('SN', 6, 42);
  const stickerMat = new THREE.MeshBasicMaterial({ map: canvasTex(sc), ...ON_TOP });
  const markMat = new THREE.MeshBasicMaterial({ color: 0xe8e8e8, ...ON_TOP });
  function makeModule(): THREE.Group {
    // long side along x, width along z, top cover up (+y); origin at the centre
    const g = new THREE.Group(), { l, h, t } = MOD;
    g.add(at(box(l, t * 0.55, h, alu), 0, -t / 2 + t * 0.275, 0)); // heat sink base
    g.add(at(box(l * 0.96, t * 0.45, h * 0.94, housing), 0, t / 2 - t * 0.225, 0)); // top cover
    g.add(at(cyl(0.035, 0.035, 0.003, coil, 24), -0.025, t / 2 + 0.0015, 0)); // charging coil mark
    const sticker = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.02), stickerMat);
    sticker.rotation.x = -Math.PI / 2; sticker.position.set(0.045, t / 2 + 0.001, -0.025);
    g.add(sticker);
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.012), markMat); // laser mark (shown after the Laser)
    mark.rotation.x = -Math.PI / 2; mark.position.set(0.045, t / 2 + 0.001, 0.025); mark.visible = false; mark.name = 'mark';
    g.add(mark);
    scene.add(g);
    return g;
  }

  // ---------- state ----------
  let units: Unit[] = [];
  let outs: Unit[] = [];
  let outReserved = false;
  let held: Unit | null = null;
  const actor = { seq: [] as Step[], pose: idle.slice() };
  let stats = newStats();
  let seq = 0, arrivalT = 0;
  let trace: TraceRow[] = [];
  const makeUnit = (): Unit => ({ obj: makeModule(), sn: serial(seq++), defect: newUnit(rng, params).defect, attempts: [], laser: false, csl: false, z: IN.z0 + 0.12 });

  // ---------- robot moves ----------
  /**
   * Pose with the base turn kept inside one fixed turn (BASE_CUT − 2π, BASE_CUT]: the cycle goes all around the robot
   * (infeed, AFT, Laser, CSL, packing), so a "shortest turn" would wind the base up turn after turn. The cut is to the
   * north (between the AFT and the NOK drawer), where there is nothing to serve; the robot turns back the other way.
   */
  const near = (p: Pose): (() => Pose) => () => {
    const q = p.slice();
    let k = 0;
    while (q[0] + k > BASE_CUT) k -= 2 * Math.PI;
    while (q[0] + k <= BASE_CUT - 2 * Math.PI) k += 2 * Math.PI;
    q[0] += k; q[4] += k;
    return q;
  };
  const dwell = (dur: number): Step => ({ toFn: () => actor.pose.slice(), dur });
  const reach = (a: Pose, b: Pose) => Math.hypot(b[1] - a[1], b[2] - a[2]);
  /** From wherever the tool is: pull in to the turning radius and up to the safe height, turn, reach the target. */
  const travel = (target: Pose): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => MOVE * (0.25 + reach(a, b) * 1.5) },
    { toFn: () => { const t = near(target)(); return [t[0], TUCK, SAFE - shoulder(), travelTilt(t[3]), t[3] > 1 ? t[0] - Math.PI / 2 : t[4]]; }, durFn: (a, b) => MOVE * (0.3 + Math.max(Math.abs(b[0] - a[0]) * 0.4, Math.abs(b[4] - a[4] - (b[0] - a[0])) * 0.3)) },
    { toFn: near(target), durFn: (a, b) => MOVE * (0.3 + reach(a, b) * 1.5) },
  ];
  const home = (): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => MOVE * (0.25 + reach(a, b) * 1.5), ready: true },
  ];
  const close = (): Step[] => [{ fn: () => { fingerTarget = FINGER.closed; } }, dwell(0.25)];
  const open = (): Step[] => [{ fn: () => { fingerTarget = FINGER.open; } }, dwell(0.25)];
  const take = (u: Unit) => { grip.attach(u.obj); held = u; };

  const insert = (s: Slot): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: MOVE * 0.55 },
    dwell(0.2),
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.copy(s.g);
      s.unit = u; s.state = 'seated'; held = null;
      if (s.kind === 'aft') { if (s.firstLoad) stats.firstTests++; else stats.retests++; }
    } },
    { toFn: near(approachPose(s)), dur: MOVE * 0.4 },
    { fn: () => { s.state = 'testing'; s.t = 0; } },
  ];
  const extract = (s: Slot): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: MOVE * 0.5 },
    ...close(),
    { fn: () => { take(s.unit!); s.unit = null; } },
    { toFn: near(approachPose(s)), dur: MOVE * 0.5 },
    { fn: () => { s.state = 'free'; s.show(s); } },
  ];
  const toOut = (): Step[] => [
    ...travel(placeAbove),
    { toFn: near(placePose), dur: MOVE * 0.45 },
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.set(OUT.place, PLACE_Y, OUT.z);
      u.z = OUT.place; outs.push(u); held = null; outReserved = false;
      finish(u, 'OK');
    } },
    { toFn: near(placeAbove), dur: MOVE * 0.35 },
    ...home(),
  ];
  const toNok = (): Step[] => [
    ...travel(nokAbove),
    { toFn: near(nokPose), dur: MOVE * 0.45 },
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.set(NOK_X, NOK_Y, NOKC.z);
      held = null; dropping.push({ obj: u.obj, u: 0 });
      finish(u, 'NOK');
    } },
    { toFn: near(nokAbove), dur: MOVE * 0.35 },
    ...home(),
  ];
  function loadAft(u: Unit, s: Slot): Step[] {
    s.state = 'reserved'; s.firstLoad = true;
    units.splice(units.indexOf(u), 1);
    return [
      ...travel(pickAbove),
      { toFn: near(pickPose), dur: MOVE * 0.45 },
      ...close(),
      { fn: () => { take(u); stats.loaded++; } },
      { toFn: near(pickAbove), dur: MOVE * 0.4 },
      ...insert(s),
      ...home(),
    ];
  }
  function moveJob(from: Slot, to: Slot, first = false): Step[] {
    from.state = 'picking'; to.state = 'reserved'; to.firstLoad = first;
    return [...extract(from), ...insert(to), ...home()];
  }
  function outJob(s: Slot): Step[] { s.state = 'picking'; outReserved = true; return [...extract(s), ...toOut()]; }
  function nokJob(s: Slot): Step[] { s.state = 'picking'; return [...extract(s), ...toNok()]; }
  function finish(u: Unit, dest: 'OK' | 'NOK') {
    const [a, b] = u.attempts, fmt = (x?: Attempt) => (x ? `${x.box.replace('AFT ', 'C')} ${x.pass ? 'PASS' : 'FAIL'}` : '—');
    if (dest === 'OK') { stats.ok++; if (u.attempts.length === 2) stats.recovered++; }
    else { stats.nok++; if (u.defect) stats.realNok++; else stats.falseNok++; }
    trace.unshift({ sn: u.sn, a1: fmt(a), a2: fmt(b), laser: u.laser ? 'OK' : '—', csl: u.csl ? 'OK' : '—', dest });
    if (trace.length > 12) trace.length = 12;
    drawHmi();
  }

  const freeAft = (avoid = '') => aftSlots.find(s => s.state === 'free' && s.id !== avoid) ?? null;
  const outFree = () => !outReserved && !outs.some(u => u.z > OUT.place - 0.3);
  const byWait = (a: Slot, b: Slot) => b.t - a.t;

  /** Downstream first, so the line drains: CSL → packing, Laser → CSL, AFT → Laser / retest / NOK, infeed → AFT. */
  function nextJob(): Step[] | null {
    const done = aftSlots.filter(x => x.state === 'done').sort(byWait);
    const failedOnce = (x: Slot) => x.unit!.attempts.length === 1 && !x.unit!.attempts[0].pass;
    // 1. the AFT is the bottleneck: a failed module first gets another free box (retest), then a free box gets a new module
    for (const s of done.filter(failedOnce)) { const t = freeAft(s.id); if (t) return moveJob(s, t); }
    const u = units.find(x => x.z >= IN.pick - 1e-6);
    if (u) { const t = freeAft(); if (t) return loadAft(u, t); }
    // 2. downstream, so the line drains: CSL → packing, Laser → CSL
    if (cslSlot.state === 'done' && outFree()) return outJob(cslSlot);
    if (laserSlot.state === 'done' && cslSlot.state === 'free') return moveJob(laserSlot, cslSlot);
    // 3. AFT results: second failure → NOK, pass → Laser
    for (const s of done) {
      if (failedOnce(s)) continue;
      const last = s.unit!.attempts[s.unit!.attempts.length - 1];
      if (!last.pass) return nokJob(s);
      if (laserSlot.state === 'free') return moveJob(s, laserSlot);
    }
    // if every box holds a failed module waiting for another box (very rare), the oldest goes to NOK
    const stuck = done.filter(failedOnce);
    if (stuck.length === aftSlots.length) return nokJob(stuck[0]);
    return null;
  }

  // ---------- collision check ----------
  const toolBox = new THREE.Box3();
  let cageOn = true;
  function clearance() {
    gripper.updateWorldMatrix(true, true);
    toolBox.setFromObject(gripper);
    return armClearance(arm, cageOn ? obstacles : obstacles.filter(x => !cageObstacles.has(x)), [toolBox]);
  }
  /** The arm against itself: drawn link parts at least 3 links apart (neighbours share a joint). */
  const LINK = ['base', 'coluna', 'braço', 'cotovelo', 'antebraço', 'punho', 'flange'];
  function selfClearance() {
    const caps = linkCapsules(arm, 0.005);
    let min = Infinity, at = '';
    for (const a of caps) for (const b of caps) if (b.link - a.link >= 3) {
      const d = capsuleGap(a, b);
      if (d < min) { min = d; at = `${LINK[a.link]} × ${LINK[b.link]}`; }
    }
    return { min, at };
  }
  function checkClearance() {
    const c = clearance();
    if (c.min < stats.minClear) { stats.minClear = c.min; stats.minClearAt = `${c.name} (${c.part})`; }
    // the drawn parts too (housings and motors stick out of the line between the joints)
    const obs = cageOn ? obstacles : obstacles.filter(x => !cageObstacles.has(x));
    for (const k of linkCapsules(arm, 0)) for (const o of obs) {
      const d = capsuleBoxGap(k, o);
      if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `${o.name} (peça do ${LINK[k.link]})`; }
    }
    const sc = selfClearance();
    if (sc.min < stats.minClear) { stats.minClear = sc.min; stats.minClearAt = `o próprio braço (${sc.at})`; }
  }

  // ---------- machine screens ----------
  const STATE: Record<SlotState, [string, string]> = {
    free: ['LIVRE', '#64748b'], reserved: ['CARREGANDO', '#93c5fd'], seated: ['CARREGANDO', '#93c5fd'],
    testing: ['', '#fbbf24'], done: ['', ''], picking: ['RETIRANDO', '#93c5fd'],
  };
  const timeOf = (k: Kind) => (k === 'aft' ? params.aftS : k === 'laser' ? params.laserS : params.cslS);
  function drawScreens() {
    for (const sc of screens) {
      const g = sc.g, W = g.canvas.width, Hh = g.canvas.height, mine = slots.filter(s => s.kind === sc.kind);
      g.fillStyle = '#0a1520'; g.fillRect(0, 0, W, Hh);
      g.fillStyle = '#0b3a6b'; g.fillRect(0, 0, W, 46);
      g.fillStyle = '#fff'; g.font = `700 26px ${font}`; g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillText(sc.kind === 'aft' ? 'AFT · 4 CAIXAS' : sc.kind === 'laser' ? 'LASER MARK' : 'CSL', 14, 24);
      const rotary = rotaryOf(sc.kind), slotR = sc.kind === 'laser' ? laserSlot : cslSlot;
      if (rotary) {
        const verb = sc.kind === 'laser' ? 'GRAVANDO' : 'EM PROCESSO', doneW = sc.kind === 'laser' ? 'GRAVADO' : 'PRONTO';
        const bands: [string, string, string][] = [
          ['FRENTE', slotR.state === 'free' ? 'LIVRE' : slotR.state === 'done' ? 'PRONTO' : rotary.turn >= 0 ? 'GIRANDO' : slotR.unit ? 'AGUARDANDO' : 'CARREGANDO', slotR.unit?.sn ?? ''],
          [sc.kind === 'laser' ? 'GRAVAÇÃO' : 'PROCESSO', !rotary.back ? 'LIVRE' : rotary.done ? doneW : `${verb} ${Math.max(0, Math.ceil(timeOf(sc.kind) - rotary.t))} s`, rotary.back?.sn ?? ''],
        ];
        const bh = (Hh - 56) / 2;
        bands.forEach(([who, txt, sn], i) => {
          const y0 = 52 + i * bh, c = txt.startsWith(verb) ? '#fbbf24' : txt === 'PRONTO' || txt === doneW ? '#22c55e' : txt === 'LIVRE' ? '#64748b' : '#93c5fd';
          g.fillStyle = '#132638'; g.fillRect(10, y0, W - 20, bh - 6);
          g.fillStyle = c; g.fillRect(10, y0, 9, bh - 6);
          g.fillStyle = '#a9bdd3'; g.font = `600 22px ${font}`; g.fillText(who, 30, y0 + (bh - 6) * 0.3);
          g.fillStyle = c; g.font = `700 28px ${font}`; g.fillText(txt, 30, y0 + (bh - 6) * 0.62);
          g.fillStyle = '#a9bdd3'; g.font = `500 20px ${font}`; g.textAlign = 'right'; g.fillText(sn, W - 20, y0 + (bh - 6) * 0.3); g.textAlign = 'left';
        });
        sc.tex.needsUpdate = true;
        continue;
      }
      const n = mine.length, bh = (Hh - 56) / n;
      mine.forEach((s, i) => {
        const y0 = 52 + i * bh, last = s.unit?.attempts[s.unit.attempts.length - 1];
        let [txt, c] = STATE[s.state];
        if (s.state === 'testing') txt = `${s.kind === 'aft' ? 'TESTANDO' : s.kind === 'laser' ? 'GRAVANDO' : 'EM PROCESSO'} ${Math.max(0, Math.ceil(timeOf(s.kind) - s.t))} s`;
        if (s.state === 'done' || (s.state === 'picking' && s.unit)) {
          const ok = s.kind !== 'aft' || !!last?.pass;
          txt = s.kind === 'aft' ? (ok ? 'PASS' : 'FAIL') : 'PRONTO'; c = ok ? '#22c55e' : '#ef4444';
        }
        g.fillStyle = '#132638'; g.fillRect(10, y0, W - 20, bh - 6);
        g.fillStyle = c; g.fillRect(10, y0, 9, bh - 6);
        const fs = n > 1 ? 26 : 34;
        g.fillStyle = '#e5edf5'; g.font = `700 ${fs}px ${font}`; g.fillText(n > 1 ? String(i + 1) : '', 30, y0 + (bh - 6) * 0.36);
        g.fillStyle = c; g.fillText(txt, n > 1 ? 70 : 30, y0 + (bh - 6) * 0.36);
        g.fillStyle = '#a9bdd3'; g.font = `500 ${fs - 6}px ${font}`;
        if (s.unit) g.fillText(`${s.unit.sn}${s.kind === 'aft' && s.unit.attempts.length > (s.state === 'done' || s.state === 'picking' ? 1 : 0) ? ' · reteste' : ''}`, n > 1 ? 70 : 30, y0 + (bh - 6) * 0.75);
      });
      sc.tex.needsUpdate = true;
    }
  }

  // ---------- HMI ----------
  function drawHmi() {
    drawScreens();
    const g = hg, W = 760;
    g.fillStyle = '#0a1520'; g.fillRect(0, 0, W, 440);
    g.fillStyle = '#0b3a6b'; g.fillRect(0, 0, W, 50);
    g.fillStyle = '#fff'; g.font = `600 26px ${font}`; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('WCM · RASTREABILIDADE POR SERIAL', 16, 26);
    g.font = `600 18px ${font}`; g.fillStyle = '#a9bdd3';
    const cols = [16, 200, 320, 440, 540, 640];
    ['SERIAL', 'AFT 1ª', 'AFT 2ª', 'LASER', 'CSL', 'DESTINO'].forEach((h, i) => g.fillText(h, cols[i], 72));
    g.font = `500 19px ${font}`;
    const col = (t: string) => (t === '—' ? '#64748b' : t.endsWith('FAIL') ? '#f87171' : '#86efac');
    trace.slice(0, 8).forEach((r, i) => {
      const y = 102 + i * 29;
      g.fillStyle = '#e5edf5'; g.fillText(r.sn, cols[0], y);
      [r.a1, r.a2, r.laser, r.csl].forEach((t, j) => { g.fillStyle = col(t); g.fillText(t, cols[j + 1], y); });
      g.fillStyle = r.dest === 'OK' ? '#22c55e' : '#ef4444'; g.font = `700 19px ${font}`; g.fillText(r.dest, cols[5], y); g.font = `500 19px ${font}`;
    });
    g.fillStyle = '#132638'; g.fillRect(0, 350, W, 90);
    g.font = `600 22px ${font}`;
    const af = aftSlots.filter(s => s.state !== 'free').length;
    g.fillStyle = '#a9bdd3'; g.fillText('AFT', 16, 380); g.fillText('LASER · CSL', 230, 380); g.fillText('SAÍDAS', 470, 380);
    g.fillStyle = '#e5edf5';
    g.fillText(`${af}/${aftSlots.length} caixas ocupadas`, 16, 414);
    g.fillText(`${laserSlot.state === 'free' ? 'livre' : 'ocupado'} · ${cslSlot.state === 'free' ? 'livre' : 'ocupado'}`, 230, 414);
    g.fillText(`OK ${stats.ok} · NOK ${stats.nok}`, 470, 414);
    hTex.needsUpdate = true;
  }

  // ---------- start: AFT boxes already testing, at spread-out times (steady state) ----------
  function prefill() {
    aftSlots.forEach((s, i) => {
      const u = makeUnit();
      u.obj.position.copy(s.g);
      u.obj.rotation.set(0, Math.atan2(-s.n.x, -s.n.z), 0);
      u.obj.rotateX(Math.PI / 2);
      s.unit = u; s.state = 'testing'; s.t = ((i + 0.5) / aftSlots.length) * params.aftS;
      s.show(s);
    });
  }

  // ---------- step ----------
  let checkT = 0, hmiT = 0;
  function step(dt: number) {
    stats.t += dt;
    // infeed (from FA02): keep the belt fed
    const roomAtStart = !units.some(u => u.z < IN.z0 + 0.3);
    arrivalT -= dt;
    if (units.length < 3 && roomAtStart && arrivalT <= 0) { units.push(makeUnit()); arrivalT = 1; }
    const sorted = units.slice().sort((a, b) => b.z - a.z);
    let moving = false;
    sorted.forEach((u, i) => {
      const limit = i === 0 ? IN.pick : sorted[i - 1].z - 0.2;
      const nz = Math.min(limit, u.z + IN.speed * dt);
      if (nz > u.z + 1e-6) moving = true;
      u.z = Math.max(u.z, nz);
      u.obj.position.set(IN.x, IN.top + MOD.t / 2, u.z);
    });
    inTex.offset.x = (inTex.offset.x - (moving ? IN.speed : 0) * dt / 0.25) % 1;
    // outfeed to packing (the packing operator takes the modules at the end)
    outTex.offset.x = (outTex.offset.x - OUT.speed * dt / 0.25) % 1;
    for (const u of outs.slice()) {
      u.z -= OUT.speed * dt;
      u.obj.position.x = u.z;
      if (u.z <= OUT.x1 + 0.12) { scene.remove(u.obj); outs.splice(outs.indexOf(u), 1); }
    }
    for (const d of dropping.slice()) {
      d.u = Math.min(1, d.u + dt / 0.6);
      d.obj.position.y = NOK_Y - 0.4 * d.u * d.u;
      if (d.u >= 1) { scene.remove(d.obj); dropping.splice(dropping.indexOf(d), 1); nokIn++; drawNok(); }
    }

    // machines
    for (const s of slots) {
      if (rotaryOf(s.kind)) { s.show(s); continue; }
      if (s.state === 'testing') {
        s.t += dt;
        if (s.kind === 'aft') stats.aftT += dt; else stats.cslT += dt;
        if (s.t >= timeOf(s.kind)) {
          const u = s.unit!;
          if (s.kind === 'aft') {
            const pass = testPasses(rng, params, u);
            if (u.attempts.length === 0 && !pass) stats.firstFails++;
            u.attempts.push({ box: s.id, pass });
          } else u.csl = true;
          s.state = 'done'; s.t = 0;
        }
      } else if (s.state === 'done') s.t += dt;
      s.show(s);
    }

    // rotary tables: process the back module; turn when the front has a new module (or is free with a finished one behind)
    for (const rotary of rotaries) {
      const slot = rotary.kind === 'laser' ? laserSlot : cslSlot;
      if (rotary.turn >= 0) {
        rotary.turn = Math.min(ROTARY_TURN, rotary.turn + dt);
        const a = Math.PI * (rotary.turn / ROTARY_TURN), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
        const front = slot.unit, back = rotary.back;
        [front, back].forEach((u, i) => {
          if (!u) return;
          const off = rotary.n.clone().multiplyScalar(i === 0 ? -ROTARY_D : ROTARY_D).applyQuaternion(q);
          u.obj.position.copy(rotary.pivot).add(off);
          u.obj.quaternion.copy(rotary.q[i]).premultiply(q);
        });
        rotary.plate!.rotation.y = Math.atan2(rotary.n.x, rotary.n.z) + a;
        if (rotary.turn >= ROTARY_TURN) {
          const toBack = slot.unit, toFront = rotary.back;
          rotary.back = toBack; rotary.done = false; rotary.t = 0; rotary.turn = -1;
          slot.unit = toFront; slot.state = toFront ? 'done' : 'free'; slot.t = 0;
        }
      } else {
        if (rotary.back && !rotary.done) {
          rotary.t += dt; if (rotary.kind === 'laser') stats.laserT += dt; else stats.cslT += dt;
          if (rotary.t >= timeOf(rotary.kind)) { rotary.done = true; if (rotary.kind === 'laser') { rotary.back.obj.getObjectByName('mark')!.visible = true; rotary.back.laser = true; } else rotary.back.csl = true; }
        }
        const loaded = slot.state === 'testing', empty = slot.state === 'free';
        if ((loaded && (!rotary.back || rotary.done)) || (empty && rotary.back && rotary.done)) {
          rotary.turn = 0;
          slot.state = 'seated'; // turning: the robot waits
          rotary.q = [slot.unit?.obj.quaternion.clone() ?? new THREE.Quaternion(), rotary.back?.obj.quaternion.clone() ?? new THREE.Quaternion()];
        }
      }
      if (slot.state === 'done') slot.t += dt;
    }

    // robot
    if (actor.seq.every(s => s.ready)) {
      const job = nextJob();
      if (job) { actor.seq.length = 0; actor.seq.push(...job); }
    }
    const busy = actor.seq.some(s => !s.ready);
    if (busy) stats.robotT += dt;
    runSeq(actor, dt);
    solve(arm, actor.pose);
    const err = urTrack(arm, actor.pose, IK_ITERS ?? ROBOT.iters);
    if (stats.t > 3 && busy) stats.maxIkErr = Math.max(stats.maxIkErr, err);
    fingers.forEach((f, i) => { const to = (i ? 1 : -1) * fingerTarget; f.position.x += (to - f.position.x) * Math.min(1, dt * 14); });
    if ((checkT += dt) >= 1 / 15) { checkT = 0; checkClearance(); }
    arm.ledMat.emissive.setHex(busy ? LED.run : LED.wait);
    const working = busy || slots.some(s => s.state === 'testing');
    lights[1].emissiveIntensity = working ? 0.05 : 1.6; lights[2].emissiveIntensity = working ? 1.6 : 0.05;
    if ((hmiT += dt) >= 1) { hmiT = 0; drawHmi(); }
  }

  /** Empty the cell (after a change of parameters) and start again from the steady state. */
  function reset() {
    for (const u of [...units, ...outs, ...slots.map(s => s.unit).filter(Boolean) as Unit[]]) scene.remove(u.obj);
    for (const d of dropping) scene.remove(d.obj);
    for (const rotary of rotaries) {
      if (rotary.back) scene.remove(rotary.back.obj);
      rotary.back = null; rotary.t = 0; rotary.done = false; rotary.turn = -1; rotary.plate!.rotation.y = Math.atan2(rotary.n.x, rotary.n.z);
    }
    if (held) { held.obj.parent?.remove(held.obj); held = null; }
    units = []; outs = []; dropping.length = 0; outReserved = false; nokIn = 0; drawNok();
    slots.forEach(s => { s.state = 'free'; s.unit = null; s.t = 0; s.show(s); });
    actor.seq.length = 0; actor.pose = idle.slice(); fingerTarget = FINGER.open;
    arm.ur!.q = q0.slice();
    rng = createRng(23); seq = 0; arrivalT = 0; trace = [];
    stats = newStats();
    prefill();
    drawHmi();
  }

  prefill();
  drawHmi();
  return {
    params, arm, step, reset, actor, slots, aftSlots,
    get stats() { return stats; },
    get trace() { return trace; },
    resetStats() { stats = newStats(); },
    setCage(on: boolean) { cageOn = on; cage.visible = on; },
    get cageOn() { return cageOn; },
    clearance,
  };
}

export type WcmCell = ReturnType<typeof createWcmCell>;
