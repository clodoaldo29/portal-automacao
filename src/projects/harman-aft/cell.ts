// HARMAN Run-in + AFT · robotic cell for the whole test post (FA-05). REAL SCALE (metres).
//
// One fixed UR10e in the middle (no linear track) serves 26 positions around it:
// - the two Run-in cabinets (10 positions each: 2 columns × 5 rows, as in the photos), one on each side, facing it;
// - the three AFT testers of the R1 AFT bench (2 sockets each), side by side as today, at the back.
// Modules come lying on the infeed belt (heat sink up) and pass the serial reader. The robot picks a module from above
// with a parallel gripper (fingers on the short ends), turns the wrist and pushes it, standing, into a Run-in position.
// After Run-in it goes to an AFT socket. Pass: the OK outfeed belt. First AFT failure: retest on ANOTHER tester (FA-05
// instruction). Second failure, or a Run-in failure: the red NOK quarantine box (padlocked lid with a slot) in the back
// right corner, between the AFT testers and the right Run-in cabinet; Quality empties it with the robot stopped.
// A fully closed NR-12 cage (mesh panels, interlocked door, light curtains at the belt passages) surrounds the cell.
//
// Layout rule: the gripper only enters the station windows; the collision check (sim/robots/collision.ts) confirms
// the arm, the gripper and the module never touch anything.
//
// PROVISIONAL: module, tester and cabinet sizes are read from photos and the layout drawing; Run-in time, test time
// and failure rates are placeholders until HARMAN confirms them.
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
import { DEFAULT_AFT, maxFirstTests, newUnit, testPasses, type AftParams } from './logic';

// ---------- layout ----------
const ROBOT = { x: 0, z: 0 };
/** AFT module (aluminium heat sink, cover and board): length (+ 2 tabs), width, thickness. */
export const MOD = { l: 0.26, h: 0.17, t: 0.06, tab: 0.027 };
/** Module centre in a socket / Run-in position: 5 mm behind the front face. */
const SEAT_IN = 0.005 + MOD.t / 2;
/** Flange → grip point (module centre) along the tool axis; approach distance in front of a window. */
const GRIP_D = 0.2, APPROACH = 0.1;
/** AFT bench (R1 AFT, 1.44 m for 3 testers) at the back (−z), front faces FACE_A from the robot axis. */
const FACE_A = 0.85;
const TESTER = { w: 0.48, depth: 0.5, bench: 0.78, h: 0.72, cavity: 0.1, win: { w: 0.36, h: 0.24 }, rows: [1.28, 0.98] };
const TESTERS = [{ id: 'A', x: -0.48 }, { id: 'B', x: 0 }, { id: 'C', x: 0.48 }] as const;
/** Run-in cabinets on both sides (±x), front faces FACE_R from the robot axis; 2 columns × 5 rows of positions. */
const FACE_R = 1.05;
const RUNIN = { w: 0.97, depth: 0.9, h: 2.05, front: [0.45, 1.86] as const, cavity: 0.1, win: { w: 0.36, h: 0.2 }, cols: [0.22, -0.22], rows: [1.66, 1.43, 1.2, 0.89, 0.66] };
/**
 * Belts run along z toward the front of the cell (+z), side by side in the middle, close together, so a person passes
 * between them and the right Run-in cabinet. The left side stays free: a maintenance aisle (≥ 0.6 m, NR-12 12.6.1) from
 * the door to the robot, the testers and the cabinets.
 */
const IN = { x: -0.22, z0: 2.6, z1: 0.5, top: 0.85, pick: 0.75, scan: 1.3, speed: 0.22, w: 0.36 };
const OUT = { x: 0.22, z0: 0.5, z1: 2.6, top: 0.85, place: 0.75, speed: 0.3, w: 0.36 };
/** NOK: red quarantine box on a stand (lid with a slot and a padlock) in the back right corner of the cell. */
const NOKB = { x: 0.86, z: -0.6, w: 0.36, d: 0.28, stand: 0.55, h: 0.35, top: 0.9 };
/** NR-12 cage: half width, back and front planes, height, mesh opening; door on the front (+z) side, at the aisle. */
const CAGE = { x: 2.05, zb: -1.65, zf: 1.6, h: 2.2, mesh: 0.03, door: [-1.75, -0.85] as const };
/** Maintenance aisle inside the cage (floor marking): x range, z range. */
export const AISLE = { x0: -FACE_R + 0.03, x1: -0.45, z0: -0.45 };
/** HMI console outside the cage, in front, left of the door. */
const HMI = { x: -2.5, z: 2.9, ry: 0.45 };
/**
 * Robots to choose from (HARMAN uses only UR or KUKA), as in the WCM. `ped`: pedestal height; `tuck`: tool radius while
 * turning; `safe`: flange height while turning; `dip`: tool tilt while turning (KUKA: a level tool in line with a level
 * arm is a wrist singularity); `move`: time scale of the moves against the UR10e, from the joint speeds in the data
 * sheets (UR20 a little slower, KUKA ≈ 1.8 × faster). The UR10e keeps the validated settings of this cell.
 * Joint limits (`limits`, degrees, from the data sheets): `baseYaw` turns the base on its pedestal so the base turn of the
 * cycle sits in the middle of A1's range; `flip` mounts the gripper turned 180° on the flange (KUKA A6: ±350°).
 */
export const ROBOTS = {
  ur10e: { label: 'UR10e', model: UR10E, ped: 0.9, pedW: 0.36, move: 1, tuck: 0.4, safe: 1.32, dip: 0, iters: 10, baseYaw: 360, flip: false, limits: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]] },
  ur20: { label: 'UR20', model: UR20, ped: 0.85, pedW: 0.36, move: 1.07, tuck: 0.5, safe: 1.32, dip: 0, iters: 10, baseYaw: 360, flip: false, limits: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]] },
  kuka: { label: 'KUKA KR 10 R1440-2', model: KR10_R1440, ped: 0.35, pedW: 0.42, move: 0.56, tuck: 0.4, safe: 1.32, dip: 0.35, iters: 90, baseYaw: 226, flip: true,
    limits: [[-170, 170], [-185, 65], [-137, 163], [-185, 185], [-120, 120], [-350, 350]] },
} satisfies Record<string, RobotSpec>;
interface RobotSpec { label: string; model: URModel; ped: number; pedW: number; move: number; tuck: number; safe: number; dip: number; iters: number; baseYaw: number; flip: boolean; limits: [number, number][] }
export type RobotId = keyof typeof ROBOTS;
export const isRobotId = (s: string | null): s is RobotId => !!s && s in ROBOTS;
/**
 * Cage: as in the layout (`atual`, the robot's space limited by a certified safety function), or sized for the robot
 * with no software limit (`nr12`: every mesh wall at the robot's reach + the tool + 0.5 m). Tool with the part, flange
 * to the far tip (measured on the drawn gripper and module); operating space of each robot (largest radius of the arm,
 * gripper and module in the cycle, measured in the simulation; tests/e2e/harman-aft.spec.ts checks it).
 */
export type CageMode = 'atual' | 'nr12';
export const isCageMode = (s: string | null): s is CageMode => s === 'atual' || s === 'nr12';
export const TOOL_L = 0.29;
export const USED_R: Record<RobotId, number> = { kuka: 1.2, ur10e: 1.2, ur20: 1.21 };
/** Base turn limit (rad, base angle measured from +x toward −z): between the infeed (−1.86) and Run-in R1's front (−2.94). */
const BASE_CUT = 2 * Math.PI - 2.4;
/** IK iterations per frame: the robot's own, unless set (tests). */
let IK_ITERS: number | null = null;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface AftStats {
  t: number; loaded: number; ok: number; nok: number; nokRunin: number; scans: number;
  runinDone: number; firstTests: number; firstFails: number; retests: number; recovered: number;
  /** Simulated truth (not known to the cell): AFT NOK that were good (contact failure twice), real defects. */
  falseNok: number; realNok: number;
  robotT: number; runinT: number; aftT: number;
  maxIkErr: number; minClear: number; minClearAt: string;
}
const newStats = (): AftStats => ({
  t: 0, loaded: 0, ok: 0, nok: 0, nokRunin: 0, scans: 0, runinDone: 0, firstTests: 0, firstFails: 0, retests: 0, recovered: 0,
  falseNok: 0, realNok: 0, robotT: 0, runinT: 0, aftT: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '',
});
export const modulesPerHour = (s: AftStats) => (s.t > 300 && s.ok + s.nok >= 3 ? ((s.ok + s.nok) / s.t) * 3600 : null);

