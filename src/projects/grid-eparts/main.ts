// Grid E-parts · Denso (DNAZ): vertical warehouse (LOGIMAT) for the SMD reels, with two openings (warehouse side
// stores, production side takes out), handheld scan of every reel, vision check and traceability.
//
// URL options: ?bench=20 runs 20 simulated minutes at once (default parameters) and publishes window.__gridBench
// (skips the HDRI).
import * as THREE from 'three';
import { pct } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { DEFAULT_GRID, HVAC_X, INFRA_X, STEPS, createGridCell, meanAccess, ordersPerHour, type GridParams, type Side } from './cell';
import { BOX, KINDS, LAYOUT, LENS, MACHINE, NEED, REEL, TODAY, TRAY, boxesPerTray, capacity, capacityByWeight, coverage, fullTrayKg, reelsPerTray, reelsWithinPayload } from './model';

const page = createPage({ stage: { shadowFrustum: { left: -7, right: 7, top: 9, bottom: -3, near: 1, far: 70 } }, font: FONT, labelScale: 1.05, labelNear: 1.6 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.9;
// no shadows on this page: they darkened the trays and boxes more than they helped
stage.sun.castShadow = false;
stage.renderer.shadowMap.enabled = false;
const benchMin = page.num('bench');
buildRoom(stage.scene, { w: 14, d: 13, x: 0, z: 0, band: 0x5f6b7a, name: 'DNAZ · E-parts · estoque de eletrônicos', font: FONT });
const M = createMaterials();
const cell = createGridCell(stage.scene, M, FONT);
const L = LAYOUT;

// ---------- parameters ----------
const PKEY = 'grid-eparts.params.v3';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
function writeForm(p: GridParams) {
  f('p-speed').value = String(p.liftSpeed); f('p-extract').value = String(p.extractS);
  f('p-pick').value = String(p.pickS); f('p-scan').value = String(p.scanS); f('p-vision').value = String(p.visionS);
  f('p-reels').value = String(p.reels); f('p-target').value = String(p.target);
}
if (!benchMin) {
  try { const s = JSON.parse(localStorage.getItem(PKEY) || 'null'); if (s && typeof s === 'object') Object.assign(cell.params, s, { wrongPick: false, trays: 'ambas' }); } catch { /* defaults */ }
}
writeForm(cell.params);
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_GRID, p = cell.params;
  p.liftSpeed = v('p-speed', d.liftSpeed, 0.3, 3); p.extractS = v('p-extract', d.extractS, 2, 20);
  p.pickS = v('p-pick', d.pickS, 2, 60); p.scanS = v('p-scan', d.scanS, 0.5, 20); p.visionS = v('p-vision', d.visionS, 0.5, 10);
  p.reels = Math.round(v('p-reels', d.reels, 1, 10)); p.target = Math.round(v('p-target', d.target, 1, 400));
  writeForm(p);
  try { const { wrongPick: _w, trays: _t, ...keep } = p; localStorage.setItem(PKEY, JSON.stringify(keep)); } catch { /* not saved */ }
  cell.resetStats();
  $('p-status').textContent = 'Aplicado. Indicadores zerados.';
});
// trays the orders call: KB-02 only, KB-04 only or both
const trayBtns = (['pequenas', 'grandes', 'ambas'] as const).map(k => ({ k, b: $(`b-trays-${k}`) }));
const showTrays = () => trayBtns.forEach(({ k, b }) => b.setAttribute('aria-pressed', String(cell.params.trays === k)));
trayBtns.forEach(({ k, b }) => { b.onclick = () => { cell.params.trays = k; showTrays(); }; });
showTrays();
const wrongBtn = $('b-wrong');
wrongBtn.onclick = () => { cell.params.wrongPick = !cell.params.wrongPick; wrongBtn.setAttribute('aria-pressed', String(cell.params.wrongPick)); };
let cut = false;
cell.setCutaway(cut);
const cutBtn = $('b-cut');
cutBtn.onclick = () => { cut = !cut; cell.setCutaway(cut); cutBtn.setAttribute('aria-pressed', String(cut)); };

