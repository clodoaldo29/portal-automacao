// The operator, outside the cage: comes in by the south door only when there is something to do, walks the aisle
// around the pinwheel (a closed path clear of every machine), refills each loader's magazine at its outer end and swaps
// the full OK and NOK boxes from behind, through the light curtain, then leaves. At the boxes they wait until the robot
// is out of that zone; while they reach in, the curtain is interrupted and the robot keeps out of it (KUKA
// SafeOperation). The cell decides that through the hooks.
import * as THREE from 'three';
import { at, box, cyl, std } from '../../sim/kit';

interface P { x: number; z: number }
/** Work spot: where the operator stands and the point they face. */
interface Spot { p: P; face: P }
export type OperatorTask = { kind: 'mag'; pair: number } | { kind: 'box' | 'nok'; pair: number };

/**
 * The aisle, a closed loop (m, world): 0.4 m or more from the loaders, the Router consoles and the cage, inside the
 * room. Corners and work spots in walking order: SW corner, loader 01, the boxes of pair 01, loader 02, the boxes of
 * pair 02, loader 03, the boxes of pair 03, the south side by the door.
 */
const RING: P[] = [
  { x: -4.9, z: 2.95 }, { x: -4.9, z: 1.68 }, { x: -4.9, z: -1.12 }, { x: -3.05, z: -1.12 }, { x: -3.05, z: -1.56 }, { x: -3.05, z: -4.95 },
  { x: -1.68, z: -4.95 }, { x: 1.12, z: -4.95 }, { x: 1.12, z: -3.05 }, { x: 1.56, z: -3.05 }, { x: 4.9, z: -3.05 },
  { x: 4.9, z: -1.68 }, { x: 4.9, z: 1.12 }, { x: 3.05, z: 1.12 }, { x: 3.05, z: 1.56 }, { x: 3.05, z: 2.95 }, { x: 0, z: 2.95 },
];
/** Index in RING of each pair's spots (loader, OK box, NOK box) and of the waiting spot. */
const SPOT_AT = [
  { mag: 1, box: 3, nok: 4 },
  { mag: 6, box: 8, nok: 9 },
  { mag: 11, box: 13, nok: 14 },
];
const HOME = 16;
/** Where each spot faces: the loader's outer end, the box behind the curtain (pairs 01..03), the door. */
const FACE: Record<number, P> = {
  1: { x: 1, z: 0 }, 3: { x: 1, z: 0 }, 4: { x: 1, z: 0 },
  6: { x: 0, z: 1 }, 8: { x: 0, z: 1 }, 9: { x: 0, z: 1 },
  11: { x: -1, z: 0 }, 13: { x: -1, z: 0 }, 14: { x: -1, z: 0 },
  16: { x: 0, z: -1 },
};
/** Walking speed (m/s), the time of each part of a task (s). */
const WALK = 1.0, REACH = 1.4, HOLD = 0.8, TURN = 0.7;
const HIP = 0.9, ARM = 0.62;

export function ringSpots(): Spot[] { return RING.map((p, i) => ({ p, face: FACE[i] ?? { x: 0, z: 1 } })); }
export const OPERATOR_RING = RING;

export interface OperatorHooks {
  /** May the operator reach into the boxes of this pair now (the robot is out of that zone)? */
  canEnter(t: OperatorTask): boolean;
  /** The curtain is interrupted (they reach in) / clear again (they are out). */
  enter(t: OperatorTask): void;
  leave(t: OperatorTask): void;
  /** The full box is out of its stand. */
  swap(t: OperatorTask): void;
}

