// Honda LET · the 3D scene: assembly line 6 with the motorcycles, the overhead oval monorail with its supports and
// energised busbar, the six motorised trolleys with their consoles (guided rods, balancer, LET, Zebra reader),
// the cables to the motorcycles, the set-up station on the return, the panel with its 4-lamp tower, the LET
// charging cabinet and the operators. Positions are driven from outside (setBox, setMoto): the logic lives elsewhere.
import * as THREE from 'three';
import { ribbon, wall } from '../../sim/conveyor';
import { at, box, canvasTex, cyl, cylA, glow, mk, shadowify, std } from '../../sim/kit';
import type { Materials } from '../../sim/materials';
import { Track, arc, line } from '../../sim/track';
import { COLORS, LINE, MOTOS, OVAL, R_CURVE, X_END, Z_RETURN, type MotoKind } from './config';

/** The oval as a track: s = 0 at the start of the advance straight (x = +X_END), running toward −X. */
export function createOval() {
  const z0 = OVAL.zAdvance, zc = z0 - R_CURVE;
  return new Track([
    line(X_END, z0, -X_END, z0),
    arc(-X_END, zc, R_CURVE, Math.PI / 2, (3 * Math.PI) / 2),
    line(-X_END, Z_RETURN, X_END, Z_RETURN),
    arc(X_END, zc, R_CURVE, -Math.PI / 2, Math.PI / 2),
  ], true);
}

const RAIL_H = 0.12, RAIL_W = 0.08;
const RAIL_BOTTOM = OVAL.railY - RAIL_H / 2;
/** Trolley body under the rail and the guide block of the rods under it. */
const TROLLEY_Y = RAIL_BOTTOM - 0.08, GUIDE_Y = RAIL_BOTTOM - 0.2;
const GUIDE_BOTTOM = GUIDE_Y - 0.05;
/** Console height (bottom of the tray to the top plate). */
const CONSOLE_H = 0.5;