// ---------- cameras: field of view and the camera screen (as on the CV-X of the test) ----------
let fov = false;
const fovBtn = $('b-fov');
fovBtn.onclick = () => { fov = !fov; cell.setCameraFields(fov && !camFollow); fovBtn.setAttribute('aria-pressed', String(fov)); };
const pipCam = new THREE.PerspectiveCamera(LENS.vfov, Math.tan((LENS.hfov * Math.PI) / 360) / Math.tan((LENS.vfov * Math.PI) / 360), 0.03, 20);
const pipEl = $('pip'), pipCap = $('pip-cap'), roiBox = $('pip-box'), stageEl = $('stage');
const PIP = { x: 12, y: 12, w: 0, h: 0 };
let pipOn = false, pipSide: Side = 1, inPip = false, capText = '';
const pipBtn = $('b-pip');
pipBtn.onclick = () => { pipOn = !pipOn; pipEl.hidden = !pipOn; pipBtn.setAttribute('aria-pressed', String(pipOn)); };
const sizeV = new THREE.Vector2();
/** After the main view: the camera image in the lower left corner of the same canvas (not on the PNG shots). */
stage.scene.onAfterRender = (r, _s, c) => {
  if (!pipOn || inPip || c !== stage.camera || r.getRenderTarget()) return;
  const cv = r.domElement, pr = r.getPixelRatio();
  if (Math.abs(cv.width - Math.round(cv.clientWidth * pr)) > 2) return; // a PNG shot renders at its own size
  const w = stageEl.clientWidth < 700 ? 176 : 336, h = Math.round(w / pipCam.aspect);
  if (w !== PIP.w) {
    PIP.w = w; PIP.h = h;
    pipEl.style.width = `${w}px`; pipEl.style.height = `${h}px`;
  }
  inPip = true;
  const cam = cell.camera(pipSide);
  pipCam.position.copy(cam.pos);
  pipCam.up.copy(cam.up);
  pipCam.lookAt(cam.target);
  pipCam.updateMatrixWorld();
  const labelsOn = page.labels.visible, mirror = stage.mirror.visible;
  if (labelsOn) page.labels.setVisible(false);
  stage.mirror.visible = false;
  if (fov && !camFollow) cell.setCameraFields(false); // the real camera does not see the drawn fields
  // the main pass may end on a transparent material with depth writes off: the clear would then keep its depth
  r.state.buffers.depth.setMask(true);
  r.state.buffers.color.setMask(true);
  r.setScissorTest(true);
  r.setScissor(PIP.x, PIP.y, w, h);
  r.setViewport(PIP.x, PIP.y, w, h);
  r.render(stage.scene, pipCam);
  r.setScissorTest(false);
  r.getSize(sizeV);
  r.setViewport(0, 0, sizeV.x, sizeV.y);
  if (labelsOn) page.labels.setVisible(true);
  stage.mirror.visible = mirror;
  if (fov && !camFollow) cell.setCameraFields(true);
  inPip = false;
  // the region the camera checks: the opening of the box of the order, red while it looks for the hand, green when it matches
  const ndc = cam.roi ? cam.roi.corners.map(p => p.clone().project(pipCam)) : [];
  if (cam.roi && ndc.every(p => p.z < 1)) {
    roiBox.setAttribute('points', ndc.map(p => `${(((p.x + 1) / 2) * w).toFixed(1)},${(((1 - p.y) / 2) * h).toFixed(1)}`).join(' '));
    roiBox.setAttribute('stroke', `#${cam.roi.color.toString(16).padStart(6, '0')}`);
  } else roiBox.removeAttribute('points');
  // as the operator sees it: on the front the operator's right is +x, on the rear it is -x
  const right = cam.sx * pipSide > 0;
  const text = `Câmera ${right ? 'direita' : 'esquerda'} · ${pipSide > 0 ? 'lado armazém' : 'lado linha'} · olha a metade ${right ? 'esquerda' : 'direita'} · ZLKC 8 mm`;
  if (text !== capText) pipCap.textContent = capText = text;
};