interface Attempt { sock: string; pass: boolean }
interface Unit { obj: THREE.Group; sn: string; defect: boolean; runinFail: boolean; runin: string; attempts: Attempt[]; z: number; scanned: boolean }
type SlotState = 'free' | 'reserved' | 'seated' | 'testing' | 'done' | 'picking';
interface Slot {
  id: string; kind: 'runin' | 'aft'; group: string;
  /** Seat (module centre) in world, insertion direction (into the station). */
  g: THREE.Vector3; n: THREE.Vector3;
  state: SlotState; unit: Unit | null; t: number; firstLoad: boolean;
  show: (s: Slot) => void;
}
export interface TraceRow { sn: string; ri: string; a1: string; a2: string; dest: 'OK' | 'NOK' }

const serial = (n: number) => `HB26-${String(41000 + n).padStart(6, '0')}`;
const wrapNear = (a: number, ref: number) => a + 2 * Math.PI * Math.round((ref - a) / (2 * Math.PI));

export function createAftCell(scene: THREE.Scene, M: Materials, font: string, robotId: RobotId = 'ur10e', tune: Partial<RobotSpec> = {}, cageMode: CageMode = 'atual') {
  const RB: RobotSpec = { ...ROBOTS[robotId], ...tune };
  // cage of the layout, or sized for this robot with no software limit; the belts and the HMI keep clear of it
  const study = cageStudy({ base: ROBOT, reach: RB.model.reach!, tool: TOOL_L, used: USED_R[robotId], now: { xw: -CAGE.x, xe: CAGE.x, zn: CAGE.zb, zs: CAGE.zf } });
  const cageRect: CageRect = cageMode === 'nr12' ? study.noLimits : study.now;
  const CG = { ...CAGE, x: Math.max(-cageRect.xw, cageRect.xe), zb: cageRect.zn, zf: cageRect.zs };
  IN.z0 = OUT.z1 = Math.max(2.6, CG.zf + 1.0); // set for every cell made (one per page)
  const hmiZ = Math.max(HMI.z, CG.zf + 0.8), aisleZ1 = CG.zf - 0.05;
  const TUCK = RB.tuck, SAFE = RB.safe;
  const travelTilt = (t: number) => (t > 1 ? t - RB.dip : t);
  const params: AftParams = { ...DEFAULT_AFT };
  let rng = createRng(17);
  const white = std(0xeef0f2, 0.08, 0.5), panelBlue = std(0x1f6fd1, 0.2, 0.4), frameBlack = std(0x111318, 0.2, 0.55);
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
  /** Monitor screens of the testers and cabinets: canvases redrawn once a second with the state of their positions. */
  const screens: { group: string; kind: 'aft' | 'runin'; g: CanvasRenderingContext2D; tex: THREE.Texture }[] = [];
  function screen(group: string, kind: 'aft' | 'runin', w: number, h: number) {
    const [c, g] = mk(512, Math.round((512 * h) / w));
    const tex = canvasTex(c);
    screens.push({ group, kind, g, tex });
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, ...ON_TOP }));
  }
  const lampMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.3 });

  // ---------- stations: a front panel with windows (cavities behind them), the body behind ----------
  const slots: Slot[] = [];
  /**
   * Station whose front face is at world (x, z), turned by ry (local +z points to the robot). Front panel from y0 to
   * y1 with windows in columns `cols` (local x) and rows `rows` (y). Returns the group and a `part` helper (local box →
   * world obstacle).
   */
  function station(name: string, x: number, z: number, ry: number, o: { w: number; depth: number; y0: number; y1: number; cavity: number; win: { w: number; h: number }; cols: number[]; rows: number[] }) {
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
    const { w, depth, y0, y1, cavity, win } = o, hh = y1 - y0;
    part(name, 0, (y0 + y1) / 2, -cavity - (depth - cavity) / 2, w, hh, depth - cavity, white); // body behind the cavities
    // vertical bars: outside and between the window columns
    const cols = [...o.cols].sort((a, b) => a - b), edges = [-w / 2, ...cols.flatMap(c => [c - win.w / 2, c + win.w / 2]), w / 2];
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i + 1];
      if (b - a > 0.002) part(`painel ${name}`, (a + b) / 2, (y0 + y1) / 2, -cavity / 2, b - a, hh, cavity, white);
    }
    // horizontal bars in each column: below, between and above the windows
    const rows = [...o.rows].sort((a, b) => a - b), ys = [y0, ...rows.flatMap(r => [r - win.h / 2, r + win.h / 2]), y1];
    for (const c of cols) for (let i = 0; i < ys.length; i += 2) {
      const a = ys[i], b = ys[i + 1];
      if (b - a > 0.002) part(`painel ${name}`, c, (a + b) / 2, -cavity / 2, win.w, b - a, cavity, white);
    }
    // window trims, back plate with connectors and the guide rails of each window
    for (const c of cols) for (const r of rows) {
      for (const s of [-1, 1]) g.add(at(box(0.012, win.h + 0.024, 0.006, frameBlack), c + s * (win.w / 2 + 0.006), r, 0.003));
      for (const s of [-1, 1]) g.add(at(box(win.w + 0.024, 0.012, 0.006, frameBlack), c, r + s * (win.h / 2 + 0.006), 0.003));
      g.add(at(box(win.w, win.h, 0.004, frameBlack), c, r, -cavity + 0.002));
      for (const cx of [-0.07, 0, 0.07]) g.add(at(box(0.05, 0.035, 0.022, std(0x2b2f36, 0.3, 0.5)), c + cx, r - 0.02, -cavity + 0.015));
      for (const s of [-1, 1]) g.add(at(box(0.018, win.h - 0.03, cavity - 0.01, M.aluDark), c + s * (win.w / 2 - 0.009), r, -cavity / 2));
    }
    const seat = (c: number, r: number) => g.localToWorld(new THREE.Vector3(c, r, -SEAT_IN));
    const inward = new THREE.Vector3(0, 0, -1).transformDirection(g.matrixWorld);
    return { g, part, seat, inward };
  }

  // AFT testers (bench, LED panel FAIL / PASS / RUN and RELEASE button next to each socket, monitor)
  for (const T of TESTERS) {
    const { w, depth, bench, h, cavity, win, rows } = TESTER, top = bench + h;
    const st = station(`testador ${T.id}`, T.x, -FACE_A, 0, { w, depth, y0: bench, y1: top, cavity, win, cols: [0], rows });
    st.part('bancada AFT', 0, (bench - 0.006) / 2, -0.3, w - 0.004, bench - 0.006, 0.6, M.cabinet);
    st.g.add(at(box(0.2, 0.06, 0.004, M.yellow), 0.1, bench - 0.14, 0.002));
    rows.forEach((y, idx) => {
      const px = win.w / 2 + (w - win.w) / 4;
      st.g.add(at(box(0.04, 0.2, 0.006, panelBlue), px, y, 0.003));
      const fail = lampMat(0xef4444), pass = lampMat(0x22c55e), run = lampMat(0xf5b301);
      [fail, pass, run].forEach((m, i) => st.g.add(at(box(0.02, 0.012, 0.006, m), px, y - 0.005 - i * 0.03, 0.007)));
      st.g.add(at(cyl(0.011, 0.011, 0.01, M.black, 14), px, y + 0.07, 0.008).rotateX(Math.PI / 2));
      const n = plate(`${T.id}${idx + 1}`, 0.04, 0.03);
      n.position.set(px, y + 0.104, 0.007);
      st.g.add(n);
      slots.push({
        id: `${T.id}${idx + 1}`, kind: 'aft', group: T.id, g: st.seat(0, y), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false,
        show: s => {
          const last = s.unit?.attempts[s.unit.attempts.length - 1], shown = s.state === 'done' || s.state === 'picking';
          run.emissiveIntensity = s.state === 'testing' ? 1.4 : 0.05;
          pass.emissiveIntensity = shown && last?.pass ? 1.8 : 0.05;
          fail.emissiveIntensity = shown && last && !last.pass ? 1.8 : 0.05;
        },
      });
    });
    const p = plate(`AFT ${T.id}`, 0.16, 0.045);
    p.position.set(-0.08, (rows[0] + win.h / 2 + top) / 2 + 0.004, 0.004);
    st.g.add(p);
    st.part('monitor AFT', 0.1, top + 0.25, -depth + 0.05, 0.04, 0.5, 0.04, M.aluDark);
    st.part('monitor AFT', 0.1, top + 0.5, -depth + 0.1, 0.44, 0.28, 0.03, M.black);
    const scr = screen(T.id, 'aft', 0.4, 0.24);
    scr.position.set(0.1, top + 0.5, -depth + 0.117);
    st.g.add(scr);
    shadowify(st.g);
  }

  // Run-in cabinets (base, front panel with 10 positions, status LED under each, top box with displays, monitor)
  ([['R1', -1], ['R2', 1]] as const).forEach(([id, side]) => {
    const { w, depth, h, front, cavity, win, cols, rows } = RUNIN;
    const st = station(`Run-in ${id}`, side * FACE_R, 0, side === -1 ? Math.PI / 2 : -Math.PI / 2, { w, depth, y0: front[0], y1: front[1], cavity, win, cols, rows });
    st.part(`Run-in ${id}`, 0, (front[0] - 0.004) / 2, -depth / 2, w, front[0] - 0.004, depth, M.cabinet);
    st.part(`Run-in ${id}`, 0, (front[1] + h) / 2 + 0.002, -depth / 2, w, h - front[1] - 0.004, depth, M.cabinet);
    st.g.add(at(box(w * 0.9, 0.02, 0.004, M.yellow), 0, front[0] - 0.08, 0.002));
    for (const [dx, txt] of [[-0.3, '45'], [-0.15, '30']] as const) {
      const d = plate(txt, 0.09, 0.045, '#111', '#ff3b30');
      d.position.set(dx, front[1] + 0.09, 0.004);
      st.g.add(d);
    }
    const name = plate(`RUN-IN ${id}`, 0.3, 0.06);
    name.position.set(0.2, front[1] + 0.09, 0.004);
    st.g.add(name);
    let k = 0;
    for (const c of cols) for (const r of rows) {
      k++;
      const led = new THREE.MeshStandardMaterial({ color: 0x334155, emissive: 0x000000, emissiveIntensity: 1.3, roughness: 0.4 });
      st.g.add(at(box(0.12, 0.01, 0.006, led), c, r - win.h / 2 - 0.015, 0.004));
      const num = plate(String(k), 0.045, 0.036);
      num.position.set(c + Math.sign(c) * (win.w / 2 + 0.045), r + win.h / 2 - 0.03, 0.004); // outer margin, clear of the trim
      st.g.add(num);
      slots.push({
        id: `${id}-${String(k).padStart(2, '0')}`, kind: 'runin', group: id, g: st.seat(c, r), n: st.inward, state: 'free', unit: null, t: 0, firstLoad: false,
        show: s => {
          const col = s.state === 'testing' ? 0x22c55e : s.state === 'done' || s.state === 'picking' ? (s.unit?.runinFail ? 0xef4444 : 0x3b82f6) : 0x000000;
          led.emissive.setHex(col);
        },
      });
    }
    st.part('monitor Run-in', -0.2, h + 0.2, -depth / 2, 0.04, 0.4, 0.04, M.aluDark);
    st.part('monitor Run-in', -0.2, h + 0.42, -depth / 2 + 0.05, 0.44, 0.27, 0.03, M.black);
    const scr = screen(id, 'runin', 0.4, 0.24);
    scr.position.set(-0.2, h + 0.42, -depth / 2 + 0.067);
    st.g.add(scr);
    shadowify(st.g);
  });
  const aftSlots = slots.filter(s => s.kind === 'aft'), runinSlots = slots.filter(s => s.kind === 'runin');

  // ---------- belts, serial reader, stoppers, NOK chute and locked bin ----------
  const inTex = buildConveyor(scene, M, new Track([line(IN.x, IN.z0, IN.x, IN.z1)], false), IN.w, IN.top, { evenLegs: true });
  const outTex = buildConveyor(scene, M, new Track([line(OUT.x, OUT.z0, OUT.x, OUT.z1)], false), OUT.w, OUT.top, { evenLegs: true });
  for (const [nm, B] of [['esteira de entrada', IN], ['esteira de saída OK', OUT]] as const) {
    const z0 = Math.min(B.z0, B.z1), z1 = Math.max(B.z0, B.z1);
    // the module rests 5 mm over the obstacle top (it is lifted by the gripper from there)
    obstacles.push(obstacleBox(nm, B.x, (B.top - 0.005) / 2, (z0 + z1) / 2, B.w + 0.1, B.top - 0.005, z1 - z0));
    for (const s of [-1, 1]) obstacles.push(obstacleBox(`guia da ${nm}`, B.x + s * (B.w / 2 + 0.03), B.top + 0.02, (z0 + z1) / 2, 0.05, 0.05, z1 - z0));
  }
  solid('batente da entrada', IN.x, IN.top + 0.02, IN.pick - MOD.h / 2 - 0.022, IN.w - 0.04, 0.03, 0.02, M.yellow);
  for (const s of [-1, 1]) solid('leitor de serial', IN.x + s * 0.265, IN.top + 0.3, IN.scan, 0.05, 0.6, 0.05, M.alu);
  solid('leitor de serial', IN.x, IN.top + 0.6, IN.scan, 0.6, 0.05, 0.07, M.alu);
  scene.add(at(box(0.1, 0.07, 0.09, M.dark), IN.x, IN.top + 0.54, IN.scan));
  const okSign = plate('SAÍDA OK', 0.24, 0.06);
  okSign.position.set(OUT.x + OUT.w / 2 + 0.062, OUT.top - 0.08, 1.4);
  okSign.rotation.y = Math.PI / 2;
  scene.add(okSign);
  // NOK: red quarantine box on a stand, lid with a slot, padlock; counter and plate on its front (toward the robot)
  const red = std(0xc93636, 0.1, 0.5);
  solid('caixa NOK', NOKB.x, NOKB.top / 2, NOKB.z, NOKB.w, NOKB.top, NOKB.d, red);
  scene.children[scene.children.length - 1].visible = false; // drawn below in parts (the obstacle is the whole box)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) scene.add(at(box(0.03, NOKB.stand, 0.03, M.alu), NOKB.x + sx * (NOKB.w / 2 - 0.02), NOKB.stand / 2, NOKB.z + sz * (NOKB.d / 2 - 0.02)));
  scene.add(at(box(NOKB.w, 0.02, NOKB.d, M.aluDark), NOKB.x, NOKB.stand - 0.01, NOKB.z));
  scene.add(at(box(NOKB.w - 0.01, NOKB.h - 0.02, NOKB.d - 0.01, red), NOKB.x, NOKB.stand + (NOKB.h - 0.02) / 2, NOKB.z));
  scene.add(at(box(NOKB.w + 0.01, 0.02, NOKB.d + 0.01, M.dark), NOKB.x, NOKB.top - 0.01, NOKB.z)); // lid
  scene.add(at(box(MOD.l + 0.06, 0.004, MOD.h + 0.04, std(0x050608, 0.2, 0.9)), NOKB.x, NOKB.top + 0.002, NOKB.z)); // slot
  scene.add(at(box(0.04, 0.05, 0.012, M.alu), NOKB.x + 0.08, NOKB.top - 0.04, NOKB.z + NOKB.d / 2 + 0.006)); // hasp
  scene.add(at(box(0.035, 0.045, 0.02, std(0xd62828, 0.1, 0.4)), NOKB.x + 0.08, NOKB.top - 0.075, NOKB.z + NOKB.d / 2 + 0.02)); // padlock
  const binSign = plate('NOK · QUARENTENA', 0.26, 0.045);
  binSign.position.set(NOKB.x - 0.02, NOKB.stand + 0.24, NOKB.z + NOKB.d / 2 + 0.006);
  scene.add(binSign);
  const [nc, ng] = mk(256, 96);
  const nokTex = canvasTex(nc);
  const nokCount = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.045), new THREE.MeshBasicMaterial({ map: nokTex, toneMapped: false, ...ON_TOP }));
  nokCount.position.set(NOKB.x - 0.06, NOKB.stand + 0.11, NOKB.z + NOKB.d / 2 + 0.006);
  scene.add(nokCount);
  let nokIn = 0;
  const drawNok = () => {
    ng.fillStyle = '#111'; ng.fillRect(0, 0, 256, 96);
    ng.fillStyle = '#ff3b30'; ng.font = `700 58px ${font}`; ng.textAlign = 'center'; ng.textBaseline = 'middle';
    ng.fillText(`NOK ${nokIn}`, 128, 52);
    nokTex.needsUpdate = true;
  };
  drawNok();
  const dropping: { obj: THREE.Object3D; u: number }[] = [];

  // ---------- NR-12 cage: mesh panels to the floor on every side, interlocked door, curtains at the passages ----------
  const cage = new THREE.Group();
  scene.add(cage);
  const [mc, mg] = mk(128, 128);
  mg.clearRect(0, 0, 128, 128);
  mg.strokeStyle = 'rgba(30,34,40,0.9)'; mg.lineWidth = 3;
  for (let i = 0; i <= 128; i += 16) { mg.beginPath(); mg.moveTo(i, 0); mg.lineTo(i, 128); mg.stroke(); mg.beginPath(); mg.moveTo(0, i); mg.lineTo(128, i); mg.stroke(); }
  const meshTex = canvasTex(mc);
  meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
  meshTex.anisotropy = 8;
  // blended, not cut out: far away the mipmaps fade the wires to a light grey instead of making them pop in and out
  // (alphaTest made the mesh shimmer whenever the camera moved)
  const meshMat = (tex: THREE.Texture) => new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 });
  const C = CG;
  const frame = std(0xf2c230, 0.15, 0.45), post = std(0x22252b, 0.3, 0.5);
  /** Mesh panel from (x0, z0) to (x1, z1), y0 to y1, with a frame (one obstacle). */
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
  const H = C.h, gap = 0.03;
  // back and sides: one panel per ≤ 1.3 m between posts
  const split = (a: number, b: number) => { const n = Math.ceil(Math.abs(b - a) / 1.3), out: [number, number][] = []; for (let i = 0; i < n; i++) out.push([a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n]); return out; };
  for (const [a, b] of split(-C.x, C.x)) panel(a + gap, C.zb, b - gap, C.zb, 0.02, H);
  for (const s of [-1, 1]) for (const [a, b] of split(C.zb, C.zf)) panel(s * C.x, a + gap, s * C.x, b - gap, 0.02, H);
  // front: closed to the floor; at the belts only a window between the belt (closed underneath) and the panel above it,
  // guarded by a light curtain
  const passIn = [IN.x - 0.26, IN.x + 0.26], passOut = [OUT.x - 0.26, OUT.x + 0.26];
  const front: [number, number, number, number][] = [ // x0, x1, bottom, top
    [-C.x, C.door[0], 0.02, H], [C.door[1], passIn[0], 0.02, H],
    [passIn[0], passIn[1], IN.top + 0.32, H], [passIn[0], passIn[1], 0.02, IN.top - 0.12],
    [passIn[1], passOut[0], 0.02, H],
    [passOut[0], passOut[1], OUT.top + 0.32, H], [passOut[0], passOut[1], 0.02, OUT.top - 0.12],
    [passOut[1], C.x, 0.02, H],
  ];
  for (const [a, b, y0, y1] of front) panel(a + gap, C.zf, b - gap, C.zf, y0, y1);
  // posts at every panel joint
  const postAt = (x: number, z: number) => { cage.add(at(box(0.05, H + 0.04, 0.05, post), x, (H + 0.04) / 2, z)); obstacles.push(obstacleBox('poste da gaiola', x, (H + 0.04) / 2, z, 0.05, H + 0.04, 0.05)); };
  for (const [a] of split(-C.x, C.x)) postAt(a, C.zb);
  postAt(C.x, C.zb);
  for (const s of [-1, 1]) for (const [, b] of split(C.zb, C.zf)) postAt(s * C.x, b);
  for (const x of new Set([C.door[0], C.door[1], passIn[0], passIn[1], passOut[0], passOut[1]])) postAt(x, C.zf);
  // light curtains on both sides of each belt passage (emitter / receiver columns)
  for (const [a, b] of [passIn, passOut]) for (const x of [a + 0.06, b - 0.06]) {
    cage.add(at(box(0.035, 0.42, 0.035, M.yellow), x, IN.top + 0.12, C.zf - 0.05));
    cage.add(at(box(0.01, 0.38, 0.01, new THREE.MeshBasicMaterial({ color: 0x22c55e })), x, IN.top + 0.12, C.zf - 0.07));
  }
  // door (closed): mesh leaf hinged on the left, handle; guard-locking switch (stays locked until the robot has
  // stopped), padlock hasp for lockout during maintenance, escape release inside (opens from inside even when locked)
  const dw = C.door[1] - C.door[0], dmid = C.door[0] + dw / 2;
  panel(C.door[0] + 0.04, C.zf + 0.04, C.door[1] - 0.04, C.zf + 0.04, 0.06, H - 0.04);
  const yel = std(0xf2c230, 0.1, 0.4), redM = std(0xd62828, 0.1, 0.4), lit = (c: number) => std(c, 0, 0.4, { emissive: new THREE.Color(c), emissiveIntensity: 0.8 });
  cage.add(at(box(0.03, 0.22, 0.04, M.dark), C.door[1] - 0.12, 1.05, C.zf + 0.08)); // handle
  cage.add(at(box(0.08, 0.16, 0.06, yel), C.door[1] - 0.1, 1.3, C.zf + 0.09)); // guard-locking switch
  cage.add(at(box(0.03, 0.03, 0.02, lit(0x22c55e)), C.door[1] - 0.1, 1.34, C.zf + 0.125)); // locked lamp (steady)
  cage.add(at(box(0.06, 0.08, 0.02, M.alu), C.door[1] - 0.1, 1.15, C.zf + 0.07)); // lockout hasp
  cage.add(at(box(0.04, 0.05, 0.02, redM), C.door[1] - 0.1, 1.1, C.zf + 0.085)); // personal padlock
  cage.add(at(box(0.04, 0.12, 0.05, redM), C.door[1] - 0.1, 1.3, C.zf - 0.04)); // escape release (inside)
  /** Emergency stop: yellow box with a red mushroom button, facing direction ry. */
  const estop = (x: number, y: number, z: number, ry: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    g.add(at(box(0.08, 0.08, 0.06, yel), 0, 0, 0));
    g.add(at(cyl(0.028, 0.028, 0.025, redM, 18), 0, 0, 0.042).rotateX(Math.PI / 2));
    cage.add(g);
    return g;
  };
  // access control box next to the door, outside, in view of the cell: emergency stop, access request, reset, mode key
  const ctrl = new THREE.Group();
  ctrl.position.set(C.door[0] - 0.2, 0, C.zf + 0.12);
  cage.add(ctrl);
  ctrl.add(at(box(0.05, 1.3, 0.05, post), 0, 0.65, -0.05));
  ctrl.add(at(box(0.2, 0.36, 0.1, std(0xd7dbe0, 0.2, 0.5)), 0, 1.3, 0));
  ctrl.add(at(box(0.07, 0.07, 0.02, yel), 0, 1.42, 0.055));
  ctrl.add(at(cyl(0.025, 0.025, 0.025, redM, 18), 0, 1.42, 0.075).rotateX(Math.PI / 2));
  ([[0x22c55e, -0.05], [0x2563eb, 0.05]] as const).forEach(([c, dx]) => ctrl.add(at(cyl(0.018, 0.018, 0.02, std(c, 0.1, 0.4), 14), dx, 1.3, 0.06).rotateX(Math.PI / 2)));
  ctrl.add(at(box(0.035, 0.035, 0.02, M.dark), 0, 1.19, 0.06));
  const ctrlSign = plate('ACESSO · REARME', 0.2, 0.035);
  ctrlSign.position.set(0, 1.52, 0.051);
  ctrl.add(ctrlSign);
  // emergency stops: at the belt ends (operators load and unload there), inside next to the door
  estop(IN.x - IN.w / 2 - 0.1, IN.top + 0.05, IN.z0 - 0.1, 0);
  estop(OUT.x + OUT.w / 2 + 0.1, OUT.top + 0.05, OUT.z1 - 0.1, 0);
  estop(C.door[1] + 0.12, 1.3, C.zf - 0.05, Math.PI);
  for (const [x, y] of [[IN.x - IN.w / 2 - 0.1, IN.top + 0.05], [OUT.x + OUT.w / 2 + 0.1, OUT.top + 0.05]]) cage.add(at(box(0.04, y - 0.04, 0.04, post), x, (y - 0.04) / 2, x < 0 ? IN.z0 - 0.1 : OUT.z1 - 0.1));
  // signs: danger on every side, restricted access at the door
  const warn = (txt: string, x: number, y: number, z: number, ry: number, w = 0.5) => { const p = plate(txt, w, 0.09, '#f2c230', '#111111'); p.position.set(x, y, z); p.rotation.y = ry; cage.add(p); };
  warn('PERIGO · ROBÔ EM OPERAÇÃO', dmid, 1.75, C.zf + 0.07, 0, 0.6);
  warn('SOMENTE PESSOAL AUTORIZADO', dmid, 1.62, C.zf + 0.07, 0, 0.6);
  warn('PERIGO · ROBÔ EM OPERAÇÃO', (passOut[1] + C.x) / 2, 1.6, C.zf + 0.03, 0);
  for (const sx of [-1, 1]) warn('PERIGO · ROBÔ EM OPERAÇÃO', sx * (C.x + 0.02), 1.6, 0, sx * Math.PI / 2);
  { const [a, b] = split(-C.x, C.x)[2]; warn('PERIGO · ROBÔ EM OPERAÇÃO', (a + b) / 2, 1.6, C.zb - 0.02, Math.PI); } // on a panel, clear of the posts
  // floor: yellow line around the cage (keep clear) and the maintenance aisle inside, from the door to the robot
  const floorMat = std(0xf2c230, 0, 0.7);
  const stripe = (x0: number, z0: number, x1: number, z1: number) => cage.add(at(box(Math.max(0.07, Math.abs(x1 - x0)), 0.004, Math.max(0.07, Math.abs(z1 - z0)), floorMat), (x0 + x1) / 2, 0.003, (z0 + z1) / 2));
  const o = 0.12;
  stripe(-C.x - o, C.zb - o, C.x + o, C.zb - o); stripe(-C.x - o, C.zf + o, C.door[0] - 0.05, C.zf + o); stripe(C.door[1] + 0.05, C.zf + o, passIn[0], C.zf + o); stripe(passOut[1] + 0.05, C.zf + o, C.x + o, C.zf + o);
  for (const sx of [-1, 1]) stripe(sx * (C.x + o), C.zb - o, sx * (C.x + o), C.zf + o);
  stripe(AISLE.x0, AISLE.z0, AISLE.x0, aisleZ1); stripe(AISLE.x1, 0.5, AISLE.x1, aisleZ1);
  stripe(AISLE.x0, AISLE.z0, -0.35, AISLE.z0);
  shadowify(cage);
  const cageObstacles = new Set(obstacles.filter(o => o.name === 'gaiola NR-12' || o.name === 'poste da gaiola'));

  // ---------- HMI and stack light (outside the cage; steady lamps, nothing blinks) ----------
  const [hc, hg] = mk(760, 440);
  const hTex = canvasTex(hc);
  const hmi = new THREE.Group();
  hmi.position.set(HMI.x, 0, hmiZ);
  hmi.rotation.y = HMI.ry; // in front of the cell, facing the people looking at it (the cell behind the screen)
  scene.add(hmi);
  hmi.add(at(box(0.6, 1.4, 0.45, M.cabinet), 0, 0.7, 0));
  // monitor on a short neck above the cabinet (no face shared with the cabinet), tilted back a little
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
  { const e = estop(0, 0, 0, 0); cage.remove(e); e.position.set(0.2, 1.3, 0.245); hmi.add(e); } // emergency stop on the console
  const stack = new THREE.Group();
  stack.position.set(C.x - 0.15, H + 0.02, C.zf - 0.15);
  scene.add(stack);
  stack.add(at(cyl(0.02, 0.02, 0.25, M.alu, 8), 0, 0.12, 0));
  const lights = [0xef4444, 0xf59e0b, 0x22c55e].map((c, i) => { const m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.35 }); stack.add(at(cyl(0.06, 0.06, 0.09, m, 16), 0, 0.3 + (2 - i) * 0.1, 0)); return m; });
  stack.add(at(cyl(0.065, 0.065, 0.03, M.dark, 16), 0, 0.6, 0));

  // ---------- robot and parallel gripper ----------
  const arm = makeCobot(scene, M, { x: ROBOT.x, z: ROBOT.z, L1: 0.61, L2: 0.57, ped: RB.ped, pedW: RB.pedW });
  arm.tool.rotation.order = 'YXZ';
  const gripper = new THREE.Group();
  arm.mount.add(gripper);
  gripper.add(at(cyl(0.045, 0.045, 0.04, M.aluDark, 20), 0, -0.02, 0)); // flange adapter
  gripper.add(at(box(0.11, 0.07, 0.08, std(0x2d3a4a, 0.3, 0.45)), 0, -0.075, 0)); // gripper body
  gripper.add(at(box(0.3, 0.025, 0.06, M.alu), 0, -0.1225, 0)); // jaw rail
  gripper.add(at(box(0.05, 0.03, 0.03, M.blue), 0, -0.06, 0.055)); // valve / sensor block
  const fingers = [-1, 1].map(s => {
    const f = new THREE.Group();
    f.add(at(box(0.014, 0.09, 0.05, M.aluDark), 0, -0.18, 0));
    f.add(at(box(0.006, 0.05, 0.044, M.rubber), -s * 0.009, -0.195, 0)); // pad
    f.position.x = s * 0.143;
    gripper.add(f);
    return f;
  });
  const grip = new THREE.Object3D();
  grip.position.y = -GRIP_D;
  gripper.add(grip);
  shadowify(gripper);
  const FINGER = { open: 0.143, closed: MOD.l / 2 + 0.008 };
  let fingerTarget = FINGER.open;

  const shoulder = () => arm.shoulderY;
  /** Tool down over (x, z), grip point at height y; the module's long side along x (wrist turned by half turns). */
  function downPose(x: number, y: number, z: number): Pose {
    const p = poseAt(arm, x, z, y + GRIP_D);
    return [p[0], p[1], p[2], 0, Math.PI * Math.round((p[0] - Math.PI / 2) / Math.PI)];
  }
  /** Tool level, pointing along n (into a station), grip point at g. */
  function facePose(g: THREE.Vector3, n: THREE.Vector3): Pose {
    const p = poseAt(arm, g.x - n.x * GRIP_D, g.z - n.z * GRIP_D, g.y);
    return [p[0], p[1], p[2], Math.PI / 2, wrapNear(Math.atan2(-n.x, -n.z), p[0] - Math.PI / 2)];
  }
  const _v = new THREE.Vector3();
  const seatPose = (s: Slot) => facePose(s.g, s.n);
  const approachPose = (s: Slot) => facePose(_v.copy(s.g).addScaledVector(s.n, -APPROACH), s.n);
  const PICK_Y = IN.top + MOD.t / 2 + 0.001, PLACE_Y = OUT.top + MOD.t / 2 + 0.003, NOK_Y = NOKB.top + MOD.t / 2 + 0.06, NOK_Z = NOKB.z; // released 6 cm over the lid: it drops through the slot
  const pickPose = downPose(IN.x, PICK_Y, IN.pick), pickAbove = downPose(IN.x, PICK_Y + 0.12, IN.pick);
  const placePose = downPose(OUT.x, PLACE_Y, OUT.place), placeAbove = downPose(OUT.x, PLACE_Y + 0.12, OUT.place);
  /** Over the NOK box (1.05 m out, at the edge of the reach with the tool straight down): the tool leans out by `t`, so the
   *  flange stays closer to the base; the module still lies flat enough to drop through the slot. */
  function leanDownPose(x: number, y: number, z: number, t: number): Pose {
    const d = Math.hypot(x, z), ux = x / d, uz = z / d;
    const p = poseAt(arm, x - ux * GRIP_D * Math.sin(t), z - uz * GRIP_D * Math.sin(t), y + GRIP_D * Math.cos(t));
    return [p[0], p[1], p[2], t, Math.PI * Math.round((p[0] - Math.PI / 2) / Math.PI)];
  }
  const NOK_LEAN = 0.3;
  const nokPose = leanDownPose(NOKB.x, NOK_Y, NOK_Z, NOK_LEAN), nokAbove = leanDownPose(NOKB.x, NOK_Y + 0.12, NOK_Z, NOK_LEAN);
  /** Gripper pose → pose the flange is driven to (with `flip`: R_y(yaw)·R_x(tilt)·R_y(π) = R_y(yaw + π)·R_x(−tilt)). */
  const flangePose = (p: Pose): Pose => RB.flip ? [p[0], p[1], p[2], -(p[3] ?? 0), (p[4] ?? 0) + Math.PI] : p;
  const idle: Pose = [-Math.PI / 2, TUCK, SAFE - shoulder(), 0, -Math.PI];
  upgradeArm(scene, arm, idle, RB.model);
  {
    const ur = arm.ur!, yaw = RB.baseYaw * Math.PI / 180;
    ur.root.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), yaw); // base turned on the pedestal (UR: a full turn, only A1's count changes); A1 turns back by as much
    ur.root.updateMatrixWorld(true);
    ur.rootM.copy(ur.root.matrixWorld);
    ur.q[0] -= yaw;
    if (RB.flip) { // gripper turned 180° about its own axis on the flange: the flange target turns with it
      const adapter = arm.mount.parent!, flip = new THREE.Object3D();
      flip.rotation.y = Math.PI;
      adapter.add(flip);
      flip.add(arm.mount);
      ur.q[5] -= Math.PI; // the flange turns back by as much about A6
    }
    urTrack(arm, flangePose(idle), 250);
  }
  const q0 = arm.ur!.q.slice(); // joint configuration at rest (elbow up), restored on reset

  // ---------- modules ----------
  const alu = std(0xb9bec4, 0.7, 0.35), aluFin = std(0xcfd3d8, 0.75, 0.3), cover = std(0xa7abb0, 0.3, 0.45), pcb = std(0x1f7a46, 0.1, 0.6);
  const [sc, sg] = mk(128, 48);
  sg.fillStyle = '#fff'; sg.fillRect(0, 0, 128, 48);
  sg.fillStyle = '#111'; for (let i = 0, x = 6; x < 122; i++) { const w = ((i * 7919) % 3) + 1; if (i % 2 === 0) sg.fillRect(x, 6, w * 1.6, 22); x += w * 1.6; }
  sg.font = `600 13px ${font}`; sg.fillText('SN', 6, 42);
  const stickerMat = new THREE.MeshBasicMaterial({ map: canvasTex(sc), ...ON_TOP });
  function makeModule(): THREE.Group {
    // long side along x, width along z, heat sink up (+y); origin at the centre
    const g = new THREE.Group(), { l, h, t, tab } = MOD;
    g.add(at(box(l, t * 0.5, h, alu), 0, -t / 2 + t * 0.25, 0)); // housing
    g.add(at(box(l * 0.98, 0.004, h * 0.96, pcb), 0, -t / 2 + 0.002, 0)); // board under the housing
    const fin = h * 0.58;
    for (let i = 0; i < 6; i++) g.add(at(box(l * 0.66, t * 0.42, 0.006, aluFin), -l * 0.1, t * 0.04, -h / 2 + 0.012 + (i * (fin - 0.02)) / 5));
    g.add(at(box(l * 0.94, t * 0.28, h * 0.36, cover), 0, -t * 0.02, h / 2 - h * 0.18)); // grey cover
    const sticker = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.022), stickerMat);
    sticker.rotation.x = -Math.PI / 2;
    sticker.position.set(0.05, t * 0.125, h / 2 - h * 0.18);
    g.add(sticker);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(at(box(tab, 0.004, 0.035, alu), sx * (l / 2 + tab / 2), -t / 2 + 0.006, sz * (h / 2 - 0.02)));
    scene.add(g);
    return g;
  }

  // ---------- state ----------
  let units: Unit[] = []; // on the infeed
  let outs: Unit[] = []; // on the OK belt
  let outReserved = false;
  let held: Unit | null = null;
  const actor = { seq: [] as Step[], pose: idle.slice() };
  let stats = newStats();
  let seq = 0, arrivalT = 0;
  let trace: TraceRow[] = [];
  const makeUnit = (): Unit => { const d = newUnit(rng, params); return { obj: makeModule(), sn: serial(seq++), defect: d.defect, runinFail: d.runinFail, runin: '', attempts: [], z: IN.z0 - 0.15, scanned: false }; };
  /** Seat a module in a slot (standing in the window, heat sink toward the robot). */
  const seatIn = (u: Unit, s: Slot) => {
    u.obj.position.copy(s.g);
    u.obj.rotation.set(0, Math.atan2(-s.n.x, -s.n.z), 0);
    u.obj.rotateX(Math.PI / 2);
  };

  // ---------- robot moves ----------
  /**
   * Pose with the base turn kept inside one fixed turn (BASE_CUT − 2π, BASE_CUT] (tool yaw shifted with it): a "shortest
   * turn" would wind the base up turn after turn, and a real base turns ±360° (UR) or ±170° (KUKA A1). The cut is in the
   * sector the robot never serves, between the infeed and the front of Run-in R1 (the maintenance aisle side); the robot
   * turns back the other way.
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
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => 0.25 + reach(a, b) * 1.6 },
    // tool level: while pulled in, keep it pointing straight out (an oblique tool this close to the base puts the
    // wrist at its singularity); it turns to the station's direction on the way out
    { toFn: () => { const t = near(target)(); return [t[0], TUCK, SAFE - shoulder(), travelTilt(t[3]), t[3] > 1 ? t[0] - Math.PI / 2 : t[4]]; }, durFn: (a, b) => 0.35 + Math.max(Math.abs(b[0] - a[0]) * 0.42, Math.abs(b[4] - a[4] - (b[0] - a[0])) * 0.3) },
    { toFn: near(target), durFn: (a, b) => 0.3 + reach(a, b) * 1.6 },
  ];
  const home = (): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), travelTilt(c[3]), c[3] > 1 ? c[0] - Math.PI / 2 : c[4]]; }, durFn: (a, b) => 0.25 + reach(a, b) * 1.6, ready: true },
    { toFn: near(idle), dur: 1.2, ready: true },
  ];
  const close = (): Step[] => [{ fn: () => { fingerTarget = FINGER.closed; } }, dwell(0.3)];
  const open = (): Step[] => [{ fn: () => { fingerTarget = FINGER.open; } }, dwell(0.3)];
  const take = (u: Unit) => { grip.attach(u.obj); held = u; };

  /** Put the held module into slot s and start Run-in / the test once the gripper is out. */
  const insert = (s: Slot): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: 0.7 },
    dwell(0.25), // seating on the connectors
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.copy(s.g); // keeps the turn it had in the gripper
      s.unit = u; s.state = 'seated'; held = null;
      if (s.kind === 'runin') u.runin = s.id;
      else if (s.firstLoad) stats.firstTests++; else stats.retests++;
    } },
    { toFn: near(approachPose(s)), dur: 0.5 },
    { fn: () => { s.state = 'testing'; s.t = 0; } },
  ];
  /** Take the module out of slot s (the slot is free once the module is out). */
  const extract = (s: Slot): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: 0.6 },
    ...close(),
    { fn: () => { take(s.unit!); s.unit = null; } },
    { toFn: near(approachPose(s)), dur: 0.6 },
    { fn: () => { s.state = 'free'; s.show(s); } },
  ];
  const toOk = (): Step[] => [
    ...travel(placeAbove),
    { toFn: near(placePose), dur: 0.5 },
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.set(OUT.x, PLACE_Y, OUT.place);
      u.z = OUT.place; outs.push(u); held = null; outReserved = false;
      finish(u, 'OK');
    } },
    { toFn: near(placeAbove), dur: 0.4 },
    ...home(),
  ];
  const toNok = (): Step[] => [
    ...travel(nokAbove),
    { toFn: near(nokPose), dur: 0.5 },
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.set(NOKB.x, NOK_Y, NOK_Z);
      held = null; dropping.push({ obj: u.obj, u: 0 });
      finish(u, 'NOK');
    } },
    { toFn: near(nokAbove), dur: 0.4 },
    ...home(),
  ];
  function loadRunin(u: Unit, s: Slot): Step[] {
    s.state = 'reserved';
    units.splice(units.indexOf(u), 1);
    return [
      ...travel(pickAbove),
      { toFn: near(pickPose), dur: 0.5 },
      ...close(),
      { fn: () => { take(u); stats.loaded++; } },
      { toFn: near(pickAbove), dur: 0.45 },
      ...insert(s),
      ...home(),
    ];
  }
  function moveJob(from: Slot, to: Slot, first: boolean): Step[] {
    from.state = 'picking'; to.state = 'reserved'; to.firstLoad = first;
    return [...extract(from), ...insert(to), ...home()];
  }
  function okJob(s: Slot): Step[] { s.state = 'picking'; outReserved = true; return [...extract(s), ...toOk()]; }
  function nokJob(s: Slot): Step[] { s.state = 'picking'; return [...extract(s), ...toNok()]; }
  function finish(u: Unit, dest: 'OK' | 'NOK') {
    const [a, b] = u.attempts, fmt = (x?: Attempt) => (x ? `${x.sock} ${x.pass ? 'PASS' : 'FAIL'}` : '—');
    if (dest === 'OK') { stats.ok++; if (u.attempts.length === 2) stats.recovered++; }
    else { stats.nok++; if (u.runinFail) stats.nokRunin++; else if (u.defect) stats.realNok++; else stats.falseNok++; }
    trace.unshift({ sn: u.sn, ri: `${u.runin} ${u.runinFail ? 'FAIL' : 'OK'}`, a1: fmt(a), a2: fmt(b), dest });
    if (trace.length > 12) trace.length = 12;
    drawHmi();
  }

  /** AFT modules on their first test or waiting for a retest, plus sockets reserved for a first load. */
  const pendingFirst = () => aftSlots.filter(s => (s.state === 'reserved' && s.firstLoad) || (s.unit && (s.unit.attempts.length === 0 || (s.unit.attempts.length === 1 && !s.unit.attempts[0].pass)))).length;
  /** Free AFT socket, not on `avoid`, on the tester with fewer modules (upper socket first). */
  const freeAft = (avoid = '') => {
    const busy = (g: string) => aftSlots.filter(x => x.group === g && x.state !== 'free').length;
    return aftSlots.filter(s => s.state === 'free' && s.group !== avoid).sort((a, b) => busy(a.group) - busy(b.group) || a.id.localeCompare(b.id))[0] ?? null;
  };
  const outFree = () => !outReserved && !outs.some(u => u.z < OUT.place + 0.3);
  const byWait = (a: Slot, b: Slot) => b.t - a.t;
  const pickAt = new THREE.Vector3(IN.x, PICK_Y, IN.pick);

  function nextJob(): Step[] | null {
    // 1. AFT results: retest on another tester, OK belt or NOK chute
    for (const s of aftSlots.filter(x => x.state === 'done').sort(byWait)) {
      const tries = s.unit!.attempts, last = tries[tries.length - 1];
      if (!last.pass && tries.length === 1) { const t = freeAft(s.group); if (t) return moveJob(s, t, false); continue; }
      if (last.pass) { if (outFree()) return okJob(s); continue; }
      return nokJob(s);
    }
    // 2. Run-in finished: to a free AFT socket (or NOK if it failed Run-in)
    for (const s of runinSlots.filter(x => x.state === 'done').sort(byWait)) {
      if (s.unit!.runinFail) return nokJob(s);
      if (pendingFirst() < maxFirstTests(aftSlots.length)) { const t = freeAft(); if (t) return moveJob(s, t, true); }
      break;
    }
    // 3. infeed → free Run-in position (the nearest to the infeed first)
    const u = units.find(x => x.z <= IN.pick + 1e-6 && x.scanned);
    const free = runinSlots.filter(s => s.state === 'free');
    if (u && free.length) {
      free.sort((a, b) => a.g.distanceTo(pickAt) - b.g.distanceTo(pickAt));
      return loadRunin(u, free[0]);
    }
    return null;
  }

  // ---------- collision check ----------
  const toolBox = new THREE.Box3();
  let cageOn = true;
  function clearance() {
    gripper.updateWorldMatrix(true, true);
    toolBox.setFromObject(gripper);
    return armClearance(arm, cageOn ? obstacles : obstacles.filter(o => !cageObstacles.has(o)), [toolBox]);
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
    const obs = cageOn ? obstacles : obstacles.filter(o => !cageObstacles.has(o));
    for (const k of linkCapsules(arm, 0)) for (const o of obs) {
      const d = capsuleBoxGap(k, o);
      if (d < stats.minClear) { stats.minClear = d; stats.minClearAt = `${o.name} (peça do ${LINK[k.link]})`; }
    }
    const sc = selfClearance();
    if (sc.min < stats.minClear) { stats.minClear = sc.min; stats.minClearAt = `o próprio braço (${sc.at})`; }
  }

  // ---------- tester and cabinet screens ----------
  const STATE: Record<SlotState, [string, string]> = {
    free: ['LIVRE', '#64748b'], reserved: ['CARREGANDO', '#93c5fd'], seated: ['CARREGANDO', '#93c5fd'],
    testing: ['', '#fbbf24'], done: ['', ''], picking: ['RETIRANDO', '#93c5fd'],
  };
  function drawScreens() {
    for (const sc of screens) {
      const g = sc.g, W = g.canvas.width, H = g.canvas.height, mine = slots.filter(s => s.group === sc.group);
      g.fillStyle = '#0a1520'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#0b3a6b'; g.fillRect(0, 0, W, 46);
      g.fillStyle = '#fff'; g.font = `700 26px ${font}`; g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillText(sc.kind === 'aft' ? `TESTADOR AFT ${sc.group}` : `RUN-IN ${sc.group}`, 14, 24);
      g.textAlign = 'right'; g.font = `600 18px ${font}`; g.fillStyle = '#a9bdd3';
      g.fillText(`${mine.filter(s => s.state !== 'free').length}/${mine.length} ocupad${sc.kind === 'aft' ? 'os' : 'as'}`, W - 14, 24);
      g.textAlign = 'left';
      if (sc.kind === 'aft') {
        // one band per socket: state, serial, time left or result
        mine.forEach((s, i) => {
          const y0 = 58 + i * 122, last = s.unit?.attempts[s.unit.attempts.length - 1];
          let [txt, c] = STATE[s.state];
          if (s.state === 'testing') { txt = `TESTANDO ${Math.max(0, Math.ceil(params.testS - s.t))} s`; }
          if (s.state === 'done' || (s.state === 'picking' && last)) { txt = last?.pass ? 'PASS' : 'FAIL'; c = last?.pass ? '#22c55e' : '#ef4444'; }
          g.fillStyle = '#132638'; g.fillRect(10, y0, W - 20, 110);
          g.fillStyle = c; g.fillRect(10, y0, 10, 110);
          g.fillStyle = '#e5edf5'; g.font = `700 30px ${font}`; g.fillText(s.id, 34, y0 + 30);
          g.fillStyle = c; g.font = `700 30px ${font}`; g.fillText(txt, 110, y0 + 30);
          g.fillStyle = '#a9bdd3'; g.font = `500 22px ${font}`;
          if (s.unit) g.fillText(`${s.unit.sn}${s.unit.attempts.length > (s.state === 'done' || s.state === 'picking' ? 1 : 0) ? ' · reteste' : ''}`, 34, y0 + 78);
        });
      } else {
        // 2 columns × 5 rows, as on the cabinet front
        const cw = (W - 30) / 2, rh = (H - 58) / 5;
        mine.forEach((s, i) => {
          const col = Math.floor(i / 5), row = i % 5, x = 10 + col * (cw + 10), y = 52 + row * rh;
          let [txt, c] = STATE[s.state];
          if (s.state === 'testing') txt = `${Math.max(1, Math.ceil((params.runinMin * 60 - s.t) / 60))} min`;
          if (s.state === 'done' || s.state === 'picking') { txt = s.unit?.runinFail ? 'FAIL' : 'OK'; c = s.unit?.runinFail ? '#ef4444' : '#3b82f6'; }
          g.fillStyle = '#132638'; g.fillRect(x, y, cw, rh - 6);
          g.fillStyle = c; g.fillRect(x, y, 7, rh - 6);
          g.fillStyle = '#e5edf5'; g.font = `700 22px ${font}`; g.fillText(String(i + 1).padStart(2, '0'), x + 16, y + (rh - 6) / 2);
          g.fillStyle = c; g.font = `700 22px ${font}`; g.fillText(txt, x + 62, y + (rh - 6) / 2);
          if (s.unit) { g.fillStyle = '#7f93a8'; g.font = `500 15px ${font}`; g.textAlign = 'right'; g.fillText(s.unit.sn.slice(-6), x + cw - 8, y + (rh - 6) / 2); g.textAlign = 'left'; }
        });
      }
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
    g.fillText('RUN-IN + AFT · RASTREABILIDADE POR SERIAL', 16, 26);
    g.font = `600 18px ${font}`; g.fillStyle = '#a9bdd3';
    const cols = [16, 200, 340, 480, 640];
    ['SERIAL', 'RUN-IN', 'AFT 1ª', 'AFT 2ª', 'DESTINO'].forEach((h, i) => g.fillText(h, cols[i], 72));
    g.font = `500 19px ${font}`;
    const col = (t: string) => (t === '—' ? '#64748b' : t.endsWith('FAIL') ? '#f87171' : '#86efac');
    trace.slice(0, 8).forEach((r, i) => {
      const y = 102 + i * 29;
      g.fillStyle = '#e5edf5'; g.fillText(r.sn, cols[0], y);
      g.fillStyle = col(r.ri); g.fillText(r.ri, cols[1], y);
      g.fillStyle = col(r.a1); g.fillText(r.a1, cols[2], y);
      g.fillStyle = col(r.a2); g.fillText(r.a2, cols[3], y);
      g.fillStyle = r.dest === 'OK' ? '#22c55e' : '#ef4444'; g.font = `700 19px ${font}`; g.fillText(r.dest, cols[4], y); g.font = `500 19px ${font}`;
    });
    g.fillStyle = '#132638'; g.fillRect(0, 350, W, 90);
    g.font = `600 22px ${font}`;
    const ri = runinSlots.filter(s => s.state !== 'free').length, af = aftSlots.filter(s => s.state !== 'free').length;
    g.fillStyle = '#a9bdd3'; g.fillText('RUN-IN', 16, 380); g.fillText('AFT', 260, 380); g.fillText('SAÍDAS', 470, 380);
    g.fillStyle = '#e5edf5';
    g.fillText(`${ri}/${runinSlots.length} ocupadas`, 16, 414);
    g.fillText(`${af}/${aftSlots.length} ocupados`, 260, 414);
    g.fillText(`OK ${stats.ok} · NOK ${stats.nok}`, 470, 414);
    hTex.needsUpdate = true;
  }

  // ---------- start: Run-in already full, at spread-out times (steady state) ----------
  function prefill() {
    runinSlots.forEach((s, i) => {
      const u = makeUnit();
      u.scanned = true; u.runin = s.id;
      seatIn(u, s);
      s.unit = u; s.state = 'testing'; s.t = ((i + 0.5) / runinSlots.length) * params.runinMin * 60;
      s.show(s);
    });
  }

  // ---------- step ----------
  let checkT = 0, hmiT = 0;
  function step(dt: number) {
    stats.t += dt;
    // infeed: keep the belt fed
    const roomAtStart = !units.some(u => u.z > IN.z0 - 0.45);
    arrivalT -= dt;
    if (units.length < 5 && roomAtStart && arrivalT <= 0) { units.push(makeUnit()); arrivalT = 1; }
    const sorted = units.slice().sort((a, b) => a.z - b.z);
    let moving = false;
    sorted.forEach((u, i) => {
      const limit = i === 0 ? IN.pick : sorted[i - 1].z + 0.28;
      const nz = Math.max(limit, u.z - IN.speed * dt);
      if (nz < u.z - 1e-6) moving = true;
      if (!u.scanned && u.z > IN.scan && nz <= IN.scan) { u.scanned = true; stats.scans++; }
      u.z = Math.min(u.z, nz);
      u.obj.position.set(IN.x, IN.top + MOD.t / 2, u.z);
    });
    inTex.offset.x = (inTex.offset.x - (moving ? IN.speed : 0) * dt / 0.25) % 1;

    // OK belt
    outTex.offset.x = (outTex.offset.x - OUT.speed * dt / 0.25) % 1;
    for (const u of outs.slice()) {
      u.z += OUT.speed * dt;
      u.obj.position.z = u.z;
      if (u.z >= OUT.z1 - 0.12) { scene.remove(u.obj); outs.splice(outs.indexOf(u), 1); }
    }
    // NOK box: the module drops through the slot of the lid
    for (const d of dropping.slice()) {
      d.u = Math.min(1, d.u + dt / 0.6);
      d.obj.position.y = NOK_Y - 0.45 * d.u * d.u;
      if (d.u >= 1) { scene.remove(d.obj); dropping.splice(dropping.indexOf(d), 1); nokIn++; drawNok(); }
    }

    // Run-in and AFT
    for (const s of slots) {
      if (s.state === 'testing') {
        s.t += dt;
        if (s.kind === 'runin') {
          stats.runinT += dt;
          if (s.t >= params.runinMin * 60) { s.state = 'done'; s.t = 0; stats.runinDone++; }
        } else {
          stats.aftT += dt;
          if (s.t >= params.testS) {
            const u = s.unit!, pass = testPasses(rng, params, u);
            if (u.attempts.length === 0 && !pass) stats.firstFails++;
            u.attempts.push({ sock: s.id, pass });
            s.state = 'done'; s.t = 0;
          }
        }
      } else if (s.state === 'done') s.t += dt;
      s.show(s);
    }

    // robot: next job when free
    if (actor.seq.every(s => s.ready)) {
      const job = nextJob();
      if (job) { actor.seq.length = 0; actor.seq.push(...job); }
    }
    const busy = actor.seq.some(s => !s.ready);
    if (busy) stats.robotT += dt;
    runSeq(actor, dt / RB.move); // move time scale of the chosen robot (UR10e: 1)
    solve(arm, actor.pose);
    const err = urTrack(arm, flangePose(actor.pose), IK_ITERS ?? RB.iters);
    if (stats.t > 3 && busy) stats.maxIkErr = Math.max(stats.maxIkErr, err);
    fingers.forEach((f, i) => { const to = (i ? 1 : -1) * fingerTarget; f.position.x += (to - f.position.x) * Math.min(1, dt * 14); });
    if ((checkT += dt) >= 1 / 15) { checkT = 0; checkClearance(); }
    arm.ledMat.emissive.setHex(busy ? LED.run : LED.wait);
    // stack light: green working, amber idle (steady)
    const working = busy || slots.some(s => s.state === 'testing');
    lights[1].emissiveIntensity = working ? 0.05 : 1.6; lights[2].emissiveIntensity = working ? 1.6 : 0.05;
    if ((hmiT += dt) >= 1) { hmiT = 0; drawHmi(); }
  }

  /** Empty the cell (after a change of parameters) and start again from the steady state. */
  function reset() {
    for (const u of [...units, ...outs, ...slots.map(s => s.unit).filter(Boolean) as Unit[]]) scene.remove(u.obj);
    for (const d of dropping) scene.remove(d.obj);
    if (held) { held.obj.parent?.remove(held.obj); held = null; }
    units = []; outs = []; dropping.length = 0; outReserved = false; nokIn = 0; drawNok();
    slots.forEach(s => { s.state = 'free'; s.unit = null; s.t = 0; s.show(s); });
    actor.seq.length = 0; actor.pose = idle.slice(); fingerTarget = FINGER.open;
    arm.ur!.q = q0.slice();
    rng = createRng(17); seq = 0; arrivalT = 0; trace = [];
    stats = newStats();
    prefill();
    drawHmi();
  }

  prefill();
  drawHmi();
  return {
    params, arm, step, reset, actor, slots, aftSlots, runinSlots,
    /** Joint limits of the chosen robot (degrees, data sheet). */
    limits: RB.limits,
    /** Cage study of the chosen robot, the cage built (layout or no software limit), where the belts end and the HMI. */
    /** Largest horizontal radius of the arm, the gripper and the module right now (operating space, tests). */
    armRadius: () => partsRadius(arm.ur!.root, ROBOT),
    study, cageMode, cageRect, beltEnd: IN.z0, hmi: { x: HMI.x, z: hmiZ },
    get stats() { return stats; },
    get trace() { return trace; },
    resetStats() { stats = newStats(); },
    /** Show or hide the NR-12 cage (the clearance check follows it). */
    setCage(on: boolean) { cageOn = on; cage.visible = on; },
    get cageOn() { return cageOn; },
    clearance,
  };
}

export type AftCell = ReturnType<typeof createAftCell>;
