// Robot cage study (NR-12, preliminary): how far each mesh wall must be from the robot base, and the floor drawing that
// shows it. Terms (ISO 10218-2):
//  - maximum (restricted) space without limits: the robot's reach to the flange + the tool with the part;
//  - operating space: what the cycle really uses (measured in the simulation);
//  - a space limited by a certified safety function (KUKA SafeOperation, UR safety planes): the operating space plus a
//    margin for the stopping distance (provisional until the robot's stopping data is known).
// A person who can stand between the robot and a wall needs 0.5 m (ISO 13854, whole body): a mesh wall is far enough
// when it is at the radius of the space + 0.5 m from the base. Machine faces that close a side of the cage are not
// moved. The final word belongs to the risk assessment, by a qualified professional.
import * as THREE from 'three';
import { createLabels } from './labels';

/** Cage walls in the floor plan (scene x to the east, z to the south): west and east x, north and south z. */
export interface CageRect { xw: number; xe: number; zn: number; zs: number }
export type CageSide = keyof CageRect;
export const CAGE_SIDES: readonly CageSide[] = ['xw', 'xe', 'zn', 'zs'];
/** Minimum gap for the whole body (ISO 13854). */
export const BODY_GAP = 0.5;
/** Provisional margin of a safety-limited space over the operating space (stopping distance, until measured). */
export const STOP_MARGIN = 0.1;

export interface Point2 { x: number; z: number }

/** Distance from the base axis to each wall (inside the cage: positive). */
export function wallDistances(c: CageRect, base: Point2): Record<CageSide, number> {
  return { xw: base.x - c.xw, xe: c.xe - base.x, zn: base.z - c.zn, zs: c.zs - base.z };
}

/** Width (x), depth (z) and floor area of a cage. */
export function cageSize(c: CageRect) {
  const w = c.xe - c.xw, d = c.zs - c.zn;
  return { w, d, area: w * d };
}

/** Cage with no software limit: every wall not in `fixed` at least `radius + gap` from the base (walls already farther
 *  stay where they are; machine faces in `fixed` never move). */
export function cageWithoutLimits(c: CageRect, base: Point2, radius: number, fixed: readonly CageSide[] = [], gap = BODY_GAP): CageRect {
  const d = radius + gap, keep = (s: CageSide) => fixed.includes(s);
  return {
    xw: keep('xw') ? c.xw : Math.min(c.xw, base.x - d),
    xe: keep('xe') ? c.xe : Math.max(c.xe, base.x + d),
    zn: keep('zn') ? c.zn : Math.min(c.zn, base.z - d),
    zs: keep('zs') ? c.zs : Math.max(c.zs, base.z + d),
  };
}

/** Smallest gap between a circle of `radius` round the base and the mesh walls (sides not in `fixed`). */
export function meshGap(c: CageRect, base: Point2, radius: number, fixed: readonly CageSide[] = []) {
  const d = wallDistances(c, base);
  return Math.min(...CAGE_SIDES.filter(s => !fixed.includes(s)).map(s => d[s] - radius));
}

const _v = new THREE.Vector3();
/** Largest horizontal distance from the base axis to a corner of any drawn part under `root` (the arm with its tool and
 *  the part it holds): a slightly conservative measure of the space the robot uses. */
export function partsRadius(root: THREE.Object3D, base: Point2) {
  let r = 0;
  root.updateMatrixWorld(true);
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox!;
    for (let k = 0; k < 8; k++) {
      _v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(m.matrixWorld);
      r = Math.max(r, Math.hypot(_v.x - base.x, _v.z - base.z));
    }
  });
  return r;
}

/** Everything the study needs for one robot in one cell. */
export interface CageStudy {
  base: Point2;
  /** Reach to the flange, tool with the part (m). */
  reach: number; tool: number;
  /** Radii: operating space (measured), safety-limited space, maximum space (reach + tool). */
  used: number; limited: number; restricted: number;
  /** Walls of the layout as drawn today, and the cage with no software limit. */
  now: CageRect; noLimits: CageRect;
  /** Sides closed by machine faces (the robot works into them; they never move). */
  fixed: CageSide[];
}

export function cageStudy(o: { base: Point2; reach: number; tool: number; used: number; now: CageRect; fixed?: CageSide[] }): CageStudy {
  const fixed = o.fixed ?? [], restricted = o.reach + o.tool;
  return { ...o, fixed, limited: o.used + STOP_MARGIN, restricted, noLimits: cageWithoutLimits(o.now, o.base, restricted, fixed) };
}

/** Metres in Portuguese: 1.5 → "1,50 m". */
export const metres = (x: number, d = 2) => `${x.toFixed(d).replace('.', ',')} m`;

const COLOURS = { used: 0x2b7de9, limited: 0x16a34a, restricted: 0xf59e0b, required: 0xdc2626, dim: 0x1f2937 };

/**
 * Floor drawing of a cage study, off until switched on: rings for the operating, limited and maximum spaces, the walls a
 * cage with no software limit needs (dashed red, when the cage shown is smaller), and the distance from the base to
 * each mesh wall. `cage` is the cage built in the scene.
 */