// ---------- panel ----------
const n0 = (x: number) => num(x, 0);
const flowBody = $<HTMLTableSectionElement>('flow-rows');
const flowRows = STEPS.map(s => { const tr = flowBody.insertRow(); tr.insertCell().textContent = s.label; tr.insertCell(); tr.insertCell(); return tr; });
const capBody = $<HTMLTableSectionElement>('cap-rows');
for (const k of KINDS) {
  const tr = capBody.insertRow();
  [`${REEL[k].label} · ${L.trays[k]} bandejas`, n0(capacity(L, k)), n0(NEED[k]), pct(coverage(L, k))].forEach(t => { tr.insertCell().textContent = t; });
}
const desc = (k: 'small' | 'large') => `${boxesPerTray(L, k)} caixas ${BOX[k].name} de ${L.perBox[k]} carretéis ${REEL[k].label} = ${n0(reelsPerTray(L, k))} por bandeja`;
$('cap-note').textContent = `80% das bandejas só com caixas pequenas (${desc('small')}), 20% só com caixas grandes (${desc('large')}). Caixas medidas nas da Denso: KB-02 280 × 235 × 95 mm e KB-04 473 × 280 × 175 mm, azul-claro. Base do LOGIMAT ${num(MACHINE.w, 2)} × ${num(MACHINE.d, 2)} m (≈ ${n0(MACHINE.w * MACHINE.d)} m²), contra ${n0(TODAY.area)} m² do estoque de hoje.`;
const wBody = $<HTMLTableSectionElement>('w-rows');
for (const k of KINDS) {
  const tr = wBody.insertRow(), kg = fullTrayKg(L, k);
  [`Caixas ${BOX[k].name}`, `${n0(kg)} kg`, `${TRAY.maxKg} kg`].forEach(t => { tr.insertCell().textContent = t; });
  if (kg > TRAY.maxKg) tr.className = 'over';
}
const over = KINDS.filter(k => fullTrayKg(L, k) > TRAY.maxKg);
$('w-note').textContent = over.length
  ? `Ponto em aberto: com ${num(REEL.large.kg, 1)} kg por carretel ${REEL.large.label} (planilha de dimensionamento), a bandeja de caixas ${BOX.large.name} cheia passa do limite; dentro dos ${TRAY.maxKg} kg cabem ${n0(reelsWithinPayload(L, 'large'))} carretéis por bandeja (${n0(capacityByWeight(L, 'large'))} no total). Carretel ${REEL.small.label}: ${num(REEL.small.kg, 1)} kg.`
  : `Todas as bandejas cheias ficam dentro dos ${TRAY.maxKg} kg.`;
const useBody = $<HTMLTableSectionElement>('use-rows');
const useRows = ['Elevador e extrator', 'Operador · armazém', 'Operador · linha', 'Visão'].map(n => { const tr = useBody.insertRow(); tr.insertCell().textContent = n; tr.insertCell(); return tr; });
const logList = $<HTMLUListElement>('log');
let dashT = 0;

function panel() {
  const s = cell.stats, p = cell.params, oph = ordersPerHour(s), acc = meanAccess(s);
  $('k-oph').textContent = oph ? num(oph, 0) : '—';
  $('k-access').textContent = acc == null ? '—' : `${num(acc, 0)} s`;
  $('k-reels').textContent = String(s.reels);
  $('k-orders').textContent = String(s.orders);
  ([1, -1] as Side[]).forEach((side, c) => {
    const st = cell.stations[side], o = st.order;
    const at = o && st.state !== 'new' ? STEPS.findIndex(x => x.id === o.step) : -1;
    flowRows.forEach((tr, i) => { const td = tr.cells[c + 1]; td.className = i < at ? 'done' : i === at ? 'now' : ''; td.textContent = i < at ? '✓' : i === at ? '●' : ''; });
    $(c === 0 ? 'flow-a' : 'flow-l').textContent = o && st.state !== 'new' ? `#${o.id} · B${cell.trays[o.tray].name}` : '—';
  });
  $('k-scans').textContent = String(s.scans);
  $('k-checks').textContent = String(s.checks);
  $('k-ng').textContent = String(s.ng);
  const T = Math.max(1, s.t);
  [s.liftT / T, s.side[1].opT / T, s.side[-1].opT / T, s.visionT / T].forEach((u, i) => { useRows[i].cells[1].textContent = pct(u); useRows[i].cells[1].appendChild(bar(u)); });
  const pf = oph ? Math.min(1, oph / p.target) : null, q = s.checks ? (s.checks - s.ng) / s.checks : null;
  $('o-pf').textContent = pf == null ? '—' : pct(pf);
  $('o-q').textContent = q == null ? '—' : pct(q);
  $('o-oee').textContent = pf == null || q == null ? '—' : pct(pf * q);
  logList.replaceChildren(...cell.log.map(l => { const li = document.createElement('li'); li.textContent = l.text; if (!l.ok) li.className = 'ng'; return li; }));
  const now = performance.now();
  if (now - dashT > 1000) { dashT = now; cell.drawDash(); }
}

