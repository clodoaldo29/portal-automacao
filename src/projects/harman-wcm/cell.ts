// HARMAN WCM · robotic cell for OP4–OP7 of the FA-03 WCM line. REAL SCALE (metres).
//
// Layout: the FA-03 line of HARMAN's drawing (Layout WCM.dwg) stays as it is up to Screw WCM 2 (FA02); the AFT rack,
// the Laser Mark and the CSL leave the line and go into a SEPARATE robotic cell to the right of FA02 (user's decision,
// 15/12/2026: the line is too tight for a robot among the operators). The cell keeps the sequence with two belts:
// - infeed: from FA02, along the front of the line's top row, into the cell from the west;
// - outfeed: from the cell back west to the manual packing (the operator takes the modules at its end).
// In the cell one fixed robot (no track) serves the AFT rack (4 boxes, 2 × 2, east), the Laser Mark + label and the CSL
// (side by side, south) and a red NOK quarantine box in the north-east corner. Kanban 4 is no longer needed (it buffered
// between the AFT and the Laser; the robot does that now) and the outfeed runs where it stood. The other posts of the
// drawing are shown for context, as plain blocks.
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
import { cageStudy, partsRadius, type CageRect } from '../../sim/safety';
import { runSeq, type Pose, type Step } from '../../sim/sequencer';
import { Track, line } from '../../sim/track';
import { DEFAULT_WCM, newUnit, testPasses, type WcmParams } from './logic';

// ---------- layout ----------
/**
 * Robot axis in the drawing (metres), in the new cell right after FA02: the cage's west wall is 1.2 m from FA02, an aisle
 * where the operator puts the module on the infeed belt. World x = drawing x − RX, world z = −(drawing y − RY).
 */
const RX = 8.25, RY = 2.9;
export const dwg = (x: number, y: number): [number, number] => [x - RX, -(y - RY)];
/**
 * Robots to choose from (HARMAN uses only UR or KUKA). `ped`: pedestal height (UR shoulders near 1.08 m; the KUKA A2
 * lower, 0.875 m, so its arm slopes down to the machine windows and the wrist stays bent: straight is a wrist
 * singularity). `tuck`: tool radius while turning. `dip`: tool tilt while turning (KUKA, same reason). `move`: time scale
 * of the moves, from the joint speeds in the data sheets: UR10e 120/120/180 °/s on the main axes, UR20 120/120/150,
 * KUKA KR 10 R1440-2 220/210/270 (≈ 1.8 × the UR10e). PROVISIONAL: real cycle times depend on the programmed speeds
 * and accelerations.
 * Joint limits (`limits`, degrees, from the data sheets): `baseYaw` turns the base on its pedestal so the base turn of the
 * cycle sits in the middle of A1's range; `flip` mounts the gripper turned 180° on the flange (KUKA A6: ±350°).
 */
export const ROBOTS = {
  ur10e: { label: 'UR10e', model: UR10E, ped: 0.9, pedW: 0.36, move: 0.75, tuck: 0.38, safe: 1.3, dip: 0, iters: 10, baseYaw: 0, flip: false, limits: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]] },
  ur20: { label: 'UR20', model: UR20, ped: 0.85, pedW: 0.36, move: 0.8, tuck: 0.5, safe: 1.3, dip: 0, iters: 10, baseYaw: 0, flip: false, limits: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]] },
  kuka: { label: 'KUKA KR 10 R1440-2', model: KR10_R1440, ped: 0.45, pedW: 0.42, move: 0.42, tuck: 0.4, safe: 1.3, dip: 0.35, iters: 45, baseYaw: 171, flip: true,
    limits: [[-170, 170], [-185, 65], [-137, 163], [-185, 185], [-120, 120], [-350, 350]] },
} satisfies Record<string, RobotSpec>;
interface RobotSpec { label: string; model: URModel; ped: number; pedW: number; move: number; tuck: number; safe: number; dip: number; iters: number; baseYaw: number; flip: boolean; limits: [number, number][] }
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
/** AFT rack (1.15 × 1.15 m, as in the drawing) on the east side, front 1.05 m from the robot: 2 columns (z) × 2 rows. */
const AFT = { x: 1.05, z0: -0.575, z1: 0.575, depth: 1.15, cols: [-0.285, 0.285], rows: [1.42, 1.0], y0: 0.75, y1: 1.65, h: 1.95 };
/** Laser Mark (front 0.8 m wide, 1.15 deep) and CSL (0.95 × 1.0) side by side on the south side, fronts 1.05 m from the robot. */
const LASER = { x0: 0.05, x1: 0.85, z: 1.05, depth: 1.15, y: 1.06, h: 1.95 };
const CSL = { x0: -0.95, x1: 0.0, z: 1.05, depth: 1.0, y: 1.06, h: LASER.h };
/**
 * Infeed belt along x, 0.8 m north of the robot: it starts right after the end of FA02 (drawing x 5.55), where the
 * operator puts the module on it; the FA-03 row is set back by LINE_DY so the machine fronts line up with the back edge
 * of the belt. Outfeed (return) belt along x back to packing, in front of the CSL, parallel to the infeed and just as long (same ends).
 */
const LINE_DY = 0.2;
const IN = { z: -0.8, x0: dwg(5.57, 0)[0], x1: -0.13, top: 0.8, pick: -0.25, speed: 0.15, w: 0.3 };
const OUT = { z: 0.72, x0: IN.x1, x1: IN.x0, top: 0.85, place: -0.25, speed: 0.2, w: IN.w };
/**
 * NOK: red quarantine box (lid with a slot and a padlock) on a stand next to the end of the infeed belt. The robot drops
 * the module through the slot; quality empties it with the robot stopped (access through the door).
 */
const NOKB = { x: 0.5, z: -0.82, w: 0.36, d: 0.28, stand: 0.55, h: 0.35, top: 0.9 };
/** NR-12 cage: west, north and east walls (the machines close the south and part of the east); door on the west wall,
 *  between the two belts (z range), 0.55 m past the CSL. Inside, a walkway along the west and north walls up to the NOK
 *  box (maintenance and quality, with the robot locked out). */
const CAGE = { xw: -1.5, zn: -1.75, xe: 1.05, zs: 1.05, h: 2.0, mesh: 0.03, door: [-0.45, 0.45] as const };
/**
 * Cage: as in the layout (`atual`, the robot's space limited by a certified safety function), or sized for the robot
 * with no software limit (`nr12`: the west and north mesh walls at the robot's reach + the tool + 0.5 m; the AFT boxes,
 * the Laser Mark and the CSL close the east and south sides and stay). Tool with the part, flange to the far tip
 * (measured on the drawn gripper and module); operating space of each robot (largest radius of the arm, gripper and
 * module in the cycle, measured in the simulation; tests/e2e/harman-wcm.spec.ts checks it).
 */
