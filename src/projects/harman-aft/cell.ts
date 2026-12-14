// HARMAN AFT DUO · robotic cell for the AFT test with traceable retest. REAL SCALE (metres).
//
// Modules come lying on the infeed belt (heat sink up) and pass the serial reader. A UR10e in the middle of the cell
// picks a module from above with a parallel gripper (fingers on the short ends), turns the wrist 90° and pushes it,
// standing, into a socket on the front of an AFT tester. Testers A and B face each other across the robot, with two
// sockets each (upper and lower), as in the FA-05 post photos. When the robot is clear, the control starts the test.
// Pass: the robot lays the module on the OK outfeed belt. First failure: the module goes to a socket on the OTHER
// tester (FA-05 instruction). Second failure: the module goes to the NOK tray, which an operator empties through the
// guarded hatch. Every attempt is recorded by serial.
//
// Layout rule: nothing but the testers' front faces is within reach of the gripper; the collision check
// (sim/robots/collision.ts) confirms the arm, the gripper and the module never touch anything.
//
// PROVISIONAL: module and tester sizes are read from photos and the layout drawing; test time and failure rates are
// placeholders until HARMAN confirms them.
import * as THREE from 'three';
import { createAndons } from '../../sim/andon';
import { buildConveyor } from '../../sim/conveyor';
import { createRng } from '../../sim/des';
import { at, box, canvasTex, cyl, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { armClearance, obstacleBox, type Obstacle } from '../../sim/robots/collision';
import { LED, makeCobot, poseAt, solve, upgradeArm, urTrack } from '../../sim/robots/ur-arm';
import { UR10E } from '../../sim/robots/ur-kinematics';
import { runSeq, type Pose, type Step } from '../../sim/sequencer';
import { Track, line } from '../../sim/track';
import { DEFAULT_AFT, firstTesters, maxFirstTests, newUnit, other, testPasses, type AftParams, type TesterId } from './logic';

// ---------- layout ----------
const ROBOT = { x: 0, z: 0, ped: 0.75 };
/** Distance from the robot axis to the testers' front faces (A at −z, B at +z). */
const FACE = 0.85;
/** AFT tester on its bench: body w × h × depth, socket cavity depth behind the front panel. */
const TESTER = { w: 0.5, depth: 0.5, bench: 0.78, h: 0.72, cavity: 0.1 };
/** Socket windows on the front panel (upper, lower), centre heights. */
const WIN = { w: 0.36, h: 0.24 };
const SOCK_Y = [1.28, 0.98] as const;
/** AFT module (aluminium heat sink, cover and board): length (between the tabs' ends: + 2 × tab), width, thickness. */
export const MOD = { l: 0.26, h: 0.17, t: 0.06, tab: 0.027 };
/** Module centre in the socket: 5 mm behind the front face. */
const SEAT = FACE + 0.005 + MOD.t / 2;
/** Flange → grip point (module centre) along the tool axis; approach distance in front of the socket. */
const GRIP_D = 0.2, APPROACH = 0.1;
const IN = { x0: -2.5, x1: -0.55, z: 0, top: 0.85, pick: -0.75, scan: -1.2, speed: 0.22, w: 0.36 };
const OUT = { x0: 0.55, x1: 2.5, z: 0, top: 0.85, place: 0.75, speed: 0.3, w: 0.36 };
/** NOK tray: three places along z, emptied by the operator through the hatch when full. */
const NOK = { x: 0.55, z: [0.38, 0.57, 0.76] as const, top: 0.72, w: 0.42, d: 0.6, wait: 20 };
/** Guarded perimeter (NR-12): fence half sizes, interlocked door on the +z side. */
const FENCE = { x: 1.6, z: 1.6, door: [0.55, 1.35] as const };
/** Robot travel: tool radius when turning, flange height while turning. */
const TUCK = 0.4, SAFE = 1.32;
let IK_ITERS = 10;
export const setIkIters = (n: number) => { IK_ITERS = n; };

export interface AftStats {
  t: number; loaded: number; ok: number; nok: number; scans: number;
  firstTests: number; firstFails: number; retests: number; recovered: number;
  /** Simulated truth (not known to the cell): NOK modules that were good (contact failure twice), real defects. */
  falseNok: number; realNok: number;
  robotT: number; testT: Record<TesterId, number>; interventions: number; nokWaitT: number;
  maxIkErr: number; minClear: number; minClearAt: string;
}
const newStats = (): AftStats => ({
  t: 0, loaded: 0, ok: 0, nok: 0, scans: 0, firstTests: 0, firstFails: 0, retests: 0, recovered: 0, falseNok: 0, realNok: 0,
  robotT: 0, testT: { A: 0, B: 0 }, interventions: 0, nokWaitT: 0, maxIkErr: 0, minClear: Infinity, minClearAt: '',
});
export const modulesPerHour = (s: AftStats) => (s.t > 180 && s.ok + s.nok >= 3 ? ((s.ok + s.nok) / s.t) * 3600 : null);

interface Attempt { sock: string; pass: boolean }
interface Unit { obj: THREE.Group; sn: string; defect: boolean; attempts: Attempt[]; x: number; scanned: boolean }
type SockState = 'free' | 'reserved' | 'seated' | 'testing' | 'done' | 'picking';
interface Socket {
  id: string; tester: TesterId; idx: 0 | 1; sign: -1 | 1; y: number;
  state: SockState; unit: Unit | null; t: number; firstLoad: boolean;
  lamps: { fail: THREE.MeshStandardMaterial; pass: THREE.MeshStandardMaterial; run: THREE.MeshStandardMaterial };
}
export interface TraceRow { sn: string; a1: string; a2: string; dest: 'OK' | 'NOK' }

/** Serial label of the HMI and the module sticker. */
const serial = (n: number) => `HB26-${String(41000 + n).padStart(6, '0')}`;

export function createAftCell(scene: THREE.Scene, M: Materials, font: string) {
  const params: AftParams = { ...DEFAULT_AFT };
  let rng = createRng(17);
  const white = std(0xeef0f2, 0.08, 0.5), panelBlue = std(0x1f6fd1, 0.2, 0.4), frameBlack = std(0x111318, 0.2, 0.55);
  const obstacles: Obstacle[] = [];
  const solid = (name: string, x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material, parent: THREE.Object3D = scene) => {
    parent.add(at(box(w, h, d, mat), x, y, z));
    obstacles.push(obstacleBox(name, x, y, z, w, h, d));
  };

  // ---------- AFT testers (front panel with two socket windows, LED panel, bench, monitor) ----------
  const sockets: Socket[] = [];
  function lampMat(c: number) { return new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.3 }); }
  function plate(text: string, w: number, h: number) {
    const [c, g] = mk(512, Math.round((512 * h) / w));
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#1b2430'; g.lineWidth = 6; g.strokeRect(3, 3, c.width - 6, c.height - 6);
    g.fillStyle = '#0b2f55'; g.font = `700 ${c.height * 0.55}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height * 0.54);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTex(c) }));
  }
  function makeTester(id: TesterId, sign: -1 | 1) {
    // local frame: front face at z = 0 facing +z (toward the robot), body toward −z; the group turns B round
    const g = new THREE.Group();
    g.position.set(0, 0, sign * FACE);
    g.rotation.y = sign === -1 ? 0 : Math.PI;
    scene.add(g);
    const toWorld = (lx: number, lz: number): [number, number] => (sign === -1 ? [lx, lz - FACE] : [-lx, FACE - lz]);
    const part = (name: string, lx: number, y: number, lz: number, w: number, h: number, d: number, mat: THREE.Material) => {
      g.add(at(box(w, h, d, mat), lx, y, lz));
      const [x, z] = toWorld(lx, lz);
      obstacles.push(obstacleBox(name, x, y, z, w, h, d));
    };
    const { w, h, bench, cavity, depth } = TESTER, top = bench + h;
    // bench cabinet (front flush with the tester), feet and the warning plate
    part('bancada do testador', 0, (bench - 0.006) / 2, -0.3, 0.62, bench - 0.006, 0.6, M.cabinet);
    g.add(at(box(0.2, 0.06, 0.004, M.yellow), 0.16, bench - 0.14, 0.002));
    // body behind the socket cavities
    part(`testador ${id}`, 0, bench + h / 2, -cavity - (depth - cavity) / 2, w, h, depth - cavity, white);
    // front panel: bars around the two windows (the cavities behind them stay open for the module and the fingers)
    const wx = WIN.w / 2, lo = SOCK_Y[1] - WIN.h / 2, loTop = SOCK_Y[1] + WIN.h / 2, up = SOCK_Y[0] - WIN.h / 2, upTop = SOCK_Y[0] + WIN.h / 2;
    const side = (w - WIN.w) / 2;
    part(`painel do testador ${id}`, -(wx + side / 2), bench + h / 2, -cavity / 2, side, h, cavity, white);
    part(`painel do testador ${id}`, wx + side / 2, bench + h / 2, -cavity / 2, side, h, cavity, white);
    part(`painel do testador ${id}`, 0, (bench + lo) / 2, -cavity / 2, WIN.w, lo - bench, cavity, white);
    part(`painel do testador ${id}`, 0, (loTop + up) / 2, -cavity / 2, WIN.w, up - loTop, cavity, white);
    part(`painel do testador ${id}`, 0, (upTop + top) / 2, -cavity / 2, WIN.w, top - upTop, cavity, white);
    // window trims, back plate with connectors and the guide rails of each socket
    ([0, 1] as const).forEach(idx => {
      const y = SOCK_Y[idx];
      for (const s of [-1, 1]) g.add(at(box(0.012, WIN.h + 0.024, 0.006, frameBlack), s * (wx + 0.006), y, 0.003));
      for (const s of [-1, 1]) g.add(at(box(WIN.w + 0.024, 0.012, 0.006, frameBlack), 0, y + s * (WIN.h / 2 + 0.006), 0.003));
      g.add(at(box(WIN.w, WIN.h, 0.004, frameBlack), 0, y, -cavity + 0.002));
      for (const cx of [-0.07, 0, 0.07]) g.add(at(box(0.05, 0.035, 0.022, std(0x2b2f36, 0.3, 0.5)), cx, y - 0.02, -cavity + 0.015));
      g.add(at(box(0.04, 0.022, 0.022, std(0xc8a24a, 0.6, 0.35)), 0.11, y + 0.04, -cavity + 0.015));
      for (const s of [-1, 1]) g.add(at(box(0.018, WIN.h - 0.03, cavity - 0.01, M.aluDark), s * (wx - 0.009), y, -cavity / 2));
      // LED panel to the right of the window: FAIL, PASS, RUN and the RELEASE button, as on the real tester
      const px = wx + side / 2;
      g.add(at(box(0.045, 0.2, 0.006, panelBlue), px, y, 0.003));
      const fail = lampMat(0xef4444), pass = lampMat(0x22c55e), run = lampMat(0xf5b301);
      [fail, pass, run].forEach((m, i) => g.add(at(box(0.022, 0.012, 0.006, m), px, y - 0.005 - i * 0.03, 0.007)));
      g.add(at(cyl(0.012, 0.012, 0.01, M.black, 14), px, y + 0.07, 0.008).rotateX(Math.PI / 2));
      sockets.push({ id: `${id}${idx + 1}`, tester: id, idx, sign, y, state: 'free', unit: null, t: 0, firstLoad: false, lamps: { fail, pass, run } });
    });
    // name plate on the top bar, socket numbers
    const p = plate(`TESTADOR ${id} · AFT`, 0.3, 0.05);
    p.position.set(0, (upTop + top) / 2 + 0.005, 0.004);
    g.add(p);
    ([0, 1] as const).forEach(idx => { const n = plate(`${id}${idx + 1}`, 0.05, 0.035); n.position.set(wx + side / 2, SOCK_Y[idx] + 0.105, 0.007); g.add(n); });
    // monitor on a post behind the tester
    part('monitor do testador', 0.1, top + 0.25, -depth + 0.05, 0.04, 0.5, 0.04, M.aluDark);
    part('monitor do testador', 0.1, top + 0.5, -depth + 0.1, 0.5, 0.3, 0.03, M.black);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.26), new THREE.MeshBasicMaterial({ color: 0x1f8a3a, toneMapped: false }));
    scr.position.set(0.1, top + 0.5, -depth + 0.116);
    g.add(scr);
    shadowify(g);
  }
  makeTester('A', -1);
  makeTester('B', 1);
  const sockById = (id: string) => sockets.find(s => s.id === id)!;

  // ---------- infeed belt, serial reader, stopper ----------
  const inTex = buildConveyor(scene, M, new Track([line(IN.x0, IN.z, IN.x1, IN.z)], false), IN.w, IN.top);
  // belt and guides: the module rests 5 mm over the obstacle top (it is lifted by the gripper from there)
  obstacles.push(obstacleBox('esteira de entrada', (IN.x0 + IN.x1) / 2, (IN.top - 0.005) / 2, IN.z, IN.x1 - IN.x0, IN.top - 0.005, IN.w + 0.1));
  for (const s of [-1, 1]) obstacles.push(obstacleBox('guia da esteira de entrada', (IN.x0 + IN.x1) / 2, IN.top + 0.02, IN.z + s * (IN.w / 2 + 0.03), IN.x1 - IN.x0, 0.05, 0.05));
  solid('batente da entrada', IN.pick + MOD.h / 2 + 0.022, IN.top + 0.02, IN.z, 0.02, 0.03, IN.w - 0.04, M.yellow);
  for (const s of [-1, 1]) solid('leitor de serial', IN.scan, IN.top + 0.3, IN.z + s * 0.27, 0.05, 0.6, 0.05, M.alu);
  solid('leitor de serial', IN.scan, IN.top + 0.6, IN.z, 0.07, 0.05, 0.6, M.alu);
  scene.add(at(box(0.09, 0.07, 0.1, M.dark), IN.scan, IN.top + 0.54, IN.z));
  const scanBeam = new THREE.Mesh(new THREE.PlaneGeometry(0.004, 0.3), new THREE.MeshBasicMaterial({ color: 0xff2d2d, toneMapped: false }));
  scanBeam.rotation.x = -Math.PI / 2;
  scanBeam.position.set(IN.scan, IN.top + MOD.t + 0.004, IN.z);
  scanBeam.visible = false;
  scene.add(scanBeam);

  // ---------- OK outfeed belt ----------
  const outTex = buildConveyor(scene, M, new Track([line(OUT.x0, OUT.z, OUT.x1, OUT.z)], false), OUT.w, OUT.top);
  obstacles.push(obstacleBox('esteira de saída OK', (OUT.x0 + OUT.x1) / 2, (OUT.top - 0.005) / 2, OUT.z, OUT.x1 - OUT.x0, OUT.top - 0.005, OUT.w + 0.1));
  for (const s of [-1, 1]) obstacles.push(obstacleBox('guia da esteira de saída OK', (OUT.x0 + OUT.x1) / 2, OUT.top + 0.02, OUT.z + s * (OUT.w / 2 + 0.03), OUT.x1 - OUT.x0, 0.05, 0.05));
  const okSign = plate('SAÍDA OK', 0.24, 0.06);
  okSign.position.set(OUT.x1 - 0.5, OUT.top - 0.08, OUT.z + OUT.w / 2 + 0.062);
  scene.add(okSign);

  // ---------- NOK tray (stand, tray floor and rims) ----------
  const red = std(0xc93636, 0.1, 0.5);
  solid('bandeja NOK', NOK.x, (NOK.top - 0.005) / 2, (NOK.z[0] + NOK.z[2]) / 2, NOK.w, NOK.top - 0.005, NOK.d, M.cabinet);
  const zc = (NOK.z[0] + NOK.z[2]) / 2, rimH = 0.035;
  for (const s of [-1, 1]) solid('bandeja NOK', NOK.x + s * (NOK.w / 2 - 0.0075), NOK.top + rimH / 2, zc, 0.015, rimH, NOK.d, red);
  for (const s of [-1, 1]) solid('bandeja NOK', NOK.x, NOK.top + rimH / 2, zc + s * (NOK.d / 2 - 0.0075), NOK.w - 0.03, rimH, 0.015, red);
  scene.add(at(box(NOK.w - 0.03, 0.004, NOK.d - 0.03, std(0x3a1f22, 0.1, 0.7)), NOK.x, NOK.top + 0.002, zc));
  const nokSign = plate('NOK · SEGREGAR', 0.3, 0.06);
  nokSign.position.set(NOK.x, NOK.top - 0.08, zc - NOK.d / 2 - 0.002);
  nokSign.rotation.y = Math.PI;
  scene.add(nokSign);
  const nokSign2 = plate('NOK · SEGREGAR', 0.3, 0.06);
  nokSign2.position.set(NOK.x + NOK.w / 2 + 0.002, NOK.top - 0.08, zc);
  nokSign2.rotation.y = Math.PI / 2;
  scene.add(nokSign2);

  // ---------- guarding (NR-12): fence, interlocked door, light curtains at the belt passages ----------
  const guard = new THREE.MeshStandardMaterial({ color: 0xbcd6ea, transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
  const fence = (x0: number, z0: number, x1: number, z1: number, y0 = 0.1, y1 = 1.9) => {
    const len = Math.hypot(x1 - x0, z1 - z0), p = new THREE.Mesh(new THREE.PlaneGeometry(len, y1 - y0), guard);
    p.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    p.userData.noShadow = true;
    scene.add(p);
    obstacles.push(obstacleBox('proteção', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) + 0.03, y1 - y0, Math.abs(z1 - z0) + 0.03));
  };
  const F = FENCE, gap = 0.3;
  fence(-F.x, -F.z, F.x, -F.z);
  fence(-F.x, F.z, F.door[0], F.z); fence(F.door[1], F.z, F.x, F.z);
  for (const s of [-1, 1]) {
    fence(s * F.x, -F.z, s * F.x, -gap); fence(s * F.x, gap, s * F.x, F.z);
    fence(s * F.x, -gap, s * F.x, gap, IN.top + 0.3, 1.9); // over the belt passage
    for (const zz of [-gap, gap]) solid('cortina de luz', s * F.x, (IN.top + 0.3) / 2 + 0.05, zz, 0.05, IN.top + 0.3, 0.05, M.yellow);
  }
  for (const [x, z] of [[-F.x, -F.z], [F.x, -F.z], [-F.x, F.z], [F.x, F.z], [F.door[0], F.z], [F.door[1], F.z], [-F.x, -gap], [-F.x, gap], [F.x, -gap], [F.x, gap]] as const)
    solid('poste da proteção', x, 0.95, z, 0.05, 1.9, 0.05, M.yellow);
  // interlocked door: yellow frame, handle and the safety switch
  const door = new THREE.Group();
  door.position.set((F.door[0] + F.door[1]) / 2, 0, F.z);
  scene.add(door);
  const dw = F.door[1] - F.door[0];
  const dp = new THREE.Mesh(new THREE.PlaneGeometry(dw - 0.06, 1.7), guard);
  dp.position.y = 1.0; dp.userData.noShadow = true;
  door.add(dp);
  for (const s of [-1, 1]) door.add(at(box(0.03, 1.76, 0.03, M.yellow), s * (dw / 2 - 0.03), 1.0, 0));
  for (const y of [0.13, 1.87]) door.add(at(box(dw - 0.06, 0.03, 0.03, M.yellow), 0, y, 0));
  door.add(at(box(0.03, 0.2, 0.04, M.dark), -dw / 2 + 0.12, 1.05, 0.04));
  door.add(at(box(0.07, 0.1, 0.05, std(0xf2c230, 0.1, 0.4)), dw / 2 - 0.08, 1.2, 0.05));
  door.add(at(box(0.03, 0.03, 0.02, std(0x22c55e, 0, 0.4, { emissive: new THREE.Color(0x22c55e), emissiveIntensity: 0.8 })), dw / 2 - 0.08, 1.23, 0.08));
  const doorSign = plate('ACESSO INTERTRAVADO', 0.42, 0.06);
  doorSign.position.set(0, 1.45, 0.02);
  door.add(doorSign);
  shadowify(door);

  // ---------- HMI and andon (outside the fence) ----------
  const [hc, hg] = mk(720, 420);
  const hTex = canvasTex(hc);
  const hmi = new THREE.Group();
  hmi.position.set(-2.05, 0, 1.05);
  hmi.rotation.y = 0.75;
  scene.add(hmi);
  hmi.add(at(box(0.6, 1.4, 0.45, M.cabinet), 0, 0.7, 0));
  hmi.add(at(box(0.7, 0.44, 0.05, M.black), 0, 1.5, 0.2));
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.385), new THREE.MeshBasicMaterial({ map: hTex, toneMapped: false }));
  scr.position.set(0, 1.5, 0.226);
  hmi.add(scr);
  shadowify(hmi);
  obstacles.push(obstacleBox('IHM', -2.05, 0.85, 1.05, 0.9, 1.7, 0.9));
  const andons = createAndons(M);
  const andon = andons.make(scene, F.x - 0.02, 1.9, -F.z + 0.02);

  // ---------- robot and parallel gripper ----------
  const arm = makeCobot(scene, M, { x: ROBOT.x, z: ROBOT.z, L1: 0.61, L2: 0.57, ped: ROBOT.ped, pedW: 0.36 });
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
    f.position.x = s * 0.148;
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
  /** Pose that puts the grip point (module centre) at (x, y, z): tool down, or tool level toward the testers. Tool yaw
   *  follows the base (the module's long side across the reach), unless given. */
  function gripPose(x: number, y: number, z: number, mode: 'down' | 'face', yaw?: number): Pose {
    if (mode === 'down') { const p = poseAt(arm, x, z, y + GRIP_D); return [p[0], p[1], p[2], 0, yaw ?? p[0] - Math.PI / 2]; }
    const dx = x - ROBOT.x, dz = z - ROBOT.z, d = Math.hypot(dx, dz) || 1;
    const p = poseAt(arm, x - (dx / d) * GRIP_D, z - (dz / d) * GRIP_D, y);
    return [p[0], p[1], p[2], Math.PI / 2, p[0] - Math.PI / 2];
  }
  const seatPose = (s: Socket) => gripPose(0, s.y, s.sign * SEAT, 'face');
  const approachPose = (s: Socket) => gripPose(0, s.y, s.sign * (SEAT - APPROACH), 'face');
  const PICK_Y = IN.top + MOD.t / 2 + 0.001, PLACE_Y = OUT.top + MOD.t / 2 + 0.003;
  const pickPose = gripPose(IN.pick, PICK_Y, IN.z, 'down'), pickAbove = gripPose(IN.pick, PICK_Y + 0.12, IN.z, 'down');
  const placePose = gripPose(OUT.place, PLACE_Y, OUT.z, 'down'), placeAbove = gripPose(OUT.place, PLACE_Y + 0.12, OUT.z, 'down');
  /** NOK: the module lies along x in the tray, so the wrist turns to the nearest multiple of half a turn. */
  const nokYaw = (z: number) => { const t = poseAt(arm, NOK.x, z, 1)[0] - Math.PI / 2; return Math.round(t / Math.PI) * Math.PI; };
  const nokPose = (k: number, up = 0) => gripPose(NOK.x, NOK.top + 0.004 + MOD.t / 2 + up, NOK.z[k], 'down', nokYaw(NOK.z[k]));
  const idle: Pose = [0.75 * Math.PI, TUCK, SAFE - shoulder(), 0, 0.25 * Math.PI];
  upgradeArm(scene, arm, idle, UR10E);

  // ---------- modules ----------
  const alu = std(0xb9bec4, 0.7, 0.35), aluFin = std(0xcfd3d8, 0.75, 0.3), cover = std(0xa7abb0, 0.3, 0.45), pcb = std(0x1f7a46, 0.1, 0.6);
  const [sc, sg] = mk(128, 48);
  sg.fillStyle = '#fff'; sg.fillRect(0, 0, 128, 48);
  sg.fillStyle = '#111'; for (let i = 0, x = 6; x < 122; i++) { const w = ((i * 7919) % 3) + 1; if (i % 2 === 0) sg.fillRect(x, 6, w * 1.6, 22); x += w * 1.6; }
  sg.font = `600 13px ${font}`; sg.fillText('SN', 6, 42);
  const stickerMat = new THREE.MeshBasicMaterial({ map: canvasTex(sc) });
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
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(at(box(tab, 0.004, 0.035, alu), sx * (l / 2 + tab / 2), -t / 2 + 0.004, sz * (h / 2 - 0.02)));
    shadowify(g);
    scene.add(g);
    return g;
  }

  // ---------- state ----------
  let units: Unit[] = []; // on the infeed
  let outs: Unit[] = []; // on the OK belt
  let nokTray: (Unit | null)[] = [null, null, null];
  let nokFullT = 0, nokReserved = -1, outReserved = false;
  let held: Unit | null = null;
  const actor = { seq: [] as Step[], pose: idle.slice() };
  let stats = newStats();
  let seq = 0, arrivalT = 0, scanFlash = 0;
  let trace: TraceRow[] = [];
  const active = () => sockets.filter(s => s.idx < params.sockets);

  // ---------- robot moves ----------
  /** Pose with the base turn unwrapped next to the current one (tool yaw shifted with it), so the turn is short. */
  const near = (p: Pose): (() => Pose) => () => {
    const q = p.slice(), cur = actor.pose[0];
    let k = 0;
    while (q[0] + k - cur > Math.PI) k -= 2 * Math.PI;
    while (q[0] + k - cur < -Math.PI) k += 2 * Math.PI;
    q[0] += k; q[4] += k;
    return q;
  };
  const dwell = (dur: number): Step => ({ toFn: () => actor.pose.slice(), dur });
  /** From wherever the tool is: pull in to the turning radius and up to the safe height, turn, reach the target. */
  const travel = (target: Pose): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), c[3], c[4]]; }, durFn: (a, b) => 0.25 + Math.hypot(b[1] - a[1], b[2] - a[2]) * 1.6 },
    { toFn: () => { const t = near(target)(); return [t[0], TUCK, SAFE - shoulder(), t[3], t[4]]; }, durFn: (a, b) => 0.35 + Math.abs(b[0] - a[0]) * 0.42 },
    { toFn: near(target), durFn: (a, b) => 0.3 + Math.hypot(b[1] - a[1], b[2] - a[2]) * 1.6 },
  ];
  const home = (): Step[] => [
    { toFn: () => { const c = actor.pose; return [c[0], TUCK, Math.max(c[2], SAFE - shoulder()), c[3], c[4]]; }, durFn: (a, b) => 0.25 + Math.hypot(b[1] - a[1], b[2] - a[2]) * 1.6, ready: true },
    { toFn: near(idle), dur: 1.0, ready: true },
  ];
  const close = (): Step[] => [{ fn: () => { fingerTarget = FINGER.closed; } }, dwell(0.3)];
  const open = (): Step[] => [{ fn: () => { fingerTarget = FINGER.open; } }, dwell(0.3)];
  const take = (u: Unit) => { grip.attach(u.obj); held = u; };
  const startTest = (s: Socket) => { s.state = 'testing'; s.t = 0; };

  /** Put the held module into socket s and start the test once the gripper is out. */
  const insert = (s: Socket): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: 0.7 },
    dwell(0.25), // seating on the connectors
    ...open(),
    { fn: () => {
      const u = held!;
      scene.attach(u.obj);
      u.obj.position.set(0, s.y, s.sign * SEAT);
      s.unit = u; s.state = 'seated'; held = null;
      if (s.firstLoad) stats.firstTests++; else stats.retests++;
    } },
    { toFn: near(approachPose(s)), dur: 0.5 },
    { fn: () => startTest(s) },
  ];
  /** Take the module out of socket s (the socket is free once the module is out). */
  const extract = (s: Socket): Step[] => [
    ...travel(approachPose(s)),
    { toFn: near(seatPose(s)), dur: 0.6 },
    ...close(),
    { fn: () => { take(s.unit!); s.unit = null; } },
    { toFn: near(approachPose(s)), dur: 0.6 },
    { fn: () => { s.state = 'free'; setLamps(s); } },
  ];
  function loadJob(u: Unit, s: Socket): Step[] {
    s.state = 'reserved'; s.firstLoad = true;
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
  function retestJob(from: Socket, to: Socket): Step[] {
    from.state = 'picking'; to.state = 'reserved'; to.firstLoad = false;
    return [...extract(from), ...insert(to), ...home()];
  }
  function okJob(s: Socket): Step[] {
    s.state = 'picking'; outReserved = true;
    return [
      ...extract(s),
      ...travel(placeAbove),
      { toFn: near(placePose), dur: 0.5 },
      ...open(),
      { fn: () => {
        const u = held!;
        scene.attach(u.obj);
        u.obj.position.set(OUT.place, PLACE_Y, OUT.z);
        u.x = OUT.place; outs.push(u); held = null; outReserved = false;
        finish(u, 'OK');
      } },
      { toFn: near(placeAbove), dur: 0.4 },
      ...home(),
    ];
  }
  function nokJob(s: Socket, k: number): Step[] {
    s.state = 'picking'; nokReserved = k;
    return [
      ...extract(s),
      ...travel(nokPose(k, 0.12)),
      { toFn: near(nokPose(k)), dur: 0.5 },
      ...open(),
      { fn: () => {
        const u = held!;
        scene.attach(u.obj);
        u.obj.position.set(NOK.x, NOK.top + 0.004 + MOD.t / 2, NOK.z[k]);
        nokTray[k] = u; held = null; nokReserved = -1;
        finish(u, 'NOK');
      } },
      { toFn: near(nokPose(k, 0.12)), dur: 0.4 },
      ...home(),
    ];
  }
  function finish(u: Unit, dest: 'OK' | 'NOK') {
    const [a, b] = u.attempts, fmt = (x?: Attempt) => (x ? `${x.sock} ${x.pass ? 'PASS' : 'FAIL'}` : '—');
    if (dest === 'OK') { stats.ok++; if (u.attempts.length === 2) stats.recovered++; }
    else { stats.nok++; if (u.defect) stats.realNok++; else stats.falseNok++; }
    trace.unshift({ sn: u.sn, a1: fmt(a), a2: fmt(b), dest });
    if (trace.length > 12) trace.length = 12;
    drawHmi();
  }

  /** Modules on their first test or waiting for a retest, plus sockets reserved for a first load. */
  const pendingFirst = () => active().filter(s => (s.state === 'reserved' && s.firstLoad) || (s.unit && (s.unit.attempts.length === 0 || (s.unit.attempts.length === 1 && !s.unit.attempts[0].pass)))).length;
  const freeOn = (t: TesterId) => active().filter(s => s.tester === t && s.state === 'free').sort((a, b) => a.idx - b.idx)[0] ?? null;
  const outFree = () => !outReserved && !outs.some(u => u.x < OUT.place + 0.3);

  function nextJob(): Step[] | null {
    const done = active().filter(s => s.state === 'done').sort((a, b) => b.t - a.t); // longest waiting first
    for (const s of done) {
      const tries = s.unit!.attempts, last = tries[tries.length - 1];
      if (!last.pass && tries.length === 1) { const t = freeOn(other(s.tester)); if (t) return retestJob(s, t); continue; }
      if (last.pass) { if (outFree()) return okJob(s); continue; }
      const k = nokTray.findIndex((u, i) => !u && i !== nokReserved);
      if (k >= 0 && nokFullT <= 0) return nokJob(s, k);
    }
    const u = units.find(x => x.x >= IN.pick - 1e-6 && x.scanned);
    if (u && pendingFirst() < maxFirstTests(params.mode, params.sockets)) {
      // first test on the tester with fewer modules in it (A first on a tie)
      const cand = firstTesters(params.mode).map(t => ({ t, s: freeOn(t), n: active().filter(x => x.tester === t && x.state !== 'free').length })).filter(c => c.s);
      cand.sort((a, b) => a.n - b.n);
      if (cand.length) return loadJob(u, cand[0].s!);
    }
    return null;
  }

  // ---------- socket lamps ----------
  function setLamps(s: Socket, blink = false) {
    const last = s.unit?.attempts[s.unit.attempts.length - 1];
    const testing = s.state === 'testing', shown = s.state === 'done' || s.state === 'picking';
    s.lamps.run.emissiveIntensity = testing ? (blink ? 2.2 : 1.2) : 0.05;
    s.lamps.pass.emissiveIntensity = shown && last?.pass ? 2.2 : 0.05;
    s.lamps.fail.emissiveIntensity = shown && last && !last.pass ? 2.2 : 0.05;
  }

  // ---------- collision check ----------
  const toolBox = new THREE.Box3();
  function clearance() {
    gripper.updateWorldMatrix(true, true);
    toolBox.setFromObject(gripper);
    return armClearance(arm, obstacles, [toolBox]);
  }
  function checkClearance() {
    const c = clearance();
    if (c.min < stats.minClear) { stats.minClear = c.min; stats.minClearAt = `${c.name} (${c.part})`; }
  }

  // ---------- HMI ----------
  function drawHmi() {
    const g = hg, W = 720;
    g.fillStyle = '#0a1520'; g.fillRect(0, 0, W, 420);
    g.fillStyle = '#0b3a6b'; g.fillRect(0, 0, W, 50);
    g.fillStyle = '#fff'; g.font = `600 27px ${font}`; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('AFT DUO · TESTE E RETESTE POR SERIAL', 16, 26);
    g.font = `600 19px ${font}`; g.fillStyle = '#a9bdd3';
    const cols = [16, 230, 380, 530, 650];
    ['SERIAL', '1ª TENTATIVA', '2ª TENTATIVA', 'DESTINO'].forEach((h, i) => g.fillText(h, cols[i], 72));
    g.font = `500 20px ${font}`;
    trace.slice(0, 7).forEach((r, i) => {
      const y = 104 + i * 30;
      g.fillStyle = '#e5edf5'; g.fillText(r.sn, cols[0], y);
      g.fillStyle = r.a1.endsWith('FAIL') ? '#f87171' : '#86efac'; g.fillText(r.a1, cols[1], y);
      g.fillStyle = r.a2 === '—' ? '#64748b' : r.a2.endsWith('FAIL') ? '#f87171' : '#86efac'; g.fillText(r.a2, cols[2], y);
      g.fillStyle = r.dest === 'OK' ? '#22c55e' : '#ef4444'; g.font = `700 20px ${font}`; g.fillText(r.dest, cols[3], y); g.font = `500 20px ${font}`;
    });
    g.fillStyle = '#132638'; g.fillRect(0, 330, W, 90);
    g.font = `600 19px ${font}`;
    active().forEach((s, i) => {
      const x = 16 + i * 176, last = s.unit?.attempts[s.unit.attempts.length - 1];
      const txt = s.state === 'testing' ? `testando ${Math.floor(s.t)} s` : s.state === 'done' || s.state === 'picking' ? (last?.pass ? 'PASS' : 'FAIL') : s.state === 'free' ? 'livre' : 'carregando';
      g.fillStyle = '#a9bdd3'; g.fillText(`SOCKET ${s.id}`, x, 352);
      g.fillStyle = s.state === 'testing' ? '#fbbf24' : last && (s.state === 'done' || s.state === 'picking') ? (last.pass ? '#22c55e' : '#ef4444') : '#e5edf5';
      g.fillText(txt, x, 384);
    });
    hTex.needsUpdate = true;
  }

  // ---------- step ----------
  let checkT = 0, hmiT = 0, blinkT = 0;
  function step(dt: number) {
    stats.t += dt;
    // infeed: continuous (keep the belt fed) or one module every arrivalS seconds
    const spawn = () => {
      const d = newUnit(rng, params), obj = makeModule();
      obj.rotation.y = Math.PI / 2; // long side across the belt
      units.push({ obj, sn: serial(seq++), defect: d.defect, attempts: [], x: IN.x0 + 0.15, scanned: false });
    };
    const roomAtStart = !units.some(u => u.x < IN.x0 + 0.45);
    if (params.arrivalS <= 0) { if (units.length < 5 && roomAtStart) spawn(); }
    else { arrivalT -= dt; if (arrivalT <= 0 && roomAtStart) { spawn(); arrivalT = params.arrivalS; } }
    const sorted = units.slice().sort((a, b) => b.x - a.x);
    let moving = false;
    sorted.forEach((u, i) => {
      const limit = i === 0 ? IN.pick : sorted[i - 1].x - 0.28;
      const nx = Math.min(limit, u.x + IN.speed * dt);
      if (nx > u.x + 1e-6) moving = true;
      if (!u.scanned && u.x < IN.scan && nx >= IN.scan) { u.scanned = true; stats.scans++; scanFlash = 0.35; }
      u.x = Math.max(u.x, nx);
      u.obj.position.set(u.x, IN.top + MOD.t / 2, IN.z);
    });
    inTex.offset.x = (inTex.offset.x - (moving ? IN.speed : 0) * dt / 0.25) % 1;
    scanFlash = Math.max(0, scanFlash - dt);
    scanBeam.visible = scanFlash > 0;

    // OK belt
    outTex.offset.x = (outTex.offset.x - OUT.speed * dt / 0.25) % 1;
    for (const u of outs.slice()) {
      u.x += OUT.speed * dt;
      u.obj.position.x = u.x;
      if (u.x >= OUT.x1 - 0.12) { scene.remove(u.obj); outs.splice(outs.indexOf(u), 1); }
    }

    // NOK tray: when full, the operator empties it through the hatch (the robot waits for a place)
    if (nokTray.every(Boolean)) {
      nokFullT += dt; stats.nokWaitT += dt;
      if (nokFullT >= NOK.wait) { nokTray.forEach(u => u && scene.remove(u.obj)); nokTray = [null, null, null]; nokFullT = 0; stats.interventions++; }
    }

    // testers
    blinkT += dt;
    for (const s of active()) {
      if (s.state === 'testing') {
        s.t += dt; stats.testT[s.tester] += dt;
        if (s.t >= params.testS) {
          const u = s.unit!, pass = testPasses(rng, params, u);
          if (u.attempts.length === 0 && !pass) stats.firstFails++;
          u.attempts.push({ sock: s.id, pass });
          s.state = 'done'; s.t = 0;
        }
      } else if (s.state === 'done') s.t += dt;
      setLamps(s, Math.sin(blinkT * 6) > 0);
    }

    // robot: next job when free
    if (actor.seq.every(s => s.ready)) {
      const job = nextJob();
      if (job) { actor.seq.length = 0; actor.seq.push(...job); }
    }
    const busy = actor.seq.some(s => !s.ready);
    if (busy) stats.robotT += dt;
    runSeq(actor, dt);
    solve(arm, actor.pose);
    const err = urTrack(arm, actor.pose, IK_ITERS);
    if (stats.t > 3 && busy) stats.maxIkErr = Math.max(stats.maxIkErr, err);
    fingers.forEach((f, i) => { const to = (i ? 1 : -1) * fingerTarget; f.position.x += (to - f.position.x) * Math.min(1, dt * 14); });
    if ((checkT += dt) >= 1 / 15) { checkT = 0; checkClearance(); }
    arm.ledMat.emissive.setHex(busy ? LED.run : LED.wait);
    andon.state = nokFullT > 0 ? 'alarm' : busy || active().some(s => s.state === 'testing') ? 'run' : 'wait';
    if ((hmiT += dt) >= 1) { hmiT = 0; drawHmi(); }
  }

  /** Empty the cell (after a change of parameters): every module out, sockets free, robot back home. */
  function reset() {
    for (const u of [...units, ...outs, ...nokTray.filter(Boolean) as Unit[], ...sockets.map(s => s.unit).filter(Boolean) as Unit[]]) scene.remove(u.obj);
    if (held) { held.obj.parent?.remove(held.obj); held = null; }
    units = []; outs = []; nokTray = [null, null, null]; nokFullT = 0; nokReserved = -1; outReserved = false;
    sockets.forEach(s => { s.state = 'free'; s.unit = null; s.t = 0; setLamps(s); });
    actor.seq.length = 0; actor.pose = idle.slice(); fingerTarget = FINGER.open;
    rng = createRng(17); seq = 0; arrivalT = 0; trace = [];
    stats = newStats();
    drawHmi();
  }

  drawHmi();
  return {
    params, arm, andons, step, reset, actor, sockets, sockById,
    get stats() { return stats; },
    get trace() { return trace; },
    get nokCount() { return nokTray.filter(Boolean).length; },
    get nokFull() { return nokFullT > 0; },
    resetStats() { stats = newStats(); },
    clearance,
  };
}

export type AftCell = ReturnType<typeof createAftCell>;