// ---------- start ----------
const H = MACHINE.h, FZ = MACHINE.d / 2;
const LABELS: LabelDef[] = [
  { lines: ['LOGIMAT · 7,95 m · 52 bandejas'], x: 0, y: H + 0.75, z: 0 },
  { lines: ['Elevador e extrator'], x: 2.0, y: 4.6, z: 0 },
  { lines: ['Abastecimento · lado do armazém'], x: -1.0, y: 0.5, z: FZ + 0.25 },
  { lines: ['Retirada · lado da linha SMD'], x: 1.0, y: 0.5, z: -FZ - 0.25 },
  { lines: ['Visão: 2 câmeras cruzadas por abertura'], x: -1.0, y: 2.45, z: FZ + 0.2 },
  { lines: ['Painel Grid E-parts'], x: -3.9, y: 2.15, z: FZ + 1.15 },
  { lines: ['Nobreak 30 kVA · baterias · transformador'], x: INFRA_X, y: 1.65, z: 0.2 },
  { lines: ['Painel elétrico · CLP e visão'], x: INFRA_X, y: 2.2, z: -1.8 },
  { lines: ['Climatização · temperatura e umidade'], x: HVAC_X, y: 2.55, z: -1.3 },
];
for (let i = 0; i < 30 * 20; i++) cell.step(1 / 30); // 20 s: the first trays are already on their way when the page opens
cell.resetStats();

/** Views that follow the operator's eyes; the view definition is refreshed whenever one is chosen. */
const EYES: Record<string, Side> = { 'olho-armazem': 1, 'olho-linha': -1 };
let follow: Side | null = null;
/** Views through the vision camera of a side: the one that checks the box of the order, with the lens of the datasheet. */
const CAMS: Record<string, Side> = { 'cam-armazem': 1, 'cam-linha': -1 };
let camFollow: Side | null = null;
type V3 = [number, number, number];
const views: Record<string, { pos: V3; target: V3 }> = {
  geral: { pos: [7.8, 6.2, 10.5], target: [0, 3.2, 0.3] },
  armazem: { pos: [1.6, 2.3, 5.6], target: [0, 1.1, 1.6] },
  linha: { pos: [-1.6, 2.3, -5.6], target: [0, 1.1, -1.6] },
  'olho-armazem': { pos: [0, 1.62, 2.7], target: [0, 1, 0.8] },
  'olho-linha': { pos: [0, 1.62, -2.7], target: [0, 1, -0.8] },
  'cam-armazem': { pos: [0, 1.8, 1.6], target: [-1, 1, 1.6] },
  'cam-linha': { pos: [0, 1.8, -1.6], target: [-1, 1, -1.6] },
  elevador: { pos: [8.5, 4.4, 1.2], target: [0, 3.6, 0] },
  infra: { pos: [10.8, 3.6, 6.8], target: [4.2, 0.9, -0.2] },
};
/** The orbit target sits just in front of the eye, so dragging the mouse turns the head instead of circling the machine.
 *  Left alone, the eye looks where the operator is working (cart, QR code, box); after a drag it is free for a while. */