function numberTex(n: number, font: string) {
  const [c, g] = mk(128, 128);
  g.fillStyle = '#0f5e2b'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(5, 5, 118, 118);
  g.fillStyle = '#fff'; g.font = `700 88px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  return canvasTex(c);
}

/** Helix along Y (the blue spiral cable of figure C). */
function helix(r: number, h: number, turns: number, mat: THREE.Material) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= turns * 16; i++) { const a = (i / 16) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, (i / (turns * 16)) * h, Math.sin(a) * r)); }
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 24, 0.006, 6, false), mat);
}

/** One motorised trolley with its console. Local +X is the travel direction, +Y up. */
function makeBox(M: Materials, n: number, font: string) {
  const root = new THREE.Group();
  const orange = std(COLORS.moving, 0.05, 0.5), green = std(COLORS.fixed, 0.05, 0.55);
  // trolley: body under the rail, SEW gear motor on one side, current collector toward the busbar (local −Z)
  const trolley = new THREE.Group();
  root.add(trolley);
  trolley.add(at(box(0.44, 0.1, 0.16, orange), 0, TROLLEY_Y, 0));
  for (const x of [-0.15, 0.15]) trolley.add(at(box(0.07, 0.11, 0.12, M.dark), x, RAIL_BOTTOM + 0.02, 0)); // wheel carriers around the rail
  trolley.add(at(cylA(0.05, 0.16, M.alu, 'z', 16), 0.06, TROLLEY_Y, 0.17));
  trolley.add(at(box(0.11, 0.1, 0.1, M.alu), -0.06, TROLLEY_Y, 0.15));
  trolley.add(at(box(0.12, 0.08, 0.05, M.dark), -0.13, TROLLEY_Y + 0.01, 0.12)); // inverter
  trolley.add(at(box(0.05, 0.03, 0.09, M.dark), 0.12, RAIL_BOTTOM + 0.02, -0.08)); // collector arm
  trolley.add(at(box(0.18, 0.1, 0.13, green), 0, GUIDE_Y, 0)); // guide block of the rods
  const plate = new THREE.MeshBasicMaterial({ map: numberTex(n, font) });
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.09), plate); p.position.set(0, TROLLEY_Y, s * 0.081); if (s < 0) p.rotation.y = Math.PI; trolley.add(p); }

  // console: moves up and down on two guided rods (igus bushings, item 22)
  const consoleG = new THREE.Group();
  consoleG.rotation.y = Math.PI; // front (balancer, reader, LET screen) toward the operators on the advance straight
  root.add(consoleG);
  const rodMat = M.alu;
  const rods = [-0.07, 0.07].map(x => { const r = at(cyl(0.012, 0.012, 1, rodMat, 10), x, 0, 0); root.add(r); return r; });
  // transparent polycarbonate tray with the LET equipment
  const poly = new THREE.MeshStandardMaterial({ color: 0xdfeefa, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0, depthWrite: false });
  consoleG.add(at(box(0.42, 0.14, 0.26, poly), 0, 0.07, 0));
  consoleG.add(at(box(0.43, 0.012, 0.27, M.aluDark), 0, 0.006, 0));
  consoleG.add(at(box(0.22, 0.08, 0.15, M.black), 0.02, 0.055, 0));
  const screen = std(0x29c46a, 0, 0.4, { emissive: 0x29c46a, emissiveIntensity: 0.6 });
  consoleG.add(at(box(0.08, 0.04, 0.005, screen), 0.04, 0.07, 0.077));
  // frame: two profiles, top plate, back plate
  for (const x of [-0.15, 0.15]) consoleG.add(at(box(0.03, 0.36, 0.03, M.alu), x, 0.32, -0.06));
  consoleG.add(at(box(0.36, 0.04, 0.14, M.alu), 0, CONSOLE_H - 0.02, -0.02));
  consoleG.add(at(box(0.27, 0.3, 0.012, M.dark), 0, 0.32, -0.075));
  // yellow balancer and the blue spiral cable
  const bal = std(0xf2c230, 0.15, 0.4);
  consoleG.add(at(cylA(0.085, 0.06, bal, 'z', 24), 0.03, 0.33, -0.03));
  consoleG.add(at(cylA(0.03, 0.065, M.dark, 'z', 12), 0.03, 0.33, -0.03));
  const spiral = helix(0.025, 0.3, 9, std(0x1e78d8, 0, 0.5));
  spiral.position.set(-0.19, 0.16, 0.02);
  consoleG.add(spiral);
  // side arms where the cables rest (figure C)
  for (const s of [-1, 1]) {
    consoleG.add(at(box(0.3, 0.025, 0.03, M.aluDark), s * 0.32, 0.4, -0.04));
    consoleG.add(at(box(0.02, 0.06, 0.05, M.aluDark), s * 0.46, 0.42, -0.04));
  }
  // Zebra DS3678 reader in its holder (red and black)
  consoleG.add(at(box(0.05, 0.12, 0.06, M.dark), -0.24, 0.12, 0.12));
  const reader = new THREE.Group();
  reader.position.set(-0.24, 0.17, 0.12);
  reader.add(at(box(0.045, 0.1, 0.045, std(0xc0202a, 0.1, 0.45)), 0, 0, 0));
  reader.add(at(box(0.05, 0.05, 0.07, M.black), 0, 0.06, 0.01));
  consoleG.add(reader);
  // status lamp of the console (luminoso de início e fim do processo, item 37)
  const lampMat = std(0x22c55e, 0, 0.3, { emissive: 0x22c55e, emissiveIntensity: 0.2 });
  consoleG.add(at(cyl(0.02, 0.02, 0.03, lampMat, 12), 0.13, CONSOLE_H + 0.015, 0.03));
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.08), plate); p.position.set(0.1, 0.32, s * 0.132); if (s < 0) p.rotation.y = Math.PI; consoleG.add(p); }
  shadowify(root);

  /** Console lift above its working height (0 = working height of item 40). */
  function setLift(lift: number) {
    const bottom = OVAL.consoleBottom + lift;
    consoleG.position.y = bottom;
    const top = bottom + CONSOLE_H, len = Math.max(0.01, GUIDE_BOTTOM - top + 0.06);
    rods.forEach(r => { r.scale.y = len; r.position.y = top + len / 2 - 0.03; });
  }
  setLift(0);
  /** Where the cables leave the console (below the balancer), in the box's frame. */
  const cableOut = new THREE.Vector3(0.03, 0.24, 0.05);
  return { root, consoleG, setLift, lampMat, reader, cableOut };
}
export type BoxView = ReturnType<typeof makeBox>;

/** Generic motorcycle (front toward local −X), standing on its jig. Not any real model. */
function makeMoto(M: Materials, kind: MotoKind) {
  const spec = MOTOS.find(m => m.id === kind)!;
  const g = new THREE.Group();
  const R = spec.wheel, wb = spec.wheelbase, fx = -wb / 2, rx = wb / 2;
  const paint = std(spec.color, 0.35, 0.3), chrome = std(0xe6e9ec, 0.95, 0.15), frame = std(0x222428, 0.4, 0.5);
  const tire = std(0x151515, 0, 0.85);
  const wheels: THREE.Group[] = [];
  for (const x of [fx, rx]) {
    const w = new THREE.Group();
    w.position.set(x, R, 0);
    w.add(new THREE.Mesh(new THREE.TorusGeometry(R - 0.045, 0.045, 10, 28), tire));
    w.add(cylA(R - 0.085, 0.03, M.aluDark, 'z', 20));
    w.add(cylA(0.05, 0.1, M.alu, 'z', 12));
    g.add(w);
    wheels.push(w);
  }
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
    const d = new THREE.Vector3().subVectors(b, a), m = cyl(r, r, d.length(), mat, 10);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    g.add(m);
    return m;
  };
  const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
  const head = V(fx + 0.2, 0.95 + (R - 0.3));
  // fork, handlebar, headlight
  for (const z of [-0.07, 0.07]) tube(V(fx, R, z), V(head.x, head.y, z), 0.022, kind === 'classic' ? chrome : M.alu);
  tube(V(head.x + 0.04, head.y + 0.1, -0.36), V(head.x + 0.04, head.y + 0.1, 0.36), 0.013, frame);
  for (const z of [-0.33, 0.33]) g.add(at(cylA(0.018, 0.1, M.black, 'z', 8), head.x + 0.04, head.y + 0.1, z));
  g.add(at(kind === 'classic' ? cylA(0.08, 0.07, chrome, 'x', 18) : box(0.08, 0.12, 0.16, paint), head.x - 0.08, head.y - 0.02, 0));
  // front fender (high on the trail bike)
  g.add(at(box(0.36, 0.025, 0.12, paint), fx, kind === 'trail' ? head.y - 0.1 : R * 2 + 0.03, 0));
  // frame, engine, exhaust, swing arm
  tube(head, V(0.05, 0.42), 0.025, frame);
  tube(V(head.x, head.y - 0.03), V(rx - 0.25, 0.78), 0.022, frame);
  g.add(at(box(0.34, 0.28, 0.26, std(0x8d939a, 0.7, 0.35)), -0.02, 0.4, 0));
  for (let i = 0; i < 4; i++) g.add(at(box(0.16, 0.012, 0.22, M.aluDark), -0.16, 0.5 + i * 0.03, 0));
  tube(V(-0.12, 0.33, 0.12), V(rx + 0.08, 0.36, 0.16), 0.035, chrome);
  for (const z of [-0.1, 0.1]) tube(V(0.1, 0.38, z), V(rx, R, z), 0.02, frame);
  for (const z of [-0.12, 0.12]) tube(V(rx - 0.05, R + 0.02, z), V(rx - 0.2, 0.82, z), 0.02, kind === 'classic' ? chrome : std(0xc0392b, 0.3, 0.4)); // shocks
  // tank, seat, side covers, tail and rear fender
  const tank = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 14), paint);
  tank.scale.set(1.25, 0.65, 0.75);
  tank.position.set(-0.16 + fx * 0.1, 0.86 + (R - 0.3), 0);
  g.add(tank);
  g.add(at(box(0.62, 0.07, 0.24, M.black), 0.27, 0.86 + (R - 0.3), 0));
  g.add(at(box(0.3, 0.16, 0.25, paint), 0.22, 0.72, 0));
  g.add(at(box(0.3, 0.06, 0.16, paint), rx - 0.12, 0.84, 0));
  g.add(at(box(0.32, 0.025, 0.13, paint), rx + 0.02, R * 2 + 0.03, 0));
  g.add(at(box(0.05, 0.04, 0.1, std(0xd02020, 0, 0.4, { emissive: 0x801010 })), rx + 0.18, 0.86, 0));
  // jig on the slat conveyor (the motorcycle stands on it)
  g.add(at(box(0.5, 0.12, 0.3, std(0x3b3f46, 0.4, 0.5)), -0.02, 0.06 + 0.0, 0));
  shadowify(g);
  /** Where the 12 V clamps go: the battery under the seat, on the operators' side (+Z). */
  const battery = V(0.2, 0.68, 0.13);
  return { g, wheels, spec, battery };
}
export type MotoView = ReturnType<typeof makeMoto>;

/** Standing operator in a light grey uniform with a green cap (figure A); arms swing from the shoulders. */
function makeOperator(M: Materials) {
  const g = new THREE.Group();
  const coat = std(0xd5d9de, 0.05, 0.75), skin = std(0xc99a7a, 0, 0.7), cap = std(0x2f8a3c, 0.05, 0.6), pants = std(0x9aa1aa, 0, 0.8);
  for (const s of [-1, 1]) g.add(at(cyl(0.065, 0.06, 0.82, pants, 10), s * 0.09, 0.41, 0));
  g.add(at(cyl(0.19, 0.17, 0.66, coat, 14), 0, 1.15, 0));
  g.add(at(cyl(0.055, 0.06, 0.08, skin, 10), 0, 1.52, 0));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), skin), 0, 1.64, 0));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), cap), 0, 1.67, 0));
  g.add(at(box(0.16, 0.02, 0.1, cap), 0, 1.68, 0.12));
  for (const s of [-1, 1]) g.add(at(box(0.11, 0.05, 0.22, M.black), s * 0.09, 0.025, 0.04));
  const arms = [-1, 1].map(s => {
    const sh = new THREE.Group();
    sh.position.set(s * 0.22, 1.42, 0);
    g.add(sh);
    sh.add(at(cyl(0.05, 0.045, 0.5, coat, 10), 0, -0.25, 0));
    sh.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), skin), 0, -0.53, 0));
    sh.rotation.x = -0.3;
    return sh;
  });
  shadowify(g);
  return { g, arms };
}
export type OperatorView = ReturnType<typeof makeOperator>;

/** 4-lamp tower of the MDE (items 41–44), top to bottom: green (ligado), amber (manual/set-up), red (falha), white (automático). */
function makeTower(parent: THREE.Object3D, M: Materials, x: number, y: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  g.add(at(cyl(0.025, 0.025, 0.3, M.alu, 8), 0, 0.15, 0));
  const colors = [0x22c55e, 0xf59e0b, 0xef4444, 0xf4f6f8];
  const lamps = colors.map((c, i) => {
    const mat = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, transparent: true, opacity: 0.92, roughness: 0.3 });
    const m = at(cyl(0.07, 0.07, 0.11, mat, 16), 0, 0.82 - i * 0.12, 0);
    g.add(m);
    const gl = glow(c, 0.7);
    gl.position.copy(m.position);
    gl.visible = false;
    g.add(gl);
    return { mat, gl };
  });
  g.add(at(cyl(0.075, 0.075, 0.04, M.dark, 16), 0, 0.9, 0));
  const buzzMat = std(0x2a2d33, 0.3, 0.5, { emissive: 0xffb020, emissiveIntensity: 0 });
  g.add(at(cyl(0.06, 0.06, 0.08, buzzMat, 16), 0, 0.34, 0)); // buzzer (sinal sonoro, item 36)
  const buzzGlow = glow(0xffb020, 0.6);
  buzzGlow.position.set(0, 0.34, 0);
  buzzGlow.visible = false;
  g.add(buzzGlow);
  /** on: [green, amber, red, white]; buzz: the buzzer sounding (drawn as a pulsing glow). */
  const set = (on: boolean[], buzz = false) => {
    lamps.forEach((l, i) => { l.mat.emissiveIntensity = on[i] ? 2.2 : 0.05; l.gl.visible = on[i]; });
    buzzMat.emissiveIntensity = buzz ? 1.5 : 0;
    buzzGlow.visible = buzz;
  };
  return { g, set };
}

export function createLetCell(scene: THREE.Scene, M: Materials, font: string) {
  const oval = createOval();
  const fixed = std(COLORS.fixed, 0.05, 0.55);
  const guard = std(COLORS.guard, 0.02, 0.5);
  const statics = new THREE.Group();
  scene.add(statics);

  // ---------- assembly line: slat conveyor along X ----------
  const lineTrack = new Track([line(LINE.x0, 0, LINE.x1, 0)], false);
  const [sc, sg] = mk(128, 64);
  sg.fillStyle = '#3f8a4f'; sg.fillRect(0, 0, 128, 64);
  sg.fillStyle = '#2d6b3b'; for (let x = 0; x < 128; x += 32) sg.fillRect(x, 0, 4, 64);
  sg.fillStyle = '#c9a227'; sg.fillRect(0, 0, 128, 4); sg.fillRect(0, 60, 128, 4);
  const slatTex = canvasTex(sc);
  slatTex.wrapS = THREE.RepeatWrapping;
  const slat = new THREE.Mesh(ribbon(lineTrack, LINE.width, LINE.top, { tile: 0.5 }), new THREE.MeshStandardMaterial({ map: slatTex, roughness: 0.6, metalness: 0.2 }));
  slat.receiveShadow = true;
  statics.add(slat);
  const len = LINE.x0 - LINE.x1, cx = (LINE.x0 + LINE.x1) / 2;
  for (const s of [-1, 1]) {
    statics.add(at(box(len, LINE.top - 0.04, 0.06, fixed), cx, (LINE.top - 0.04) / 2, s * (LINE.width / 2 + 0.03)));
    statics.add(at(box(len, 0.04, 0.12, guard), cx, LINE.top - 0.01, s * (LINE.width / 2 + 0.06)));
  }
  // walkway marks on both sides and the useful travel of the consoles painted on the floor
  const floorMark = (w: number, d: number, x: number, z: number, color: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.016, z); m.userData.noShadow = true; statics.add(m);
  };
  for (const z of [1.75, -1.65]) floorMark(len, 0.08, cx, z, 0xf2cf1d);

  // ---------- overhead oval: rail, busbar, supports ----------
  const railMat = std(COLORS.fixed, 0.05, 0.5);
  railMat.side = THREE.DoubleSide;
  for (const y of [RAIL_BOTTOM, OVAL.railY + RAIL_H / 2]) statics.add(new THREE.Mesh(ribbon(oval, RAIL_W, y, { step: 0.05 }), railMat));
  for (const o of [-RAIL_W / 2, RAIL_W / 2]) statics.add(new THREE.Mesh(wall(oval, o, RAIL_BOTTOM, OVAL.railY + RAIL_H / 2, 0.05), railMat));
  // energised busbar (Conductix-type cover) on the outer side of the rail (local −Z of the trolleys)
  const busMat = std(0xf2c230, 0.02, 0.55);
  busMat.side = THREE.DoubleSide;
  statics.add(new THREE.Mesh(wall(oval, -0.075, OVAL.railY - 0.05, OVAL.railY + 0.03, 0.05), busMat));
  statics.add(new THREE.Mesh(ribbon(oval, 0.03, OVAL.railY + 0.03, { offset: -0.062, step: 0.05 }), busMat));
  // supports: columns on the far side, cantilever beams over the line, hangers down to the rail
  const beamY = 3.6, colZ = -1.35, hangTop = beamY - 0.06;
  const colXs = [-X_END, -X_END / 3, X_END / 3, X_END];
  for (const x of colXs) {
    statics.add(at(box(0.15, beamY + 0.06, 0.15, fixed), x, (beamY + 0.06) / 2, colZ));
    statics.add(at(box(0.35, 0.02, 0.35, M.aluDark), x, 0.01, colZ));
    statics.add(at(box(0.12, 0.12, OVAL.zAdvance + 0.25 - colZ, fixed), x, beamY, (OVAL.zAdvance + 0.25 + colZ) / 2));
    for (const z of [OVAL.zAdvance, Z_RETURN]) statics.add(at(cyl(0.018, 0.018, hangTop - (OVAL.railY + RAIL_H / 2), M.alu, 8), x, (hangTop + OVAL.railY + RAIL_H / 2) / 2, z));
  }
  // the two curve ends hang from short beams at the apex
  for (const s of [-1, 1]) {
    const x = s * (X_END + R_CURVE), zc = OVAL.zAdvance - R_CURVE;
    statics.add(at(box(R_CURVE + 0.12, 0.1, 0.1, fixed), s * (X_END + R_CURVE / 2), beamY, zc));
    statics.add(at(cyl(0.018, 0.018, hangTop - (OVAL.railY + RAIL_H / 2), M.alu, 8), x, (hangTop + OVAL.railY + RAIL_H / 2) / 2, zc));
    statics.add(at(box(0.1, 0.1, Z_RETURN - colZ + 0.0, fixed), s * X_END, beamY, (Z_RETURN + colZ) / 2));
  }

  // ---------- sensors on the rail: start, warning (buzzer) and end of the useful travel (LS) ----------
  const sensor = (s: number, color: number) => {
    const p = oval.at(s), m = at(box(0.06, 0.05, 0.05, std(color, 0.2, 0.4)), p.x, OVAL.railY + RAIL_H / 2 + 0.03, p.z + 0.06);
    statics.add(m);
    return m;
  };

  // ---------- set-up station on the return (figure B): drop section with guards ----------
  const setupX = -X_END + 1.0;
  const setup = new THREE.Group();
  setup.position.set(setupX, 0, Z_RETURN);
  statics.add(setup);
  setup.add(at(box(0.9, 0.14, 0.2, guard), 0, OVAL.railY + 0.16, 0)); // drop-section frame
  for (const x of [-0.45, 0.45]) setup.add(at(box(0.04, 0.3, 0.04, guard), x, OVAL.railY - 0.02, 0));
  setup.add(at(box(0.9, 0.006, 0.9, new THREE.MeshBasicMaterial({ color: 0xf2cf1d })), 0, 0.017, -0.3));
  // maintenance cart with a spare console
  setup.add(at(box(0.7, 0.04, 0.45, M.aluDark), 0, 0.85, -0.75));
  setup.add(at(box(0.7, 0.04, 0.45, M.aluDark), 0, 0.25, -0.75));
  for (const [x, z] of [[-0.32, -0.55], [0.32, -0.55], [-0.32, -0.95], [0.32, -0.95]]) setup.add(at(cyl(0.015, 0.015, 0.85, M.alu, 8), x, 0.43, z));

  // ---------- panel with the 4-lamp tower and the LET charging cabinet ----------
  const panelX = X_END + 1.6, panelZ = 2.05;
  const panel = new THREE.Group();
  panel.position.set(panelX, 0, panelZ);
  statics.add(panel); // front (local −Z) toward the line and the operators
  const panelMat = std(COLORS.panel, 0.05, 0.5);
  panel.add(at(box(0.8, 1.8, 0.4, panelMat), 0, 1.0, 0));
  panel.add(at(box(0.8, 0.1, 0.4, M.dark), 0, 0.05, 0));
  const [hc, hg] = mk(256, 160);
  hg.fillStyle = '#0d1b2a'; hg.fillRect(0, 0, 256, 160);
  hg.fillStyle = '#29c46a'; hg.font = `700 26px ${font}`; hg.fillText('LET · LINHA 6', 16, 38);
  hg.fillStyle = '#cfe3f5'; hg.font = `600 20px ${font}`; ['Boxes 6/6', 'Modo AUTOMÁTICO', 'Esteira sincronizada'].forEach((t, i) => hg.fillText(t, 16, 74 + i * 28));
  panel.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.17), new THREE.MeshBasicMaterial({ map: canvasTex(hc) })), 0, 1.45, -0.202));
  panel.children[panel.children.length - 1].rotation.y = Math.PI;
  [0x22c55e, 0xef4444, 0xf2f2f2, 0xf59e0b, 0x1e78d8, 0x22c55e].forEach((c, i) => panel.add(at(cylA(0.022, 0.03, std(c, 0.1, 0.4), 'z', 12), -0.15 + (i % 3) * 0.15, 1.15 - Math.floor(i / 3) * 0.12, -0.21)));
  panel.add(at(cylA(0.045, 0.04, std(0xd62020, 0.1, 0.4), 'z', 18), 0, 0.85, -0.22)); // emergency
  panel.add(at(cylA(0.075, 0.01, std(0xf2cf1d, 0, 0.5), 'z', 24), 0, 0.85, -0.2));
  const tower = makeTower(panel, M, 0.3, 1.9, 0);
  tower.set([true, false, false, true]);
  // charging cabinet of the LET (Honda's scope, item 9): 1500 × 1600 × 500, two sliding glass doors, shelves
  const cab = new THREE.Group();
  cab.position.set(X_END + 2.6, 0, -2.4);
  statics.add(cab);
  const cabMat = std(COLORS.cabinet, 0.1, 0.55);
  cab.add(at(box(1.6, 0.1, 0.5, M.dark), 0, 0.05, 0));
  cab.add(at(box(1.5, 1.6, 0.05, cabMat), 0, 0.9, -0.225));
  for (const x of [-0.75, 0.75]) cab.add(at(box(0.04, 1.6, 0.5, cabMat), x, 0.9, 0));
  cab.add(at(box(1.54, 0.04, 0.5, cabMat), 0, 1.72, 0));
  for (let i = 0; i < 4; i++) {
    const y = 0.25 + i * 0.38;
    cab.add(at(box(1.46, 0.02, 0.46, cabMat), 0, y, 0));
    for (let k = 0; k < 4; k++) cab.add(at(box(0.2, 0.08, 0.14, M.black), -0.54 + k * 0.36, y + 0.05, 0.02));
  }
  const glass = new THREE.MeshStandardMaterial({ color: 0xcfe6f2, transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false });
  cab.add(at(box(0.8, 1.6, 0.012, glass), -0.34, 0.9, 0.24));
  cab.add(at(box(0.8, 1.6, 0.012, glass), 0.34, 0.9, 0.225));

  shadowify(statics);

  // ---------- moving parts ----------
  const boxes = Array.from({ length: OVAL.boxes }, (_, i) => { const b = makeBox(M, i + 1, font); scene.add(b.root); return b; });
  /** Put box i at distance s along the oval with its console `lift` above the working height. */
  function setBox(i: number, s: number, lift: number) {
    const p = oval.at(s), b = boxes[i];
    b.root.position.set(p.x, 0, p.z);
    b.root.rotation.y = -p.h;
    b.setLift(lift);
  }
  const motos: MotoView[] = [];
  const motoRoot = new THREE.Group();
  scene.add(motoRoot);
  const kinds = MOTOS.map(m => m.id);
  /** Motorcycles on the line are drawn from a pool (one more than fits on the conveyor, a multiple of the 3 kinds). */
  const POOL = 12;
  for (let i = 0; i < POOL; i++) { const m = makeMoto(M, kinds[i % kinds.length]); m.g.visible = false; motoRoot.add(m.g); motos.push(m); }
  const moto = (n: number) => motos[((n % POOL) + POOL) % POOL];
  /** Half length of each motorcycle with its jig along the line (x), measured once. */
  const halfLen = motos.map(m => { const bb = new THREE.Box3().setFromObject(m.g); return Math.max(bb.max.x, -bb.min.x); });
  /** Motorcycle n (any integer) at x on the conveyor; shown only when it is all on the conveyor. */
  function setMoto(n: number, x: number) {
    const i = ((n % POOL) + POOL) % POOL, m = motos[i];
    m.g.position.set(x, LINE.top, 0);
    m.g.visible = x + halfLen[i] <= LINE.x0 && x - halfLen[i] >= LINE.x1;
  }
  const hideMotos = () => motos.forEach(m => (m.g.visible = false));
  /** Scroll the slats with the line (distance travelled in metres). */
  const setLinePos = (d: number) => { slatTex.offset.x = d / 0.5; };

  // cables from a console to a motorcycle's battery (two: LET and 12 V clamps)
  const cableMats = [std(0x1b1b1b, 0, 0.6), std(0x8a8f96, 0, 0.6)];
  const cables = boxes.map(() => cableMats.map(m => { const c = new THREE.Mesh(new THREE.BufferGeometry(), m); c.visible = false; scene.add(c); return c; }));
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  /** Show box i's cables down to motorcycle n, or hide them (n = null). */
  function setCable(i: number, n: number | null) {
    const pair = cables[i];
    if (n === null) { pair.forEach(c => (c.visible = false)); return; }
    const b = boxes[i], m = moto(n);
    b.consoleG.updateWorldMatrix(true, false);
    m.g.updateWorldMatrix(true, false);
    pair.forEach((c, k) => {
      va.copy(b.cableOut).setZ(b.cableOut.z + k * 0.04);
      b.consoleG.localToWorld(va);
      vb.copy(m.battery).setX(m.battery.x + k * 0.08);
      m.g.localToWorld(vb);
      // a slack cable: the middle point a little lower and toward the operators
      vc.set((va.x + vb.x) / 2, Math.min(va.y, vb.y) + (va.y - vb.y) * 0.25, (va.z + vb.z) / 2 + 0.12);
      c.geometry.dispose();
      c.geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(va.clone(), vc.clone(), vb.clone()), 16, 0.008, 6, false);
      c.visible = true;
    });
  }

  const operators = Array.from({ length: 3 }, () => { const o = makeOperator(M); o.g.rotation.y = Math.PI; scene.add(o.g); return o; });

  /** A faulty box taken off the rail, standing on the maintenance cart of the set-up station. */
  function setBoxOnCart(i: number) {
    const b = boxes[i];
    b.root.position.set(setupX, 0.85 - OVAL.consoleBottom, Z_RETURN - 0.75);
    b.root.rotation.y = 0;
    b.setLift(0);
  }
  return { oval, boxes, setBox, setBoxOnCart, setMoto, hideMotos, POOL, setCable, setLinePos, operators, tower, sensor, setupX, panelX, panelZ, statics };
}
export type LetCell = ReturnType<typeof createLetCell>;