export type CageMode = 'atual' | 'nr12';
export const isCageMode = (s: string | null): s is CageMode => s === 'atual' || s === 'nr12';
export const TOOL_L = 0.24;
export const USED_R = { kuka: 1.23, ur10e: 1.23, ur20: 1.23 } as const;
/** HMI outside the cage, north of it, facing the people who come along the line. */
const HMI = { x: -0.3, z: -2.2, ry: Math.PI };
/** Robot travel: tool radius when turning, flange height while turning. */
/** Base turn limit (rad, base angle measured from +x toward −z): about 150°, to the north-west (the door side). */
const BASE_CUT = 2.6;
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
  /** AFT shielding box: front lid hinged at the bottom (opens 90° toward the robot), start button. */
  box?: AftBox;
}
interface AftBox {
  pivot: THREE.Object3D; g: THREE.Object3D;
  /** Hinge (lid bottom edge) and lid height, in the rack's local frame (+z toward the robot). */
  c: number; hingeY: number; hh: number;
  /** Lid angle (0 closed, π/2 open); while `follow`, the lid follows the robot's hook. */
  angle: number; follow: boolean;
  button: THREE.Vector3; buttonMat: THREE.MeshStandardMaterial;
  closedObs: Obstacle; openObs: Obstacle;
  /** The robot holds this lid by its handle (from the hook-in to the let-go): it is not an obstacle then. */
  engaged: boolean;
}
export interface TraceRow { sn: string; a1: string; a2: string; laser: string; csl: string; dest: 'OK' | 'NOK' }

const serial = (n: number) => `HW26-${String(73000 + n).padStart(6, '0')}`;
const wrapNear = (a: number, ref: number) => a + 2 * Math.PI * Math.round((ref - a) / (2 * Math.PI));