const LOOK = 0.12, FREE_S = 4, HOLD_S = 1.5;
/** Steepest look down (sine of the angle below the horizon, about 50°). */
const MAX_DOWN = Math.sin((50 * Math.PI) / 180);
/** Entering the view: the eye starts facing the machine (the tray at the opening), then follows the work. */
const eyeLook = (side: Side) => { const pos = cell.eye(side).pos; return { pos, target: cell.ahead(side).sub(pos).setLength(LOOK).add(pos) }; };
const setCamView = (name: string) => { const c = cell.camera(CAMS[name]); views[name].pos = [c.pos.x, c.pos.y, c.pos.z]; views[name].target = [c.target.x, c.target.y, c.target.z]; };
const setEyeView = (name: string) => { const e = eyeLook(EYES[name]); views[name].pos = [e.pos.x, e.pos.y, e.pos.z]; views[name].target = [e.target.x, e.target.y, e.target.z]; };
const orbit = { min: stage.controls.minDistance, maxPolar: stage.controls.maxPolarAngle, speed: stage.controls.rotateSpeed, fov: stage.camera.fov };
/** First-person mode: no zoom or pan, the head can look up as well; back to the normal orbit on the other views. */
const setLookAround = (on: boolean) => {
  stage.controls.enableZoom = stage.controls.enablePan = !on;
  stage.controls.minDistance = on ? 0.01 : orbit.min;
  stage.controls.maxPolarAngle = on ? Math.PI * 0.97 : orbit.maxPolar;
  stage.controls.rotateSpeed = on ? 0.35 : orbit.speed; // a head turn, not a walk around the machine
  stage.camera.fov = on ? 70 : orbit.fov; // wide like the eye, so the hands show at the bottom of the view
  stage.camera.updateProjectionMatrix();
};
/** Through a vision camera: fixed, no orbit, the vertical angle of the lens. */
const setCameraLook = (on: boolean) => {
  stage.controls.enableRotate = !on;
  if (on) { stage.controls.enableZoom = stage.controls.enablePan = false; stage.camera.fov = LENS.vfov; stage.camera.updateProjectionMatrix(); }
};
let dragging = false, freeUntil = 0, settle = 0;
stage.controls.addEventListener('start', () => { dragging = true; });
stage.controls.addEventListener('end', () => { dragging = false; freeUntil = performance.now() + FREE_S * 1000; });
const gazeDir = new THREE.Vector3(), wantDir = new THREE.Vector3();
let lastT = performance.now();
page.start({
  first: 'geral',
  views,
  tour: { positions: [[8, 6, 10], [9, 4.5, 1.5], [2, 2.3, 5.6], [-8, 3.5, 0], [-2, 2.3, -5.6], [7, 6, -8]], targets: [[0, 3, 0.3], [0, 3.6, 0], [0, 1, 1.6], [0, 2.5, 0], [0, 1, -1.6], [0, 3.5, 0]], seconds: 60 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => {
    cell.andons.update(performance.now() / 1000);
    cell.firstPerson(follow);
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    if (camFollow && now > settle) {
      // fixed camera; it switches to the other one of the side when the box of the order is in the other half
      const c = cell.camera(camFollow);
      stage.camera.position.copy(c.pos);
      stage.controls.target.copy(c.target);
    }
    if (follow && now > settle) {
      // the eye rides on the operator's head; it turns to the work unless the mouse has it
      const e = cell.eye(follow);
      gazeDir.copy(stage.controls.target).sub(stage.camera.position).normalize();
      if (!dragging && now > freeUntil) {
        wantDir.copy(e.target).sub(e.pos).normalize();
        // never steeper than MAX_DOWN below the horizon: the eye looks at the work, not at the floor
        if (wantDir.y < -MAX_DOWN) { const h = Math.hypot(wantDir.x, wantDir.z) || 1, k = Math.sqrt(1 - MAX_DOWN * MAX_DOWN) / h; wantDir.set(wantDir.x * k, -MAX_DOWN, wantDir.z * k); }
        gazeDir.lerp(wantDir, 1 - Math.exp(-dt * 4)).normalize();
      }
      stage.camera.position.copy(e.pos);
      stage.controls.target.copy(e.pos).addScaledVector(gazeDir, LOOK);
    }
  },
  onView: name => {
    if (name in EYES) setEyeView(name);
    if (name in CAMS) setCamView(name);
    camFollow = name in CAMS ? CAMS[name] : null;
    cell.setCameraFields(fov && !camFollow); // the drawn fields would start at the eye
    pipSide = name === 'linha' || name === 'olho-linha' || name === 'cam-linha' ? -1 : 1; // the camera screen shows the side being watched
    follow = name in EYES ? EYES[name] : null;
    settle = performance.now() + 950; // let the camera fly to the eye first
    freeUntil = settle + HOLD_S * 1000; // then a moment facing the machine before following the work
    setLookAround(follow !== null);
    setCameraLook(camFollow !== null);
    page.labels.setVisible(!(name in EYES) && !(name in CAMS) && ($('b-labels').getAttribute('aria-pressed') !== 'false'));
  },
  panel,
  shotName: (w, h) => `grid-eparts-${w}x${h}.png`,
});

declare global { interface Window { __grid: unknown; __gridBench?: { minutes: number; orders: number; reels: number; scans: number; checks: number; ng: number; access: number; ms: number } } }
window.__grid = { cell, stage, panel };
(window as unknown as { __capa: () => void }).__capa = () => { page.labels.setVisible(false); cell.setCutaway(true); stage.camera.position.set(9.2, 5.4, 11.6); stage.controls.target.set(0.6, 3.3, 0.4); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats;
  window.__gridBench = { minutes: benchMin, orders: s.orders, reels: s.reels, scans: s.scans, checks: s.checks, ng: s.ng, access: Math.round(meanAccess(s) ?? 0), ms: Math.round(performance.now() - t0) };
} else {
  useHDRI(stage.renderer, stage.scene, `${import.meta.env.BASE_URL}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
