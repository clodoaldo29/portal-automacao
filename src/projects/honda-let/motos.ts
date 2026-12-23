// Honda LET · the motorcycles on line 6, modelled after four of the best-selling Honda models in Brazil: CG 160
// (street), NXR 160 Bros (trail), Biz 125 (cub with leg shield) and Pop 110i (cub). Approximate shapes in the style of
// the scene: side profiles extruded with rounded edges, wheels, fork, engine with fins, exhaust, lights and decals.
// Main sizes (wheelbase, wheels, seat height) from Honda's catalogue; the rest is drawn by eye.
//
// The front is toward local −X (the line runs toward −X), the operators' side is +Z (the motorcycle's left side, with
// the chain and the side cover where the 12 V clamps go). Each model is built once and baked into a few meshes (one
// per material); the motorcycles on the line are clones that share geometry and materials.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasTex, mk, std } from '../../sim/kit';
import type { MotoKind } from './config';

type P = [number, number];

/** Shared materials of all the motorcycles. */
function motoMaterials() {
  const ds = { side: THREE.DoubleSide };
  return {
    tire: std(0x18191b, 0, 0.9),
    rimBlack: std(0x26282c, 0.5, 0.4),
    rimSilver: std(0xc9ced4, 0.8, 0.3),
    spoke: std(0xb8bec6, 0.85, 0.3),
    chrome: std(0xe2e6ea, 0.9, 0.18),
    alu: std(0xbfc5cc, 0.75, 0.3),
    frame: std(0x1d1f23, 0.4, 0.5),
    plastic: std(0x23252a, 0.1, 0.6, ds),
    seat: std(0x141517, 0, 0.85),
    engine: std(0x8c9298, 0.65, 0.4),
    engineDark: std(0x3c4046, 0.5, 0.45),
    lens: std(0xf2f6fa, 0.2, 0.1, { emissive: 0x9aa6b2, emissiveIntensity: 0.35 }),
    tail: std(0xc81e1e, 0.1, 0.3, { emissive: 0x6a0e0e }),
    amber: std(0xf29a12, 0.1, 0.3, { emissive: 0x5a3405 }),
    plate: std(0xe8eaec, 0.1, 0.5),
    jig: std(0x3b3f46, 0.4, 0.5),
    red: std(0xc4161c, 0.3, 0.3, ds),
    white: std(0xeff1f3, 0.2, 0.35, ds),
    blue: std(0x2152a8, 0.35, 0.3, ds),
    black: std(0x1b1c1f, 0.35, 0.3, ds),
  };
}
type MotoMats = ReturnType<typeof motoMaterials>;