export function createWcmCell(scene: THREE.Scene, M: Materials, font: string, robotId: RobotId = 'ur10e', tune: Partial<RobotSpec> = {}, cageMode: CageMode = 'atual') {
  const ROBOT: RobotSpec = { ...ROBOTS[robotId], ...tune };
  // cage of the layout, or sized for this robot with no software limit (west and north walls only); the HMI keeps clear
  const study = cageStudy({ base: { x: 0, z: 0 }, reach: ROBOT.model.reach!, tool: TOOL_L, used: USED_R[robotId], now: { xw: CAGE.xw, xe: CAGE.xe, zn: CAGE.zn, zs: CAGE.zs }, fixed: ['xe', 'zs'] });
  const cageRect: CageRect = cageMode === 'nr12' ? study.noLimits : study.now;
  const CG = { ...CAGE, ...cageRect };
  const hmiZ = Math.min(HMI.z, CG.zn - 0.8);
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
      // shielding box lid (as at the post): hinged at the bottom, handle on top; start button under the lamps
      const W = WIN.w + 0.05, hh = WIN.h + 0.05, hingeY = r - hh / 2;
      const pivot = new THREE.Group();
      pivot.position.set(c, hingeY, 0.012);
      st.g.add(pivot);
      pivot.add(at(box(W, hh, 0.016, std(0xc4c9cf, 0.55, 0.35)), 0, hh / 2, 0.008));
      pivot.add(at(box(0.24, 0.016, 0.024, M.aluDark), 0, hh - 0.025, 0.028));
      for (const sx of [-1, 1]) st.g.add(at(box(0.04, 0.025, 0.02, M.dark), c + sx * (W / 2 - 0.05), hingeY - 0.005, 0.014)); // hinges
      const bx = c + Math.sign(c || 1) * (WIN.w / 2 + 0.05), by = r - 0.08;
      // on a boss, so the other fingertip stays clear of the lid while one presses
      st.g.add(at(box(0.036, 0.036, 0.036, panelBlue), bx, by, 0.018));
      const buttonMat = std(0x16a34a, 0.1, 0.4);
      st.g.add(at(cyl(0.012, 0.012, 0.012, buttonMat, 16), bx, by, 0.042).rotateX(Math.PI / 2));
      const wbox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Obstacle => ({ name: `tampa da caixa ${k}`, box: new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)).applyMatrix4(st.g.matrixWorld) });
      const lidBox: AftBox = {
        pivot, g: st.g, c, hingeY, hh, angle: 0, follow: false, engaged: false,
        button: st.g.localToWorld(new THREE.Vector3(bx, by, 0.048)), buttonMat,
        closedObs: wbox(c - W / 2, hingeY, 0.004, c + W / 2, hingeY + hh, 0.045),
        openObs: wbox(c - W / 2, hingeY - 0.045, 0.004, c + W / 2, hingeY, 0.02 + hh),
      };
      slots.push({ id, kind: 'aft', g: st.seat(c, r), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false, show: s => lampShow(L, s), box: lidBox });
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

  // Laser Mark + label and CSL, both facing the robot (−z), modelled on the posts in the HARMAN video
  /** Group for a machine whose front face is at world (x, z), turned by ry (local +z points to the robot); `part` adds an obstacle. */
  function machineFrame(x: number, z: number, ry: number) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
    g.updateMatrixWorld(true);
    const part = (pname: string, lx: number, y: number, lz: number, w: number, h: number, d: number, mat: THREE.Material, geo?: THREE.Object3D) => {
      g.add(geo ? at(geo, lx, y, lz) : at(box(w, h, d, mat), lx, y, lz));
      const bb = new THREE.Box3(new THREE.Vector3(lx - w / 2, y - h / 2, lz - d / 2), new THREE.Vector3(lx + w / 2, y + h / 2, lz + d / 2)).applyMatrix4(g.matrixWorld);
      obstacles.push({ name: pname, box: bb });
    };
    const seat = (c: number, r: number) => g.localToWorld(new THREE.Vector3(c, r, -SEAT_IN));
    const inward = new THREE.Vector3(0, 0, -1).transformDirection(g.matrixWorld);
    return { g, part, seat, inward };
  }
  const edgeGrey = std(0x5b616a, 0.3, 0.5), lining = std(0xd9dde2, 0.05, 0.7), instrument = std(0xb4b9bf, 0.5, 0.4);
  /** Mushroom emergency stop on a yellow box (local frame of g), facing +z. */
  function machineEstop(g: THREE.Group, x: number, y: number, zf: number) {
    g.add(at(box(0.07, 0.07, 0.05, M.yellow), x, y, zf + 0.025));
    g.add(at(cyl(0.022, 0.022, 0.03, std(0xd62828, 0.1, 0.4), 16), x, y, zf + 0.065).rotateX(Math.PI / 2));
  }
  /**
   * Laser Mark (as in the video): white cabinet with dark edges and a stack light; in the middle a large open recess with
   * light curtains at its sides and the rotary table at its floor (two fixtures back to back); the panel with the display
   * above it; start button, emergency stop and the control panel below; casters.
   */
  function laserMachine(label: string, x: number, z: number, ry: number, w: number, depth: number, y: number, h: number) {
    const st = machineFrame(x, z, ry), { g, part } = st;
    const ow = 0.56, oy0 = y - 0.2, oy1 = y + 0.26, rd = 0.45, side = (w - ow) / 2;
    part(label, 0, oy0 / 2 + 0.04, -depth / 2, w, oy0 - 0.08, depth, white); // lower cabinet (on casters)
    part(label, 0, (oy1 + h) / 2, -depth / 2, w, h - oy1, depth, white); // upper cabinet
    for (const s of [-1, 1]) part(label, s * (ow / 2 + side / 2), (oy0 + oy1) / 2, -depth / 2, side, oy1 - oy0, depth, white); // beside the recess
    part(label, 0, (oy0 + oy1) / 2, -rd - (depth - rd) / 2, ow, oy1 - oy0, depth - rd, lining); // back of the recess
    part(`mesa giratória ${label}`, 0, oy0 + 0.015, -rd / 2, ow, 0.03, rd, M.black); // recess floor
    // dark edges of the cabinet and the band over the recess
    for (const s of [-1, 1]) g.add(at(box(0.035, h - 0.08, 0.012, edgeGrey), s * (w / 2 - 0.0175), h / 2 + 0.04, 0.006));
    g.add(at(box(w, 0.035, 0.012, edgeGrey), 0, oy1 + 0.02, 0.006));
    g.add(at(box(w, 0.035, 0.012, edgeGrey), 0, h - 0.0175, 0.006));
    g.add(at(box(w - 0.07, 0.025, 0.012, edgeGrey), 0, oy0 - 0.012, 0.006));
    // rotary table: round top at the recess floor (the vertical plate between the fixtures turns with it)
    g.add(at(cyl(0.19, 0.19, 0.02, std(0x8d939b, 0.6, 0.35), 40), 0, oy0 + 0.04, -(SEAT_IN + ROTARY_D)));
    for (const s of [-1, 1]) g.add(at(box(0.2, 0.012, 0.05, M.yellow), 0, oy0 + 0.056, -(SEAT_IN + ROTARY_D) + s * 0.12));
    g.add(at(box(0.11, 0.3, 0.1, M.black), 0.2, oy0 + 0.18, -rd + 0.07)); // label printer and scanner at the back
    // light curtains at the sides of the recess
    for (const s of [-1, 1]) part(`cortina de luz ${label}`, s * (ow / 2 + 0.03), (oy0 + oy1) / 2, 0.02, 0.035, oy1 - oy0 - 0.02, 0.035, M.yellow); // as tall as the recess
    const L = lamps(g, -(ow / 2 + side / 2 + 0.005), y);
    // upper panel: name, status display
    const scr = screen('laser', 0.3, 0.18);
    scr.position.set(0, oy1 + 0.2, 0.004);
    g.add(at(box(0.33, 0.21, 0.01, M.black), 0, oy1 + 0.2, -0.002));
    g.add(scr);
    const p = plate(label, Math.min(0.5, w * 0.6), 0.07);
    p.position.set(0, oy1 + 0.42, 0.004);
    g.add(p);
    // lower cabinet: start button, emergency stop, control panel
    g.add(at(cyl(0.018, 0.018, 0.02, std(0x16a34a, 0.1, 0.4), 16), -w / 2 + 0.15, oy0 - 0.12, 0.01).rotateX(Math.PI / 2));
    machineEstop(g, -w / 2 + 0.15, oy0 - 0.24, 0);
    g.add(at(box(0.22, 0.3, 0.012, std(0x4a4f57, 0.3, 0.5)), 0.05, oy0 - 0.33, 0.006));
    g.add(at(box(0.12, 0.05, 0.006, std(0x0f1a14, 0.2, 0.5)), 0.05, oy0 - 0.24, 0.014));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(at(cyl(0.03, 0.03, 0.04, M.dark, 12), sx * (w / 2 - 0.08), 0.02, -depth / 2 + sz * (depth / 2 - 0.08)).rotateZ(Math.PI / 2));
    // stack light
    g.add(at(cyl(0.015, 0.015, 0.1, M.alu, 8), w / 2 - 0.12, h + 0.05, -0.15));
    [0x22c55e, 0xf59e0b, 0xef4444].forEach((c, i) => g.add(at(cyl(0.035, 0.035, 0.06, std(c, 0.1, 0.4), 16), w / 2 - 0.12, h + 0.13 + i * 0.065, -0.15)));
    slots.push({ id: 'LASER', kind: 'laser', g: st.seat(0, y), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false, show: s => lampShow(L, s) });
    // rotary fixture: a dark plate between the two fixtures, turning with the table
    const rotary = newRotary('laser');
    rotaries.push(rotary);
    rotary.n.copy(st.inward);
    rotary.pivot.copy(st.seat(0, y)).addScaledVector(st.inward, ROTARY_D);
    const pl = at(box(WIN.w - 0.05, WIN.h - 0.03, 0.012, std(0x23272e, 0.3, 0.5)), 0, 0, 0);
    pl.position.copy(rotary.pivot);
    pl.rotation.y = Math.atan2(st.inward.x, st.inward.z);
    scene.add(pl);
    rotary.plate = pl;
    shadowify(g);
  }
  /**
   * CSL: open aluminium-profile station (as in the video) under an upper cabinet like the Laser Mark's (white, dark
   * edges, status display, name plate, stack light). Bench top with the test fixture (window for the module), light
   * curtains at the front posts, white panels at the sides and back and the test instruments stacked under the bench.
   */
  function cslMachine(label: string, x: number, z: number, ry: number, w: number, depth: number, y: number, h: number) {
    const st = machineFrame(x, z, ry), { g, part } = st;
    const t = 0.04, top = y - 0.13, fw = 0.42, fd = 0.35, fTop = y + 0.2, fixture = std(0x3a3f47, 0.3, 0.5), uy = y + 0.26;
    for (const sx of [-1, 1]) for (const sz of [0, 1]) part(`perfil ${label}`, sx * (w / 2 - t / 2), uy / 2, -t / 2 - sz * (depth - t), t, uy, t, M.alu);
    for (const yy of [top]) {
      for (const sz of [0, 1]) g.add(at(box(w, t, t, M.alu), 0, yy, -t / 2 - sz * (depth - t)));
      for (const sx of [-1, 1]) g.add(at(box(t, t, depth, M.alu), sx * (w / 2 - t / 2), yy, -depth / 2));
    }
    part(`bancada ${label}`, 0, top, -depth / 2, w - 2 * t, 0.03, depth - 0.02, std(0xdfe3e7, 0.05, 0.6));
    // white panels at the sides and back, above the bench
    for (const sx of [-1, 1]) part(`painel ${label}`, sx * (w / 2 - t / 2), (top + uy) / 2, -depth / 2 - 0.05, 0.01, uy - top, depth - 0.2, white);
    part(`painel ${label}`, 0, (top + uy) / 2, -depth + 0.01, w - 2 * t, uy - top, 0.01, white);
    // upper cabinet, as on the Laser Mark
    part(label, 0, (uy + h) / 2, -depth / 2, w, h - uy, depth, white);
    for (const s of [-1, 1]) g.add(at(box(0.035, h - uy, 0.012, edgeGrey), s * (w / 2 - 0.0175), (uy + h) / 2, 0.006));
    g.add(at(box(w, 0.035, 0.012, edgeGrey), 0, uy + 0.02, 0.006));
    g.add(at(box(w, 0.035, 0.012, edgeGrey), 0, h - 0.0175, 0.006));
    // test fixture on the bench: window for the module, facing the robot
    const fy0 = top + 0.015, wx = WIN.w / 2, wy0 = y - WIN.h / 2, wy1 = y + WIN.h / 2;
    for (const s of [-1, 1]) part(`dispositivo ${label}`, s * (wx + (fw / 2 - wx) / 2), (fy0 + fTop) / 2, -fd / 2, fw / 2 - wx, fTop - fy0, fd, fixture);
    part(`dispositivo ${label}`, 0, (fy0 + wy0) / 2, -fd / 2, WIN.w, wy0 - fy0, fd, fixture);
    part(`dispositivo ${label}`, 0, (wy1 + fTop) / 2, -fd / 2, WIN.w, fTop - wy1, fd, fixture);
    part(`dispositivo ${label}`, 0, y, -0.1 - (fd - 0.1) / 2, WIN.w, WIN.h, fd - 0.1, fixture);
    for (const cx of [-0.06, 0.06]) g.add(at(box(0.045, 0.03, 0.02, std(0x2b2f36, 0.3, 0.5)), cx, y - 0.02, -0.09)); // contacts
    g.add(at(box(fw, 0.012, 0.006, panelBlue), 0, fTop - 0.006, 0.003));
    const L = lamps(g, wx + (fw / 2 - wx) / 2, y);
    // light curtains at the front posts, emergency stop on the right post
    for (const s of [-1, 1]) part(`cortina de luz ${label}`, s * (w / 2 - t - 0.02), (top + uy) / 2 + 0.01, 0.02, 0.035, uy - top - 0.04, 0.035, M.yellow); // bench to upper cabinet
    machineEstop(g, w / 2 - t / 2, top - 0.1, 0);
    // instruments under the bench
    for (let i = 0; i < 3; i++) {
      const yy = 0.12 + i * 0.25;
      part(`instrumentos ${label}`, 0, yy, -depth / 2, w - 2 * t - 0.04, 0.2, depth - 0.25, instrument);
      for (let k = 0; k < 6; k++) g.add(at(box(0.012, 0.12, 0.004, M.dark), -0.3 + k * 0.025, yy, -0.124));
      g.add(at(box(0.05, 0.02, 0.004, std(0xc81e1e, 0.1, 0.5)), 0.28, yy + 0.06, -0.124));
    }
    // upper panel: status display, name plate; stack light on top
    const scr = screen('csl', 0.3, 0.18);
    scr.position.set(0, uy + 0.2, 0.004);
    g.add(at(box(0.33, 0.21, 0.01, M.black), 0, uy + 0.2, -0.002));
    g.add(scr);
    const p = plate(label, 0.3, 0.07);
    p.position.set(0, uy + 0.42, 0.004);
    g.add(p);
    g.add(at(cyl(0.015, 0.015, 0.1, M.alu, 8), w / 2 - 0.12, h + 0.05, -0.15));
    [0x22c55e, 0xf59e0b, 0xef4444].forEach((c, i) => g.add(at(cyl(0.035, 0.035, 0.06, std(c, 0.1, 0.4), 16), w / 2 - 0.12, h + 0.13 + i * 0.065, -0.15)));
    slots.push({ id: 'CSL', kind: 'csl', g: st.seat(0, y), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false, show: s => lampShow(L, s) });
    shadowify(g);
  }
  laserMachine('LASER MARK + ETIQUETA', (LASER.x0 + LASER.x1) / 2, LASER.z, Math.PI, LASER.x1 - LASER.x0, LASER.depth, LASER.y, LASER.h);
  cslMachine('CSL', (CSL.x0 + CSL.x1) / 2, CSL.z, Math.PI, CSL.x1 - CSL.x0, CSL.depth, CSL.y, CSL.h);
  const aftSlots = slots.filter(s => s.kind === 'aft'), laserSlot = slots.find(s => s.kind === 'laser')!, cslSlot = slots.find(s => s.kind === 'csl')!;

  // ---------- the other posts of the drawing (context: blocks with their names), hidden unless "Layout" is on ----------
  const layout = new THREE.Group();
  layout.visible = false;
  scene.add(layout);
  /**
   * A post of the drawing, for context: a bench (top at `bench`) and, for the machine cells, an aluminium-profile frame up
   * to `h` (posts and top rails only, so it does not hide the cell). Plate with the name on the aisle side.
   */
  function block(name: string, x0: number, x1: number, y0: number, y1: number, bench: number, h: number, faceSouth = true, mat: THREE.Material = table) {
    const [ax, az] = dwg(x0, y1), [bx, bz] = dwg(x1, y0), cx = (ax + bx) / 2, cz = (az + bz) / 2, w = bx - ax, d = bz - az;
    solid(name, cx, bench / 2, cz, w, bench, d, mat, layout);
    if (h > bench) {
      const t = 0.035;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) layout.add(at(box(t, h - bench, t, M.alu), cx + sx * (w / 2 - t / 2), (h + bench) / 2, cz + sz * (d / 2 - t / 2)));
      for (const sz of [-1, 1]) layout.add(at(box(w, t, t, M.alu), cx, h - t / 2, cz + sz * (d / 2 - t / 2)));
      for (const sx of [-1, 1]) layout.add(at(box(t, t, d, M.alu), cx + sx * (w / 2 - t / 2), h - t / 2, cz));
      layout.add(at(box(w * 0.5, 0.25, d * 0.4, M.cabinet), cx, bench + 0.125, cz)); // fixture on the bench
    }
    if (bench < 0.5) return; // low items (pallet): no plate
    const p = plate(name, Math.min(0.6, w * 0.85), 0.07);
    p.position.set(cx, bench - 0.1, faceSouth ? bz + 0.001 : az - 0.001);
    if (!faceSouth) p.rotation.y = Math.PI;
    layout.add(p);
  }
  const table = std(0xd2d6db, 0.1, 0.6);
  block('TESTE FUNCIONAL 1', 0.4, 1.27, 3.78 + LINE_DY, 4.9 + LINE_DY, 0.9, 1.9);
  block('FLOW TESTE FUNC.', 1.3, 2.0, 3.83 + LINE_DY, 5.0 + LINE_DY, 0.85, 0);
  block('TESTE FUNCIONAL 2', 2.25, 3.1, 3.73 + LINE_DY, 4.85 + LINE_DY, 0.9, 1.9);
  block('FLOW HEAT SINK', 3.12, 3.5, 3.73 + LINE_DY, 5.2 + LINE_DY, 0.85, 0);
  block('SCREW WCM 1', 3.6, 4.25, 3.7 + LINE_DY, 4.9 + LINE_DY, 0.9, 1.9);
  block('FLOW COVER', 4.3, 4.7, 3.73 + LINE_DY, 5.15 + LINE_DY, 0.85, 0);
  block('SCREW WCM 2 · FA02', 4.8, 5.55, 3.65 + LINE_DY, 4.75 + LINE_DY, 0.9, 1.9);
  block('ETIQUETAS', 5.27, 5.72, 0.95, 1.55, 1.0, 0, false);
  block('EMBALAGEM', 3.1, 4.2, 0.88, 1.65, 0.9, 0, false);
  block('OQC', 2.37, 3.0, 0.78, 1.68, 0.9, 0, false);
  block('PALLET', 1.35, 2.37, 1.25, 2.37, 0.15, 0, false, std(0xa57a45, 0.05, 0.8));
  block('CAIXA VAZIA', 0.7, 1.18, 0.72, 1.9, 0.9, 1.6, false);
  // pallet load and the packing tape roll (visual)
  { const [px, pz] = dwg(1.86, 1.81); layout.add(at(box(0.9, 0.7, 0.9, std(0xc9a46a, 0.05, 0.85)), px, 0.5, pz)); }
  { const [px, pz] = dwg(3.43, 1.38); layout.add(at(cyl(0.12, 0.12, 0.08, M.dark, 20), px, 0.94, pz)); }

  // ---------- belts (along x) ----------
  const inTex = buildConveyor(scene, M, new Track([line(IN.x0, IN.z, IN.x1, IN.z)], false), IN.w, IN.top, { evenLegs: true });
  const outTex = buildConveyor(scene, M, new Track([line(OUT.x0, OUT.z, OUT.x1, OUT.z)], false), OUT.w, OUT.top, { evenLegs: true });
  for (const [nm, B] of [['esteira de entrada', IN], ['esteira de saída', OUT]] as const) {
    const xa = Math.min(B.x0, B.x1), xb = Math.max(B.x0, B.x1);
    obstacles.push(obstacleBox(nm, (xa + xb) / 2, (B.top - 0.005) / 2, B.z, xb - xa, B.top - 0.005, B.w + 0.1));
    for (const s of [-1, 1]) obstacles.push(obstacleBox(`guia da ${nm}`, (xa + xb) / 2, B.top + 0.02, B.z + s * (B.w / 2 + 0.03), xb - xa, 0.05, 0.05));
  }
  // modules ride across the infeed (long side along z); the stopper holds the first one at the pick point
  solid('batente da entrada', IN.pick + MOD.h / 2 + 0.022, IN.top + 0.02, IN.z, 0.02, 0.03, IN.w - 0.04, M.yellow);
  // same stopper at the end of the outfeed: the modules wait there for the packing operator
  const OUT_STOP = OUT.x1 + 0.03;
  solid('batente da saída', OUT_STOP, OUT.top + 0.02, OUT.z, 0.02, 0.03, OUT.w - 0.04, M.yellow);
  const outSign = plate('PARA A EMBALAGEM', 0.3, 0.05);
  outSign.position.set(CG.xw - 0.7, OUT.top - 0.08, OUT.z + OUT.w / 2 + 0.062);
  scene.add(outSign);
  const inSign = plate('DO FA02', 0.2, 0.05);
  inSign.position.set(CG.xw - 0.7, IN.top - 0.08, IN.z + IN.w / 2 + 0.062);
  scene.add(inSign);

  // ---------- NOK: red quarantine box on a stand, lid with a slot, padlock; counter on its front ----------
  const red = std(0xc93636, 0.1, 0.5), NOK_Z = NOKB.z;
  solid('caixa NOK', NOKB.x, NOKB.top / 2, NOKB.z, NOKB.w, NOKB.top, NOKB.d, red);
  scene.children[scene.children.length - 1].visible = false; // drawn below in parts (the obstacle is the whole box)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) scene.add(at(box(0.03, NOKB.stand, 0.03, M.alu), NOKB.x + sx * (NOKB.w / 2 - 0.02), NOKB.stand / 2, NOKB.z + sz * (NOKB.d / 2 - 0.02)));
  scene.add(at(box(NOKB.w, 0.02, NOKB.d, M.aluDark), NOKB.x, NOKB.stand - 0.01, NOKB.z));
  scene.add(at(box(NOKB.w - 0.01, NOKB.h - 0.02, NOKB.d - 0.01, red), NOKB.x, NOKB.stand + (NOKB.h - 0.02) / 2, NOKB.z));
  scene.add(at(box(NOKB.w + 0.01, 0.02, NOKB.d + 0.01, M.dark), NOKB.x, NOKB.top - 0.01, NOKB.z)); // lid
  scene.add(at(box(MOD.l + 0.06, 0.004, MOD.h + 0.06, std(0x050608, 0.2, 0.9)), NOKB.x, NOKB.top + 0.002, NOKB.z)); // slot
  scene.add(at(box(0.012, 0.05, 0.04, M.alu), NOKB.x - NOKB.w / 2 - 0.006, NOKB.top - 0.04, NOKB.z + 0.06)); // hasp
  scene.add(at(box(0.02, 0.045, 0.035, std(0xd62828, 0.1, 0.4)), NOKB.x - NOKB.w / 2 - 0.02, NOKB.top - 0.075, NOKB.z + 0.06)); // padlock
  {
    const sign = plate('NOK · QUARENTENA', 0.26, 0.045);
    sign.position.set(NOKB.x - NOKB.w / 2 - 0.006, NOKB.stand + 0.24, NOKB.z); sign.rotation.y = -Math.PI / 2;
    scene.add(sign);
  }
  const [nc, ng] = mk(256, 96);
  const nokTex = canvasTex(nc);
  {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.045), new THREE.MeshBasicMaterial({ map: nokTex, toneMapped: false, ...ON_TOP }));
    m.position.set(NOKB.x - NOKB.w / 2 - 0.006, NOKB.stand + 0.11, NOKB.z - 0.04); m.rotation.y = -Math.PI / 2;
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

  // ---------- NR-12 cage: mesh panels to the floor, closed all round; the machines fill the rest of the south and east sides ----------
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
  const C = CG, H = C.h;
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
  // west wall (north corner → CSL corner): infeed window, door, outfeed window (light curtains at the windows)
  const inA = IN.z - 0.22, inB = IN.z + 0.2, outA = OUT.z - 0.2, outB = OUT.z + 0.2;
  for (const [a, b, y0, y1] of [
    [C.zn, inA, 0.02, H], [inA, inB, IN.top + 0.3, H], [inA, inB, 0.02, IN.top - 0.12], [inB, C.door[0], 0.02, H],
    [C.door[1], outA, 0.02, H], [outA, outB, OUT.top + 0.3, H], [outA, outB, 0.02, OUT.top - 0.12], [outB, C.zs, 0.02, H],
  ] as const) panel(C.xw, a + gap, C.xw, b - gap, y0, y1);
  // north wall; east wall north and south of the AFT rack; the gap Laser / CSL
  const nMid = (C.xw + C.xe) / 2;
  panel(C.xw + gap, C.zn, nMid - gap, C.zn, 0.02, H);
  panel(nMid + gap, C.zn, C.xe - gap, C.zn, 0.02, H);
  panel(C.xe, C.zn + gap, C.xe, AFT.z0 - 0.02, 0.02, H);
  panel(C.xe, AFT.z1 + 0.02, C.xe, C.zs - gap, 0.02, H);
  panel(CSL.x1 + 0.005, C.zs, LASER.x0 - 0.005, C.zs, 0.02, H);
  // south wall: west corner → CSL, and Laser → east corner (the cage is closed all round)
  panel(C.xw + gap, C.zs, CSL.x0 - 0.005, C.zs, 0.02, H);
  panel(LASER.x1 + 0.005, C.zs, C.xe - gap, C.zs, 0.02, H);
  for (const [x, z] of [[C.xw, C.zn], [C.xw, inA], [C.xw, inB], [C.xw, C.door[0]], [C.xw, C.door[1]], [C.xw, outA], [C.xw, outB], [C.xw, C.zs],
    [nMid, C.zn], [C.xe, C.zn], [CSL.x0, C.zs], [C.xe, C.zs]] as const) postAt(x, z);
  for (const z of [inA + 0.05, inB - 0.05]) cage.add(at(box(0.035, 0.4, 0.035, M.yellow), C.xw + 0.05, IN.top + 0.12, z));
  for (const z of [outA + 0.05, outB - 0.05]) cage.add(at(box(0.035, 0.4, 0.035, M.yellow), C.xw + 0.05, OUT.top + 0.12, z));
  // door (closed, outside face toward −x): leaf, handle, guard-locking switch with a steady lamp, lockout hasp and
  // padlock, escape release inside
  const yel = std(0xf2c230, 0.1, 0.4), redM = std(0xd62828, 0.1, 0.4), lit = (c: number) => std(c, 0, 0.4, { emissive: new THREE.Color(c), emissiveIntensity: 0.8 });
  const dz = C.door[1] - 0.12; // lock side
  panel(C.xw - 0.04, C.door[0] + 0.04, C.xw - 0.04, C.door[1] - 0.04, 0.06, H - 0.04);
  cage.add(at(box(0.04, 0.22, 0.03, M.dark), C.xw - 0.08, 1.05, dz));
  cage.add(at(box(0.06, 0.16, 0.08, yel), C.xw - 0.09, 1.3, dz + 0.02));
  cage.add(at(box(0.02, 0.03, 0.03, lit(0x22c55e)), C.xw - 0.125, 1.34, dz + 0.02));
  cage.add(at(box(0.02, 0.08, 0.06, M.alu), C.xw - 0.07, 1.15, dz + 0.02));
  cage.add(at(box(0.02, 0.05, 0.04, redM), C.xw - 0.085, 1.1, dz + 0.02));
  cage.add(at(box(0.05, 0.12, 0.04, redM), C.xw + 0.04, 1.3, dz + 0.02));
  const estop = (x: number, y: number, z: number, ry: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    g.add(at(box(0.08, 0.08, 0.06, yel), 0, 0, 0));
    g.add(at(cyl(0.028, 0.028, 0.025, redM, 18), 0, 0, 0.042).rotateX(Math.PI / 2));
    cage.add(g);
    return g;
  };
  // access control box next to the door, outside: emergency stop, access request, reset, mode key
  {
    const ctrl = new THREE.Group();
    ctrl.position.set(C.xw - 0.12, 0, C.door[0] - 0.12); ctrl.rotation.y = -Math.PI / 2;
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
  // emergency stops: at the outfeed end (packing), at the infeed start (FA02), inside by the door
  estop(OUT.x1 + 0.1, OUT.top + 0.05, OUT.z + OUT.w / 2 + 0.12, 0);
  estop(IN.x0 + 0.15, IN.top + 0.05, IN.z + IN.w / 2 + 0.12, 0);
  estop(C.xw + 0.06, 1.3, C.door[0] + 0.12, Math.PI / 2);
  for (const [x, z, h] of [[OUT.x1 + 0.1, OUT.z + OUT.w / 2 + 0.12, OUT.top + 0.01], [IN.x0 + 0.15, IN.z + IN.w / 2 + 0.12, IN.top + 0.01]]) cage.add(at(box(0.04, h, 0.04, post), x, h / 2, z - 0.05));
  // signs and floor stripes
  const warn = (txt: string, x: number, y: number, z: number, ry: number, w = 0.5) => { const p = plate(txt, w, 0.09, '#f2c230', '#111111'); p.position.set(x, y, z); p.rotation.y = ry; cage.add(p); };
  const dmid = (C.door[0] + C.door[1]) / 2;
  warn('PERIGO · ROBÔ EM OPERAÇÃO', C.xw - 0.07, 1.78, dmid, -Math.PI / 2, 0.55);
  warn('SOMENTE PESSOAL AUTORIZADO', C.xw - 0.07, 1.66, dmid, -Math.PI / 2, 0.55);
  warn('PERIGO · ROBÔ EM OPERAÇÃO', (C.xw + nMid) / 2, 1.6, C.zn - 0.03, Math.PI, 0.55);
  warn('PERIGO · ROBÔ EM OPERAÇÃO', (nMid + C.xe) / 2, 1.6, C.zn - 0.03, Math.PI, 0.55);
  const floorMat = std(0xf2c230, 0, 0.7);
  const stripe = (x0: number, z0: number, x1: number, z1: number) => cage.add(at(box(Math.max(0.07, Math.abs(x1 - x0)), 0.004, Math.max(0.07, Math.abs(z1 - z0)), floorMat), (x0 + x1) / 2, 0.003, (z0 + z1) / 2));
  const o = 0.12;
  stripe(C.xw - o, C.zn - o, C.xw - o, inA - 0.05); stripe(C.xw - o, inB + 0.05, C.xw - o, C.door[0] - 0.05);
  stripe(C.xw - o, C.door[1] + 0.05, C.xw - o, outA - 0.05); stripe(C.xw - o, outB + 0.05, C.xw - o, C.zs + o);
  stripe(C.xw - o, C.zn - o, C.xe + o, C.zn - o);
  stripe(C.xe + o, C.zn - o, C.xe + o, AFT.z0);
  shadowify(cage);
  const cageObstacles = new Set(obstacles.filter(x => x.name === 'gaiola NR-12' || x.name === 'poste da gaiola'));

  // ---------- HMI and stack light (outside the cage; steady lamps, nothing blinks) ----------
  const [hc, hg] = mk(760, 440);
  const hTex = canvasTex(hc);
  const hmi = new THREE.Group();
  hmi.position.set(HMI.x, 0, hmiZ);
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
  obstacles.push(obstacleBox('IHM', HMI.x, 1.0, hmiZ, 0.9, 2.0, 0.9));
  { const e = estop(0, 0, 0, 0); cage.remove(e); e.position.set(0.2, 1.3, 0.245); hmi.add(e); }
  const stack = new THREE.Group();
  stack.position.set(C.xw + 0.1, H + 0.02, C.zn + 0.1); // on the north-west corner, in view of the line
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
  /** Tool down over (x, z), grip point at height y; fingers (module long side) along the world angle `along` (half turns). */
  function downPose(x: number, y: number, z: number, along = 0): Pose {
    const p = poseAt(arm, x, z, y + GRIP_D);
    return [p[0], p[1], p[2], 0, along + Math.PI * Math.round((p[0] - Math.PI / 2 - along) / Math.PI)];
  }
  /** Tool level, pointing along n (into a machine), grip point at g. */
  function facePose(g: THREE.Vector3, n: THREE.Vector3): Pose {
    const p = poseAt(arm, g.x - n.x * GRIP_D, g.z - n.z * GRIP_D, g.y);
    return [p[0], p[1], p[2], Math.PI / 2, wrapNear(Math.atan2(-n.x, -n.z), p[0] - Math.PI / 2)];
  }
  const _v = new THREE.Vector3();
  const seatPose = (s: Slot) => facePose(s.g, s.n);
  const approachPose = (s: Slot) => facePose(_v.copy(s.g).addScaledVector(s.n, -APPROACH), s.n);
  /** AFT: in front of the window beyond the open lids (shelves 0.24 m deep): the tool comes and goes level from here. */
  const OUTER = 0.36;
  const outerPose = (s: Slot) => facePose(_v.copy(s.g).addScaledVector(s.n, -OUTER), s.n);
  const PICK_Y = IN.top + MOD.t / 2 + 0.001, PLACE_Y = OUT.top + MOD.t / 2 + 0.003, NOK_Y = NOKB.top + MOD.t / 2 + 0.006;
  const pickPose = downPose(IN.pick, PICK_Y, IN.z, Math.PI / 2), pickAbove = downPose(IN.pick, PICK_Y + 0.12, IN.z, Math.PI / 2);
  const placePose = downPose(OUT.place, PLACE_Y, OUT.z, Math.PI / 2), placeAbove = downPose(OUT.place, PLACE_Y + 0.12, OUT.z, Math.PI / 2); // across the belt, as on the infeed
  const nokPose = downPose(NOKB.x, NOK_Y, NOK_Z), nokAbove = downPose(NOKB.x, NOK_Y + 0.12, NOK_Z);
  /** Gripper pose → pose the flange is driven to (with `flip`: R_y(yaw)·R_x(tilt)·R_y(π) = R_y(yaw + π)·R_x(−tilt)). */
  const flangePose = (p: Pose): Pose => ROBOT.flip ? [p[0], p[1], p[2], -(p[3] ?? 0), (p[4] ?? 0) + Math.PI] : p;
  const idle: Pose = [-Math.PI / 2, TUCK, SAFE - shoulder(), 0, -Math.PI];
  upgradeArm(scene, arm, idle, ROBOT.model);
  if (ROBOT.baseYaw || ROBOT.flip) {
    const ur = arm.ur!, yaw = ROBOT.baseYaw * Math.PI / 180;
    ur.root.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), yaw); // base turned on the pedestal; A1 turns back by as much
    ur.root.updateMatrixWorld(true);
    ur.rootM.copy(ur.root.matrixWorld);
    ur.q[0] -= yaw;
    if (ROBOT.flip) { // gripper turned 180° about its own axis on the flange: the flange target turns with it
      const adapter = arm.mount.parent!, flip = new THREE.Object3D();
      flip.rotation.y = Math.PI;
      adapter.add(flip);
      flip.add(arm.mount);
      ur.q[5] -= Math.PI; // the flange turns back by as much about A6
    }
    urTrack(arm, flangePose(idle), 250);
  }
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
  /** Time the first module has waited at the outfeed stopper; the packing operator takes it after OUT_TAKE s. */
  let outWait = 0;
  const OUT_TAKE = 4;
  let outReserved = false;
  let held: Unit | null = null;
  const actor = { seq: [] as Step[], pose: idle.slice() };
  let stats = newStats();
  let seq = 0, arrivalT = 0;
  let trace: TraceRow[] = [];
  const makeUnit = (): Unit => ({ obj: makeModule(), sn: serial(seq++), defect: newUnit(rng, params).defect, attempts: [], laser: false, csl: false, z: IN.x0 + 0.12 });

  // ---------- robot moves ----------
  /**
   * Pose with the base turn kept inside one fixed turn (BASE_CUT − 2π, BASE_CUT]: the cycle goes all around the robot
   * (infeed, AFT, Laser, CSL, packing), so a "shortest turn" would wind the base up turn after turn. The cut is to the
   * north-west (the door side), where there is nothing to serve; the robot turns back the other way.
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

  // ---------- AFT shielding boxes: the robot opens the lid by its handle, closes it and presses the start button ----------
  /** World point of the hook (fingertips over the handle) with the lid at angle a (0 closed, π/2 open). */
  const HOOK = { y: 0.008, z: 0.03 };
  const hookAt = (b: AftBox, a: number) => {
    const ry = b.hh + HOOK.y, rz = HOOK.z, R = Math.hypot(ry, rz), a0 = Math.atan2(rz, ry);
    return b.g.localToWorld(new THREE.Vector3(b.c, b.hingeY + R * Math.cos(a0 + a), 0.012 + R * Math.sin(a0 + a)));
  };
  const LID_STEPS = [0, Math.PI / 6, Math.PI / 3, Math.PI / 2];
  const away = (p: THREE.Vector3, s: Slot, d: number) => p.clone().addScaledVector(s.n, -d);
  /** Lid angle from where the hook is (while the robot moves the lid). */
  function lidFollow(s: Slot) {
    const b = s.box!;
    const p = b.g.worldToLocal(grip.getWorldPosition(new THREE.Vector3()));
    const ry = b.hh + HOOK.y, a0 = Math.atan2(HOOK.z, ry);
    b.angle = Math.min(Math.PI / 2, Math.max(0, Math.atan2(p.z - 0.012, p.y - b.hingeY) - a0));
    b.pivot.rotation.x = b.angle;
  }
  /** Lid from angle `from` to `to`; `direct`: the tool is already at this box (no pull-in and turn). */
  const lidMove = (s: Slot, from: number, to: number, direct = false): Step[] => {
    const path = from < to ? LID_STEPS : LID_STEPS.slice().reverse();
    const start = facePose(away(hookAt(s.box!, from), s, 0.06).add(new THREE.Vector3(0, from ? -0.04 : 0.04, 0)), s.n);
    return [
      ...close(),
      ...(direct
        ? [{ toFn: near(outerPose(s)), dur: MOVE * 0.4 }, { toFn: near(start), dur: MOVE * 0.4 }] // out past the open lid, then under it
        : travel(facePose(away(hookAt(s.box!, from), s, 0.3).add(new THREE.Vector3(0, from ? -0.04 : 0.04, 0)), s.n))),
      ...(direct ? [] : [{ toFn: near(start), dur: MOVE * 0.35 }]),
      { fn: () => { s.box!.engaged = true; } },
      { toFn: near(facePose(hookAt(s.box!, from), s.n)), dur: MOVE * 0.35 },
      { fn: () => { s.box!.follow = true; } },
      ...path.slice(1).map(a => ({ toFn: near(facePose(hookAt(s.box!, a), s.n)), dur: MOVE * 0.4 })),
      { fn: () => { const b = s.box!; b.follow = false; b.angle = to; b.pivot.rotation.x = to; } },
      { toFn: near(facePose(away(hookAt(s.box!, to), s, 0.08), s.n)), dur: MOVE * 0.3 },
      { fn: () => { s.box!.engaged = false; } },
    ];
  };
  const openLid = (s: Slot): Step[] => (s.box && s.box.angle < 0.1 ? lidMove(s, 0, Math.PI / 2) : []);
  const closeLid = (s: Slot): Step[] => (s.box ? lidMove(s, Math.PI / 2, 0, true) : []);
  /** Press the start button with one fingertip (the other one stays in front of the lid). */
  function pressStart(s: Slot): Step[] {
    const b = s.box!, yaw = facePose(b.button, s.n)[4], side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const at = (d: number) => facePose(b.button.clone().addScaledVector(side, -FINGER.closed).addScaledVector(s.n, -d), s.n);
    return [
      ...close(),
      { toFn: near(at(0.06)), dur: MOVE * 0.5 },
      { toFn: near(at(0.004)), dur: MOVE * 0.35 },
      { fn: () => { b.buttonMat.emissive.setHex(0x16a34a); b.buttonMat.emissiveIntensity = 0.9; s.state = 'testing'; s.t = 0; } },
      dwell(0.2),
      { toFn: near(at(0.06)), dur: MOVE * 0.3 },
    ];
  }
  const insert = (s: Slot): Step[] => [
    ...(s.box ? [...travel(outerPose(s)), { toFn: near(approachPose(s)), dur: MOVE * 0.4 }] : travel(approachPose(s))),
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
    // AFT: close the lid and press start (the test starts at the press); Laser / CSL start by themselves
    ...(s.box ? [...closeLid(s), ...pressStart(s)] : [{ fn: () => { s.state = 'testing'; s.t = 0; } }]),
  ];
  const extract = (s: Slot): Step[] => [
    ...(s.box ? lidMove(s, 0, Math.PI / 2) : []), // the lid stays open while the box is empty (the next load needs it open)
    { fn: () => { fingerTarget = FINGER.open; } },
    ...(s.box ? [{ toFn: near(outerPose(s)), dur: MOVE * 0.4 }, { toFn: near(approachPose(s)), dur: MOVE * 0.4 }] : travel(approachPose(s))),
    { toFn: near(seatPose(s)), dur: MOVE * 0.5 },
    ...close(),
    { fn: () => { take(s.unit!); s.unit = null; } },
    { toFn: near(approachPose(s)), dur: MOVE * 0.5 },
    ...(s.box ? [{ toFn: near(outerPose(s)), dur: MOVE * 0.4 }] : []),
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
      u.obj.position.set(NOKB.x, NOK_Y, NOK_Z);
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
      ...openLid(s), // only at the start: an emptied box is left open
      { fn: () => { fingerTarget = FINGER.open; } },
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
    return armClearance(arm, [...(cageOn ? obstacles : obstacles.filter(x => !cageObstacles.has(x))), ...lidObstacles()], [toolBox]);
  }
  /** The AFT lids as they are (closed in front of the box, or open as a shelf under the window); not the one the robot is moving. */
  const lidObstacles = () => aftSlots.filter(s => !s.box!.engaged).map(s => (s.box!.angle > 0.3 ? s.box!.openObs : s.box!.closedObs));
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
    const obs = [...(cageOn ? obstacles : obstacles.filter(x => !cageObstacles.has(x))), ...lidObstacles()];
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
      s.box!.buttonMat.emissive.setHex(0x16a34a); s.box!.buttonMat.emissiveIntensity = 0.9;
      s.show(s);
    });
  }

  // ---------- step ----------
  let checkT = 0, hmiT = 0;
  function step(dt: number) {
    stats.t += dt;
    // infeed (from FA02): keep the belt fed
    const roomAtStart = !units.some(u => u.z < IN.x0 + 0.3);
    arrivalT -= dt;
    if (units.length < 3 && roomAtStart && arrivalT <= 0) { units.push(makeUnit()); arrivalT = 1; }
    const sorted = units.slice().sort((a, b) => b.z - a.z);
    let moving = false;
    sorted.forEach((u, i) => {
      const limit = i === 0 ? IN.pick : sorted[i - 1].z - 0.2;
      const nz = Math.min(limit, u.z + IN.speed * dt);
      if (nz > u.z + 1e-6) moving = true;
      u.z = Math.max(u.z, nz);
      u.obj.position.set(u.z, IN.top + MOD.t / 2, IN.z);
      u.obj.rotation.set(0, Math.PI / 2, 0); // across the belt
    });
    inTex.offset.x = (inTex.offset.x - (moving ? IN.speed : 0) * dt / 0.25) % 1;
    // outfeed to packing: the modules queue at the end stopper; the packing operator takes the first one a few seconds
    // after it stops there
    outTex.offset.x = (outTex.offset.x - OUT.speed * dt / 0.25) % 1;
    const outQ = outs.slice().sort((a, b) => a.z - b.z);
    outQ.forEach((u, i) => {
      const limit = i === 0 ? OUT_STOP + 0.011 + MOD.h / 2 : outQ[i - 1].z + 0.2; // across the belt, 0.2 m apart as on the infeed
      u.z = Math.max(limit, u.z - OUT.speed * dt);
      u.obj.position.x = u.z;
    });
    const first = outQ[0];
    if (first && first.z <= OUT_STOP + 0.011 + MOD.h / 2 + 1e-6) {
      outWait += dt;
      if (outWait >= OUT_TAKE) { scene.remove(first.obj); outs.splice(outs.indexOf(first), 1); outWait = 0; }
    } else outWait = 0;
    for (const d of dropping.slice()) {
      d.u = Math.min(1, d.u + dt / 0.6);
      d.obj.position.y = NOK_Y - 0.4 * d.u * d.u;
      if (d.u >= 1) { scene.remove(d.obj); dropping.splice(dropping.indexOf(d), 1); nokIn++; drawNok(); }
    }

    // AFT lids follow the hook while the robot moves them; the start button stays lit while the box tests
    for (const s of aftSlots) {
      if (s.box!.follow) lidFollow(s);
      if (s.state !== 'testing') s.box!.buttonMat.emissiveIntensity = 0;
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
    const err = urTrack(arm, flangePose(actor.pose), IK_ITERS ?? ROBOT.iters);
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
    units = []; outs = []; outWait = 0; dropping.length = 0; outReserved = false; nokIn = 0; drawNok();
    slots.forEach(s => { s.state = 'free'; s.unit = null; s.t = 0; s.show(s); if (s.box) { s.box.angle = 0; s.box.follow = false; s.box.engaged = false; s.box.pivot.rotation.x = 0; } });
    actor.seq.length = 0; actor.pose = idle.slice(); fingerTarget = FINGER.open;
    arm.ur!.q = q0.slice();
    rng = createRng(23); seq = 0; arrivalT = 0; trace = [];
    stats = newStats();
    prefill();
    drawHmi();
  }

  prefill();
  drawHmi();
  /** What the cage shown runs into, beyond the layout's own cage: the FA02 operator's room at the infeed start (from
   *  the start of the belt to the west wall) and posts of the drawing inside the cage or its keep-clear line. */
  function cageConflicts() {
    const out: { infeedRoom: number; layoutHits: number } = { infeedRoom: CG.xw - IN.x0, layoutHits: 0 };
    if (cageMode !== 'nr12') return out;
    const bb = new THREE.Box3(), k = 0.12;
    layout.updateMatrixWorld(true);
    for (const o of layout.children) {
      bb.setFromObject(o);
      if (bb.isEmpty()) continue;
      const inside = bb.max.x > CG.xw - k && bb.min.x < CG.xe + k && bb.max.z > CG.zn - k && bb.min.z < CG.zs + k;
      const before = bb.max.x > CAGE.xw - k && bb.min.x < CAGE.xe + k && bb.max.z > CAGE.zn - k && bb.min.z < CAGE.zs + k;
      if (inside && !before) out.layoutHits++; // parts of the drawing's posts (blocks), not whole posts
    }
    return out;
  }
  return {
    params, arm, step, reset, actor, slots, aftSlots,
    /** Joint limits of the chosen robot (degrees, data sheet). */
    limits: ROBOT.limits,
    /** Cage study of the chosen robot, the cage built (layout or no software limit), the HMI, and what a larger cage
     *  runs into: the room left at the infeed start (FA02 operator) and the other posts of the drawing. */
    /** Largest horizontal radius of the arm, the gripper and the module right now (operating space, tests). */
    armRadius: () => partsRadius(arm.ur!.root, { x: 0, z: 0 }),
    study, cageMode, cageRect, hmi: { x: HMI.x, z: hmiZ }, conflicts: cageConflicts(),
    get stats() { return stats; },
    get trace() { return trace; },
    resetStats() { stats = newStats(); },
    setCage(on: boolean) { cageOn = on; cage.visible = on; },
    /** The rest of the FA-03 layout around the cell (for demonstrations); off by default. */
    setLayout(on: boolean) { layout.visible = on; },
    get layoutOn() { return layout.visible; },
    get cageOn() { return cageOn; },
    clearance,
  };
}

export type WcmCell = ReturnType<typeof createWcmCell>;