export function createOperator(scene: THREE.Scene, hooks: OperatorHooks) {
  // arc length along the loop at each corner
  const cum = [0];
  for (let i = 0; i < RING.length; i++) { const a = RING[i], b = RING[(i + 1) % RING.length]; cum.push(cum[i] + Math.hypot(b.x - a.x, b.z - a.z)); }
  const total = cum[RING.length];
  const pointAt = (u: number): P => {
    const w = ((u % total) + total) % total;
    let i = 0;
    while (i < RING.length - 1 && cum[i + 1] <= w) i++;
    const a = RING[i], b = RING[(i + 1) % RING.length], f = (w - cum[i]) / (cum[i + 1] - cum[i] || 1);
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  };

  // the figure: ESD coat, dark trousers, cap; local +z is forward
  const coat = std(0x7fa7d6, 0, 0.75), trousers = std(0x2b3038, 0, 0.8), skin = std(0xd9a77f, 0, 0.7), cap = std(0xf4f6f8, 0, 0.7), shoe = std(0x1b1d21, 0, 0.6);
  const g = new THREE.Group();
  const legs = [-1, 1].map(s => {
    const hip = new THREE.Group();
    hip.position.set(s * 0.1, HIP, 0);
    hip.add(at(box(0.14, HIP - 0.06, 0.16, trousers), 0, -(HIP - 0.06) / 2, 0));
    hip.add(at(box(0.13, 0.06, 0.26, shoe), 0, -HIP + 0.03, 0.04));
    g.add(hip);
    return hip;
  });
  const upper = new THREE.Group();
  upper.position.y = HIP;
  upper.add(at(box(0.42, 0.62, 0.24, coat), 0, 0.31, 0));
  upper.add(at(cyl(0.05, 0.05, 0.08, skin, 10), 0, 0.66, 0));
  upper.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 12), skin), 0, 0.79, 0));
  upper.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), cap), 0, 0.82, 0));
  g.add(upper);
  const arms = [-1, 1].map(s => {
    const sh = new THREE.Group();
    sh.position.set(s * 0.26, 0.58, 0);
    sh.add(at(box(0.09, ARM, 0.1, coat), 0, -ARM / 2, 0));
    sh.add(at(box(0.08, 0.1, 0.08, skin), 0, -ARM - 0.04, 0));
    upper.add(sh);
    return sh;
  });
  // what the operator carries: a KLT (empty, swapped for the full one) or a filled magazine
  const carried = new THREE.Group();
  carried.position.set(0, 0.58 - 0.08, ARM + 0.25);
  upper.add(carried);
  const klt = at(box(0.4, 0.22, 0.6, std(0x1c1f24, 0.2, 0.6)), 0, -0.05, 0.1);
  const mag = at(box(0.4, 0.5, 0.46, std(0x2b2f36, 0.3, 0.55)), 0, 0, 0.05);
  carried.add(klt, mag);
  klt.visible = mag.visible = false;
  g.traverse(o => { o.castShadow = o.receiveShadow = false; });
  scene.add(g);

  let u = cum[HOME], phase = 0, yaw = Math.PI;
  const queue: OperatorTask[] = [];
  let task: OperatorTask | null = null, taskT = 0, inside = false, swapped = false;
  g.visible = false;
  const spotOf = (t: OperatorTask) => SPOT_AT[t.pair][t.kind];
  /** Signed shortest arc from u to the spot (the loop can be walked both ways). */
  const arcTo = (i: number) => { let d = cum[i] - (((u % total) + total) % total); if (d > total / 2) d -= total; if (d < -total / 2) d += total; return d; };

  function pose(reach: number, carry: 'klt' | 'mag' | null) {
    for (const a of arms) a.rotation.x = -reach * 1.35;
    upper.rotation.x = reach * 0.12;
    klt.visible = carry === 'klt'; mag.visible = carry === 'mag';
  }

  function update(dt: number) {
    if (!task && queue.length) { task = queue.shift()!; taskT = 0; inside = swapped = false; g.visible = true; }
    if (!task && !g.visible) return;
    const target = task ? spotOf(task) : HOME;
    const d = arcTo(target);
    let walking = false;
    if (Math.abs(d) > 0.005) {
      const stepLen = Math.min(Math.abs(d), WALK * dt);
      const a = pointAt(u), b = pointAt(u + Math.sign(d) * Math.max(stepLen, 0.05));
      u += Math.sign(d) * stepLen;
      if (Math.hypot(b.x - a.x, b.z - a.z) > 1e-4) yaw = turnTo(yaw, Math.atan2(b.x - a.x, b.z - a.z), dt * 6);
      walking = true;
      phase += stepLen * 5;
    } else {
      u = cum[target];
      if (!task) { g.visible = false; return; } // back at the door: out of the scene
      const f = FACE[target];
      yaw = turnTo(yaw, Math.atan2(f.x, f.z), dt * 5);
    }
    const p = pointAt(u);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = yaw;
    const swing = walking ? Math.sin(phase) * 0.45 : 0;
    legs[0].rotation.x = swing; legs[1].rotation.x = -swing;
    if (walking || !task) {
      pose(0, task && task.kind === 'mag' ? 'mag' : null);
      arms[0].rotation.x = -swing * 0.5; arms[1].rotation.x = swing * 0.5;
      if (task && task.kind === 'mag') { for (const a of arms) a.rotation.x = -0.9; }
      return;
    }
    // at the spot: reach in with what is carried, let it go, bring back the full one (boxes) or nothing (magazine);
    // at the boxes, first wait for the robot to be out of that zone
    if (task.kind !== 'mag' && !inside) {
      pose(0, null);
      if (!hooks.canEnter(task)) return;
      inside = true; hooks.enter(task);
    }
    taskT += dt;
    const t = taskT, isMag = task.kind === 'mag';
    const ramp = (a: number, b: number) => Math.max(0, Math.min(1, (t - a) / (b - a)));
    if (isMag) {
      const r = t < REACH + HOLD ? ramp(0, REACH) : 1 - ramp(REACH + HOLD, 2 * REACH + HOLD);
      pose(r, t < REACH + HOLD ? 'mag' : null);
      if (t >= 2 * REACH + HOLD) { task = null; pose(0, null); }
    } else {
      // full box out (reach in empty-handed, take it, back), turn away to set it down and take an empty one, turn
      // back, the empty box in
      const t1 = 2 * REACH + HOLD, t2 = t1 + TURN, t3 = t2 + TURN;
      if (t >= REACH && !swapped) { swapped = true; hooks.swap(task); }
      if (t < t1) pose(t < REACH + HOLD ? ramp(0, REACH) : 1 - ramp(REACH + HOLD, t1), t < REACH ? null : 'klt');
      else if (t < t3) pose(0, 'klt');
      else { const r = t < t3 + REACH + HOLD ? ramp(t3, t3 + REACH) : 1 - ramp(t3 + REACH + HOLD, t3 + 2 * REACH + HOLD); pose(r, t < t3 + REACH + HOLD ? 'klt' : null); }
      const f = FACE[spotOf(task)];
      const out = Math.atan2(f.x, f.z);
      yaw = t >= t1 && t < t2 ? out + Math.PI * ramp(t1, t2) : t >= t2 && t < t3 ? out + Math.PI * (1 - ramp(t2, t3)) : out;
      g.rotation.y = yaw;
      if (t >= t3 + 2 * REACH + HOLD) { hooks.leave(task); inside = false; task = null; pose(0, null); }
    }
  }

  return {
    group: g,
    update,
    /** Ask for a task (several wait in line, each once). */
    request(t: OperatorTask) { if (!queue.some(q => q.kind === t.kind && q.pair === t.pair) && !(task && task.kind === t.kind && task.pair === t.pair)) queue.push(t); },
    reset() { if (task && inside) hooks.leave(task); queue.length = 0; task = null; inside = swapped = false; u = cum[HOME]; yaw = Math.PI; pose(0, null); g.visible = false; },
    /** In the scene (on the way, at work or going back to the door). */
    get visible() { return g.visible; },
    get busy() { return task !== null || queue.length > 0; },
  };
}
export type Operator = ReturnType<typeof createOperator>;

function turnTo(a: number, b: number, k: number) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * Math.min(1, k);
}