/** Text on a transparent canvas, for a decal on a painted panel. */
function decalMat(text: string, color: string, font: string, italic = false) {
  const [c, g] = mk(512, 128);
  g.fillStyle = color;
  g.font = `${italic ? 'italic ' : ''}900 92px ${font}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68, 496);
  return new THREE.MeshStandardMaterial({ map: canvasTex(c), transparent: true, depthWrite: false, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}

/** Builder with the helpers; u is the distance forward (+u = front = −X), y the height, z toward the operators. */
function builder(M: MotoMats) {
  const g = new THREE.Group();
  const V = (u: number, y: number, z = 0) => new THREE.Vector3(-u, y, z);
  const add = <T extends THREE.Object3D>(o: T) => { g.add(o); return o; };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => add(new THREE.Mesh(geo, mat));

  /** Side profile extruded across z (total width w, centred on z), with rounded edges. */
  function slab(pts: P[], w: number, mat: THREE.Material, z = 0, bevel = 0.012) {
    const shape = new THREE.Shape(pts.map(([u, y]) => new THREE.Vector2(-u, y)));
    const b = Math.min(bevel, w / 2 - 0.002);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 4 });
    geo.translate(0, 0, z - (w - 2 * b) / 2);
    return mesh(geo, mat);
  }
  /** Round bar between two points. */
  function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 10) {
    const d = new THREE.Vector3().subVectors(b, a);
    const m = mesh(new THREE.CylinderGeometry(r, r, d.length(), seg), mat);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  }
  /** Polyline of round bars. */
  const bar = (pts: THREE.Vector3[], r: number, mat: THREE.Material) => pts.slice(1).forEach((p, i) => tube(pts[i], p, r, mat));
  function blob(u: number, y: number, z: number, rx: number, ry: number, rz: number, mat: THREE.Material) {
    const m = mesh(new THREE.SphereGeometry(1, 16, 10), mat);
    m.position.copy(V(u, y, z)); m.scale.set(rx, ry, rz);
    return m;
  }
  function cube(u: number, y: number, z: number, lu: number, ly: number, lz: number, mat: THREE.Material, tilt = 0) {
    const m = mesh(new THREE.BoxGeometry(lu, ly, lz), mat);
    m.position.copy(V(u, y, z)); m.rotation.z = tilt;
    return m;
  }
  /** Disc or drum on the wheel axis (z). */
  function disc(u: number, y: number, z: number, r: number, t: number, mat: THREE.Material) {
    const m = mesh(new THREE.CylinderGeometry(r, r, t, 24), mat);
    m.rotation.x = Math.PI / 2; m.position.copy(V(u, y, z));
    return m;
  }
  /** Fender: an arc around the wheel axis from angle a0 to a1 (0 = straight up, + toward the front), with some
   *  thickness so that it reads from the side too. */
  function fender(u: number, y: number, r: number, w: number, a0: number, a1: number, mat: THREE.Material) {
    const t = 0.018;
    const m = mesh(new THREE.TorusGeometry(r, t, 6, 24, a1 - a0), mat);
    // the torus arc starts on +x and runs counter-clockwise; up is π/2 and the front (−x) is π
    m.position.copy(V(u, y, 0)); m.rotation.z = Math.PI / 2 + a0; m.scale.z = w / (2 * t);
    return m;
  }
  /** Wheel: tyre, rim, hub and spokes (wire or cast). */
  function wheel(u: number, r: number, tyre: number, style: 'wire' | 'cast', rim: THREE.Material, width = 0.1) {
    const c = V(u, r, 0);
    const t = mesh(new THREE.TorusGeometry(r - tyre, tyre, 10, 32), M.tire);
    t.position.copy(c); t.scale.z = width / (2 * tyre);
    const rr = r - 2 * tyre;
    const rm = mesh(new THREE.TorusGeometry(rr, 0.012, 6, 32), rim);
    rm.position.copy(c);
    disc(u, r, 0, 0.055, 0.11, M.alu);
    if (style === 'wire') {
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2, s = i % 2 ? 1 : -1;
        tube(new THREE.Vector3(c.x + Math.cos(a + 0.35) * 0.05, c.y + Math.sin(a + 0.35) * 0.05, s * 0.045), new THREE.Vector3(c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr, 0), 0.0028, M.spoke, 4);
      }
    } else {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        for (const da of [-0.12, 0.12]) {
          const b = mesh(new THREE.BoxGeometry(rr - 0.05, 0.022, 0.03), rim);
          b.position.set(c.x + Math.cos(a + da) * (rr + 0.05) / 2, c.y + Math.sin(a + da) * (rr + 0.05) / 2, 0);
          b.rotation.z = a + da;
        }
      }
    }
  }
  /** Air-cooled single: fins along an axis tilted `tilt` from vertical toward the front. */
  function cylinder(u: number, y: number, tilt: number, len: number, mat: THREE.Material, head: THREE.Material) {
    const grp = new THREE.Group();
    grp.position.copy(V(u, y, 0)); grp.rotation.z = tilt;
    const part = (w: number, h: number, d: number, m: THREE.Material, y: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.y = y; grp.add(o); };
    part(0.11, len, 0.12, mat, len / 2);
    const n = Math.round(len / 0.028);
    for (let i = 0; i < n; i++) part(0.16, 0.008, 0.19, mat, 0.02 + i * 0.028);
    part(0.15, 0.06, 0.17, head, len + 0.02);
    add(grp);
  }
  /** Decal on the side face at z = ±zs (both sides), centred at (u, y). */
  function decal(mat: THREE.Material, u: number, y: number, zs: number, w: number, h: number, tilt = 0, sides: (1 | -1)[] = [1, -1]) {
    for (const s of sides) {
      const m = mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.copy(V(u, y, s * (zs + 0.003)));
      m.rotation.set(0, s > 0 ? 0 : Math.PI, s * tilt);
    }
  }
  /** Mirror on a stalk from the handlebar. */
  function mirror(u: number, y: number, z: number, top: number) {
    const s = Math.sign(z);
    tube(V(u, y, z), V(u - 0.02, top - 0.04, z + s * 0.05), 0.006, M.frame, 6);
    blob(u - 0.02, top - 0.01, z + s * 0.06, 0.012, 0.035, 0.05, M.frame);
  }
  function turn(u: number, y: number, z: number) {
    tube(V(u, y, z * 0.6), V(u, y, z), 0.006, M.frame, 6);
    blob(u, y, z, 0.028, 0.018, 0.018, M.amber);
  }
  /** Handlebar from the centre (u, y) to grips at (u − back, y + rise, ±half). */
  function handlebar(u: number, y: number, back: number, rise: number, half: number, mat: THREE.Material) {
    for (const s of [1, -1]) {
      bar([V(u, y, 0), V(u - back * 0.3, y + rise * 0.6, s * half * 0.55), V(u - back, y + rise, s * (half - 0.11))], 0.012, mat);
      tube(V(u - back, y + rise, s * (half - 0.11)), V(u - back, y + rise, s * half), 0.017, M.seat, 8);
    }
  }
  function fork(top: THREE.Vector3, u: number, r: number, upper: THREE.Material, lower: THREE.Material, gap = 0.075) {
    for (const z of [-gap, gap]) {
      const a = V(u, r, z), b = new THREE.Vector3(top.x, top.y, z);
      tube(a, b, 0.017, upper);
      tube(a, a.clone().lerp(b, 0.42), 0.024, lower);
    }
  }
  function swingarm(pivot: P, u: number, r: number, mat: THREE.Material) {
    for (const z of [-0.1, 0.1]) tube(V(pivot[0], pivot[1], z), V(u, r, z), 0.02, mat);
  }
  function shocks(a: P, b: P, spring: THREE.Material, z = 0.11) {
    for (const s of [-z, z]) {
      tube(V(a[0], a[1], s), V(b[0], b[1], s), 0.011, M.chrome, 8);
      const A = V(a[0], a[1], s), B = V(b[0], b[1], s);
      tube(A.clone().lerp(B, 0.25), A.clone().lerp(B, 0.85), 0.022, spring, 10);
    }
  }
  /** Chain run on the left side and the rear sprocket. */
  function chain(front: P, u: number, r: number) {
    disc(u, r, 0.085, 0.085, 0.006, M.engineDark);
    tube(V(front[0], front[1] + 0.035, 0.085), V(u, r + 0.085, 0.085), 0.007, M.engineDark, 6);
    tube(V(front[0], front[1] - 0.035, 0.085), V(u, r - 0.085, 0.085), 0.007, M.engineDark, 6);
  }
  /** Jig on the slat conveyor under the engine (the motorcycle stands on it). */
  const jig = () => cube(0.0, 0.06, 0, 0.5, 0.12, 0.3, M.jig);
  return { g, V, slab, tube, bar, blob, cube, disc, fender, wheel, cylinder, decal, mirror, turn, handlebar, fork, swingarm, shocks, chain, jig };
}

/** CG 160 Titan: wheelbase 1311 mm, 18" wheels front and rear, seat at 790 mm. Red, cast wheels. */
function cg160(M: MotoMats, font: string) {
  const B = builder(M), paint = M.red, wb = 1.311, r = 0.31, fu = wb / 2, ru = -wb / 2;
  const { V } = B;
  B.wheel(fu, r, 0.042, 'cast', M.rimBlack, 0.09);
  B.wheel(ru, r, 0.046, 'cast', M.rimBlack, 0.1);
  B.disc(fu, r, 0.06, 0.12, 0.006, M.alu);
  B.cube(fu + 0.02, r + 0.09, 0.075, 0.06, 0.07, 0.04, M.frame);
  B.disc(ru, r, -0.06, 0.08, 0.05, M.alu);
  const head = V(0.43, 0.84);
  B.fork(head, fu, r, M.alu, M.frame);
  B.cube(0.42, 0.88, 0, 0.08, 0.04, 0.22, M.frame);
  B.fender(fu, r, r + 0.035, 0.11, -0.5, 1.15, paint);
  // headlight cowl, lens, instruments, handlebar, mirrors, front turn signals
  B.slab([[0.47, 0.71], [0.55, 0.73], [0.585, 0.83], [0.53, 0.92], [0.45, 0.91], [0.44, 0.74]], 0.2, M.black, 0, 0.02);
  B.blob(0.575, 0.82, 0, 0.022, 0.065, 0.075, M.lens);
  B.cube(0.41, 0.95, 0, 0.07, 0.05, 0.14, M.plastic, -0.4);
  B.handlebar(0.4, 0.92, 0.07, 0.06, 0.37, M.frame);
  for (const z of [-0.26, 0.26]) B.mirror(0.37, 0.96, z, 1.1);
  for (const z of [-0.15, 0.15]) B.turn(0.5, 0.78, z);
  // frame, engine with forward-tilted cylinder, exhaust on the right side
  B.tube(head, V(0.24, 0.42), 0.022, M.frame);
  B.tube(V(0.42, 0.82), V(-0.08, 0.76), 0.024, M.frame);
  B.slab([[0.18, 0.22], [0.2, 0.4], [0.06, 0.48], [-0.2, 0.46], [-0.24, 0.3], [-0.12, 0.2]], 0.24, M.engineDark, 0, 0.02);
  B.cylinder(0.12, 0.44, 0.32, 0.2, M.engine, M.engineDark);
  B.disc(-0.05, 0.33, 0.125, 0.085, 0.03, M.engine);
  B.bar([V(0.24, 0.5, -0.06), V(0.24, 0.3, -0.1), V(0.1, 0.24, -0.13), V(-0.32, 0.3, -0.14)], 0.02, M.chrome);
  B.tube(V(-0.3, 0.3, -0.15), V(-0.82, 0.44, -0.15), 0.055, M.frame, 16);
  B.slab([[-0.36, 0.38], [-0.72, 0.48], [-0.74, 0.42], [-0.38, 0.31]], 0.03, M.alu, -0.205, 0.006);
  // tank with shrouds, seat, side covers, tail
  B.slab([[0.42, 0.8], [0.38, 0.92], [0.24, 0.98], [0.04, 0.97], [-0.08, 0.9], [-0.06, 0.8], [0.1, 0.77], [0.3, 0.75]], 0.3, paint, 0, 0.04);
  for (const z of [-0.148, 0.148]) B.slab([[0.45, 0.78], [0.41, 0.9], [0.24, 0.87], [0.14, 0.68], [0.32, 0.63]], 0.024, M.black, z, 0.008);
  B.decal(decalMat('HONDA', '#ffffff', font), 0.16, 0.89, 0.15, 0.2, 0.05, 0.08);
  B.slab([[0.02, 0.86], [-0.03, 0.9], [-0.25, 0.89], [-0.45, 0.92], [-0.68, 0.92], [-0.7, 0.86], [-0.4, 0.83], [-0.06, 0.8]], 0.26, M.seat, 0, 0.035);
  B.slab([[-0.05, 0.8], [-0.4, 0.83], [-0.42, 0.71], [-0.3, 0.61], [-0.08, 0.63]], 0.27, paint, 0, 0.02);
  B.decal(decalMat('CG 160', '#ffffff', font, true), -0.25, 0.73, 0.135, 0.16, 0.04);
  B.slab([[-0.4, 0.84], [-0.8, 0.9], [-0.83, 0.85], [-0.45, 0.76]], 0.2, paint, 0, 0.025);
  B.cube(-0.83, 0.87, 0, 0.04, 0.04, 0.12, M.tail);
  for (const z of [-0.12, 0.12]) B.bar([V(-0.46, 0.94, z), V(-0.72, 0.96, z * 0.6)], 0.01, M.alu);
  B.slab([[-0.8, 0.82], [-0.95, 0.63], [-0.97, 0.65], [-0.84, 0.84]], 0.08, M.plastic, 0, 0.01);
  B.cube(-0.965, 0.6, 0, 0.012, 0.11, 0.17, M.plate);
  for (const z of [-0.11, 0.11]) B.turn(-0.88, 0.8, z);
  // swing arm, two shocks, chain, foot pegs
  B.swingarm([-0.1, 0.4], ru, r, M.frame);
  B.shocks([-0.58, r + 0.03], [-0.42, 0.84], M.frame);
  B.chain([-0.02, 0.32], ru, r);
  for (const s of [-1, 1]) { B.cube(-0.04, 0.32, s * 0.18, 0.04, 0.025, 0.1, M.frame); B.cube(-0.34, 0.4, s * 0.17, 0.04, 0.025, 0.08, M.frame); }
  B.jig();
  return { g: B.g, battery: V(-0.2, 0.66, 0.13) };
}

/** NXR 160 Bros: wheelbase 1356 mm, 19" front and 17" rear wire wheels, seat at 836 mm. White with red, high fender. */
function bros160(M: MotoMats, font: string) {
  const B = builder(M), paint = M.white, accent = M.red, wb = 1.356, rf = 0.325, rr = 0.315, fu = wb / 2, ru = -wb / 2;
  const { V } = B;
  B.wheel(fu, rf, 0.045, 'wire', M.rimBlack, 0.09);
  B.wheel(ru, rr, 0.055, 'wire', M.rimBlack, 0.11);
  B.disc(fu, rf, 0.06, 0.12, 0.006, M.alu);
  B.cube(fu + 0.02, rf + 0.09, 0.075, 0.06, 0.07, 0.04, M.frame);
  B.disc(ru, rr, -0.06, 0.1, 0.006, M.alu);
  const head = V(0.44, 0.93);
  B.fork(head, fu, rf, M.alu, M.frame, 0.08);
  B.cube(0.43, 0.97, 0, 0.08, 0.04, 0.24, M.frame);
  // high front fender, headlight mask, handlebar, mirrors, turn signals
  B.slab([[0.3, 0.84], [0.56, 0.88], [0.82, 0.81], [0.83, 0.78], [0.56, 0.835], [0.32, 0.81]], 0.15, paint, 0, 0.012);
  B.slab([[0.5, 0.82], [0.585, 0.86], [0.6, 0.99], [0.54, 1.05], [0.46, 1.03], [0.46, 0.86]], 0.24, M.black, 0, 0.02);
  B.blob(0.59, 0.93, 0, 0.022, 0.06, 0.07, M.lens);
  B.cube(0.43, 1.04, 0, 0.07, 0.05, 0.14, M.plastic, -0.4);
  B.handlebar(0.42, 1.0, 0.08, 0.08, 0.4, M.frame);
  for (const z of [-0.28, 0.28]) B.mirror(0.38, 1.06, z, 1.2);
  for (const z of [-0.16, 0.16]) B.turn(0.52, 0.86, z);
  // frame, engine with skid plate, upswept exhaust on the right
  B.tube(head, V(0.24, 0.42), 0.024, M.frame);
  B.tube(V(0.43, 0.9), V(-0.1, 0.84), 0.024, M.frame);
  B.slab([[0.18, 0.26], [0.2, 0.44], [0.06, 0.52], [-0.2, 0.5], [-0.24, 0.34], [-0.12, 0.24]], 0.24, M.engineDark, 0, 0.02);
  B.cylinder(0.12, 0.48, 0.3, 0.2, M.engine, M.engineDark);
  B.disc(-0.05, 0.37, 0.125, 0.085, 0.03, M.engine);
  B.slab([[0.3, 0.34], [0.2, 0.2], [-0.16, 0.2], [-0.2, 0.25], [0.18, 0.27]], 0.2, M.frame, 0, 0.01);
  B.bar([V(0.24, 0.54, -0.06), V(0.24, 0.32, -0.11), V(0.06, 0.28, -0.14), V(-0.3, 0.44, -0.14)], 0.02, M.chrome);
  B.tube(V(-0.28, 0.44, -0.15), V(-0.8, 0.66, -0.15), 0.055, M.frame, 16);
  B.slab([[-0.34, 0.52], [-0.7, 0.68], [-0.72, 0.62], [-0.36, 0.45]], 0.03, M.alu, -0.205, 0.006);
  // tank and big shrouds, long flat seat, number-plate side covers, tail with rack
  B.slab([[0.42, 0.9], [0.37, 1.01], [0.18, 1.04], [0.0, 0.99], [-0.06, 0.91], [0.1, 0.87], [0.3, 0.86]], 0.29, accent, 0, 0.04);
  for (const z of [-0.155, 0.155]) B.slab([[0.47, 0.88], [0.45, 1.0], [0.3, 1.02], [0.1, 0.8], [0.18, 0.67], [0.37, 0.71]], 0.026, accent, z, 0.008);
  for (const z of [-0.168, 0.168]) B.slab([[0.42, 0.75], [0.36, 0.73], [0.18, 0.7], [0.14, 0.75], [0.3, 0.78]], 0.006, paint, z, 0.002);
  B.decal(decalMat('HONDA', '#ffffff', font), 0.27, 0.88, 0.168, 0.2, 0.05, 0.35);
  B.slab([[0.12, 0.95], [0.05, 0.985], [-0.7, 0.965], [-0.73, 0.92], [-0.4, 0.9], [0.06, 0.9]], 0.25, M.seat, 0, 0.035);
  B.slab([[-0.04, 0.9], [-0.46, 0.92], [-0.42, 0.74], [-0.14, 0.72]], 0.27, paint, 0, 0.02);
  B.decal(decalMat('BROS', '#c4161c', font, true), -0.26, 0.82, 0.135, 0.18, 0.05);
  B.slab([[-0.44, 0.93], [-0.86, 0.97], [-0.88, 0.92], [-0.5, 0.86]], 0.17, paint, 0, 0.02);
  B.cube(-0.88, 0.94, 0, 0.04, 0.04, 0.1, M.tail);
  for (const z of [-0.1, 0.1]) B.bar([V(-0.48, 1.0, z), V(-0.84, 1.01, z)], 0.01, M.frame);
  B.tube(V(-0.84, 1.01, -0.1), V(-0.84, 1.01, 0.1), 0.01, M.frame);
  B.slab([[-0.84, 0.88], [-1.0, 0.7], [-1.02, 0.72], [-0.88, 0.9]], 0.08, M.plastic, 0, 0.01);
  B.cube(-1.01, 0.66, 0, 0.012, 0.11, 0.17, M.plate);
  for (const z of [-0.11, 0.11]) B.turn(-0.92, 0.88, z);
  // long swing arm, red monoshock, chain, foot pegs
  B.swingarm([-0.1, 0.44], ru, rr, M.alu);
  B.tube(V(-0.16, 0.5), V(-0.2, 0.84), 0.011, M.chrome, 8);
  B.tube(V(-0.165, 0.56), V(-0.195, 0.8), 0.03, M.red, 12);
  B.chain([-0.02, 0.36], ru, rr);
  for (const s of [-1, 1]) { B.cube(-0.04, 0.36, s * 0.18, 0.04, 0.025, 0.1, M.frame); B.cube(-0.36, 0.44, s * 0.17, 0.04, 0.025, 0.08, M.frame); }
  B.jig();
  return { g: B.g, battery: V(-0.24, 0.8, 0.13) };
}

/** The two cubs share the layout: horizontal engine, step-through frame, 17" front and 14" rear wheels. */
function cub(M: MotoMats, font: string, biz: boolean) {
  const B = builder(M), paint = biz ? M.blue : M.black, wb = biz ? 1.258 : 1.226, rf = 0.276, rr = 0.258, fu = wb / 2, ru = -wb / 2;
  const { V } = B;
  const style = biz ? 'cast' : 'wire', rim = biz ? M.rimSilver : M.rimSilver;
  B.wheel(fu, rf, 0.033, style, rim, 0.07);
  B.wheel(ru, rr, 0.04, style, rim, 0.085);
  B.disc(fu, rf, -0.05, 0.075, 0.05, M.alu);
  B.disc(ru, rr, -0.055, 0.075, 0.05, M.alu);
  const head = V(0.4, 0.82);
  B.fork(head, fu, rf, M.alu, M.frame, 0.07);
  B.fender(fu, rf, rf + 0.03, 0.1, -0.9, 1.0, paint);
  // handlebar cover with the headlight (both models), grips, mirrors
  B.slab([[0.3, 0.9], [0.5, 0.91], [0.535, 0.97], [0.42, 1.03], [0.3, 1.01]], biz ? 0.34 : 0.28, biz ? paint : M.black, 0, 0.025);
  B.blob(0.53, 0.95, 0, 0.02, 0.04, 0.08, M.lens);
  for (const z of [-0.15, 0.15]) B.blob(0.5, 0.93, z * (biz ? 1.05 : 0.95), 0.03, 0.018, 0.02, M.amber);
  B.cube(0.36, 1.03, 0, 0.08, 0.02, 0.12, M.plastic, -0.2);
  for (const s of [-1, 1]) B.tube(V(0.33, 0.98, s * 0.17), V(0.33, 0.98, s * 0.3), 0.017, M.seat, 8);
  for (const z of [-0.22, 0.22]) B.mirror(0.34, 1.0, z, 1.12);
  if (biz) {
    // front body around the steering and the leg shield
    B.slab([[0.3, 0.5], [0.47, 0.6], [0.5, 0.78], [0.44, 0.88], [0.34, 0.89], [0.3, 0.78]], 0.36, paint, 0, 0.04);
    B.slab([[0.25, 0.38], [0.34, 0.4], [0.32, 0.86], [0.26, 0.86]], 0.46, paint, 0, 0.02);
    B.decal(decalMat('HONDA', '#ffffff', font), 0.41, 0.72, 0.18, 0.17, 0.045, 0.25);
  } else {
    // backbone cover over the underbone frame
    B.slab([[0.45, 0.84], [0.36, 0.88], [0.1, 0.5], [-0.06, 0.44], [0.02, 0.36], [0.2, 0.45]], 0.17, paint, 0, 0.03);
    B.decal(decalMat('HONDA', '#d9dde2', font), 0.22, 0.6, 0.085, 0.16, 0.04, 0.95);
  }
  // floor, horizontal engine, enclosed chain case, exhaust on the right
  B.slab([[0.3, 0.36], [0.3, 0.46], [0.0, 0.45], [-0.12, 0.42], [-0.12, 0.34], [0.2, 0.3]], 0.2, M.plastic, 0, 0.015);
  B.slab([[0.05, 0.16], [0.06, 0.36], [-0.2, 0.38], [-0.26, 0.24], [-0.14, 0.14]], 0.22, M.engineDark, 0, 0.02);
  B.cylinder(0.04, 0.27, Math.PI / 2 - 0.2, 0.2, M.engine, M.engineDark);
  B.disc(-0.1, 0.27, 0.115, 0.08, 0.03, M.engine);
  B.slab([[-0.02, 0.22], [-0.64, 0.22], [-0.67, 0.34], [-0.02, 0.37]], 0.05, M.frame, 0.11, 0.012);
  B.bar([V(0.28, 0.32, -0.05), V(0.2, 0.17, -0.1), V(-0.1, 0.17, -0.13)], 0.018, M.chrome);
  B.tube(V(-0.08, 0.2, -0.14), V(-0.62, 0.3, -0.14), 0.045, M.frame, 16);
  B.slab([[-0.14, 0.27], [-0.54, 0.34], [-0.55, 0.29], [-0.15, 0.22]], 0.026, M.alu, -0.19, 0.006);
  // rear body, seat, tail, rack, plate
  B.slab([[-0.04, 0.42], [-0.1, 0.73], [-0.3, 0.76], [-0.8, 0.78], [-0.88, 0.7], [-0.7, 0.52], [-0.4, 0.4]], biz ? 0.34 : 0.28, paint, 0, 0.035);
  B.decal(decalMat(biz ? 'Biz 125' : 'POP 110i', '#ffffff', font, true), -0.42, 0.62, biz ? 0.17 : 0.14, 0.2, 0.05);
  B.slab([[-0.06, 0.755], [-0.11, 0.8], [-0.5, 0.8], [-0.78, 0.83], [-0.8, 0.78], [-0.1, 0.735]], biz ? 0.3 : 0.26, M.seat, 0, 0.035);
  B.cube(-0.88, 0.73, 0, 0.04, 0.05, 0.13, M.tail);
  for (const z of [-0.12, 0.12]) B.turn(-0.86, 0.68, z);
  for (const z of [-0.09, 0.09]) B.bar([V(-0.6, 0.84, z), V(-0.9, 0.84, z)], 0.009, M.frame);
  B.tube(V(-0.9, 0.84, -0.09), V(-0.9, 0.84, 0.09), 0.009, M.frame);
  B.slab([[-0.82, 0.62], [-0.92, 0.48], [-0.94, 0.5], [-0.85, 0.64]], 0.08, M.plastic, 0, 0.01);
  B.cube(-0.935, 0.45, 0, 0.012, 0.1, 0.16, M.plate);
  B.fender(ru, rr, rr + 0.03, 0.09, -1.2, 0.2, M.plastic);
  // swing arm, two shocks, foot pegs
  B.swingarm([-0.14, 0.3], ru, rr, M.frame);
  B.shocks([-0.54, rr + 0.03], [-0.48, 0.66], M.chrome, 0.12);
  for (const s of [-1, 1]) B.cube(-0.02, 0.26, s * 0.17, 0.04, 0.025, 0.1, M.frame);
  B.jig();
  return { g: B.g, battery: V(-0.22, 0.6, biz ? 0.17 : 0.14) };
}

/** Merge the meshes of a model into one mesh per material (a few draw calls per motorcycle). */
function bake(g: THREE.Group) {
  g.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  g.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    let geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
    if (geo.index) geo = geo.toNonIndexed();
    geo.clearGroups();
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    const mat = m.material as THREE.Material;
    (byMat.get(mat) ?? byMat.set(mat, []).get(mat)!).push(geo);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of byMat) {
    const merged = new THREE.Mesh(BufferGeometryUtils.mergeBufferGeometries(geos)!, mat);
    if ((mat as THREE.MeshStandardMaterial).transparent) merged.renderOrder = 1;
    out.add(merged);
    geos.forEach(x => x.dispose());
  }
  return out;
}

/** Factory: one baked template per model, cloned for each motorcycle on the line. */
export function createMotoFactory(font: string) {
  const M = motoMaterials();
  const build: Record<MotoKind, () => { g: THREE.Group; battery: THREE.Vector3 }> = {
    cg160: () => cg160(M, font),
    bros160: () => bros160(M, font),
    biz125: () => cub(M, font, true),
    pop110i: () => cub(M, font, false),
  };
  const templates = new Map<MotoKind, { g: THREE.Group; battery: THREE.Vector3 }>();
  return (kind: MotoKind) => {
    let t = templates.get(kind);
    if (!t) { const raw = build[kind](); t = { g: bake(raw.g), battery: raw.battery }; templates.set(kind, t); }
    return { g: t.g.clone(), battery: t.battery.clone(), kind };
  };
}
export type MotoView = ReturnType<ReturnType<typeof createMotoFactory>>;