export function createSafetyOverlay(scene: THREE.Scene, font: string, st: CageStudy, cage: CageRect, opts: { labelAngle?: number } = {}) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const Y = 0.012, W = 0.035;
  const mat = (c: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const flat = (geo: THREE.BufferGeometry, c: number) => {
    const m = new THREE.Mesh(geo, mat(c));
    m.rotation.x = -Math.PI / 2;
    m.position.set(st.base.x, Y, st.base.z);
    m.renderOrder = 5;
    group.add(m);
    return m;
  };
  /** Ring round the base: solid, or dashed (`dash` m of line every 2 × `dash`). */
  const ring = (r: number, c: number, dash = 0) => {
    if (!dash) { flat(new THREE.RingGeometry(r - W / 2, r + W / 2, 128), c); return; }
    const n = Math.max(8, Math.round((2 * Math.PI * r) / (2 * dash))), step = (2 * Math.PI) / n;
    for (let i = 0; i < n; i++) flat(new THREE.RingGeometry(r - W / 2, r + W / 2, 6, 1, i * step, step / 2), c);
  };
  /** Flat line on the floor from (x0, z0) to (x1, z1); dashed when `dash` > 0. */
  const seg = (x0: number, z0: number, x1: number, z1: number, c: number, dash = 0, w = W) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.01) return;
    const n = dash ? Math.max(1, Math.round(len / (2 * dash))) : 1, piece = dash ? len / n / 2 : len;
    for (let i = 0; i < n; i++) {
      const t = dash ? (i * 2 + 0.5) / (2 * n) : 0.5;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(piece, w), mat(c));
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.atan2(-(z1 - z0), x1 - x0);
      m.position.set(x0 + (x1 - x0) * t, Y, z0 + (z1 - z0) * t);
      m.renderOrder = 5;
      group.add(m);
    }
  };
  ring(st.used, COLOURS.used);
  ring(st.limited, COLOURS.limited, 0.08);
  ring(st.restricted, COLOURS.restricted, 0.12);
  // walls a cage with no software limit needs, where they are beyond the cage shown
  const R = st.noLimits, mesh = CAGE_SIDES.filter(s => !st.fixed.includes(s));
  const short = mesh.filter(s => Math.abs(R[s] - cage[s]) > 0.005);
  if (short.length) {
    const corner = { xw: [[R.xw, R.zn], [R.xw, R.zs]], xe: [[R.xe, R.zn], [R.xe, R.zs]], zn: [[R.xw, R.zn], [R.xe, R.zn]], zs: [[R.xw, R.zs], [R.xe, R.zs]] } as const;
    for (const s of mesh) { const [[a, b], [c, d]] = corner[s]; seg(a, b, c, d, COLOURS.required, 0.15); }
  }
  // base → each mesh wall, with its distance
  const dist = wallDistances(cage, st.base), b = st.base;
  const ends = { xw: [cage.xw, b.z], xe: [cage.xe, b.z], zn: [b.x, cage.zn], zs: [b.x, cage.zs] } as const;
  for (const s of mesh) seg(b.x, b.z, ends[s][0], ends[s][1], COLOURS.dim, 0.05, 0.015);

  // labels (coloured plates): radii along one ray, wall distances near each wall, sizes
  const sets: ReturnType<typeof createLabels>[] = [];
  const plate = (color: string, defs: { lines: string[]; x: number; y: number; z: number }[]) => {
    const l = createLabels(scene, font, { scale: 0.6, color });
    l.build(defs);
    l.setVisible(false);
    sets.push(l);
  };
  const a = opts.labelAngle ?? -Math.PI * 0.75, at = (r: number, y: number) => ({ x: b.x + Math.cos(a) * r, y, z: b.z + Math.sin(a) * r });
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  plate(hex(COLOURS.used), [{ lines: [`Uso no ciclo · ${metres(st.used)}`], ...at(st.used, 0.18) }]);
  plate(hex(COLOURS.limited), [{ lines: [`Limite por software · ${metres(st.limited)}`], ...at(st.limited, 0.42) }]);
  plate('#b45309', [{ lines: [`Alcance máximo + garra · ${metres(st.restricted)}`], ...at(st.restricted, 0.66) }]);
  plate(hex(COLOURS.dim), mesh.map(s => {
    const [x, z] = ends[s], k = 0.35; // a little inside the wall
    const ix = s === 'xw' ? x + k : s === 'xe' ? x - k : (x + b.x) / 2 + 0.3, iz = s === 'zn' ? z + k : s === 'zs' ? z - k : (z + b.z) / 2 + 0.3;
    return { lines: [`Tela a ${metres(dist[s])}`], x: ix, y: 0.3, z: iz };
  }));
  if (short.length) {
    const n = cageSize(R);
    plate(hex(COLOURS.required), [{ lines: [`NR-12 sem limitação · ${metres(n.w)} × ${metres(n.d)}`], x: (R.xw + R.xe) / 2, y: 0.3, z: R.zn - 0.05 }]);
  }
  return {
    group,
    get visible() { return group.visible; },
    setVisible(v: boolean) { group.visible = v; sets.forEach(l => l.setVisible(v)); },
    /** PNG export and reflections: hide or show without changing the choice. */
    showTemporarily(v: boolean) { sets.forEach(l => l.showTemporarily(v && group.visible)); },
  };
}

export type SafetyOverlay = ReturnType<typeof createSafetyOverlay>;
