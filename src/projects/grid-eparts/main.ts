// Grid E-parts · Denso (DNAZ): vertical warehouse (LOGIMAT) for the SMD reels, with vision check and traceability.
//
// URL options: ?bench=20 runs 20 simulated minutes at once (default parameters) and publishes window.__gridBench
// (skips the HDRI).
import { pct } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { DEFAULT_GRID, HVAC_X, INFRA_X, STEPS, createGridCell, ordersPerHour, type GridParams } from './cell';
import { MACHINE, NEED, PROPOSTA_1, TODAY, TRAY, capacity, capacityByWeight, coverage, fullTrayKg, reelsPerTray, reelsWithinPayload, type Kind } from './model';

const page = createPage({ stage: { shadowFrustum: { left: -7, right: 7, top: 9, bottom: -3, near: 1, far: 70 } }, font: FONT, labelScale: 1.05, labelNear: 1.6 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.9;
const benchMin = page.num('bench');
buildRoom(stage.scene, { w: 14, d: 11, x: 0, z: 0.6, band: 0x5f6b7a, name: 'DNAZ · E-parts · estoque de eletrônicos', font: FONT });
const M = createMaterials();
const cell = createGridCell(stage.scene, M, FONT);
const L = PROPOSTA_1;

// ---------- parameters ----------
const PKEY = 'grid-eparts.params.v1';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
function writeForm(p: GridParams) {
  f('p-speed').value = String(p.liftSpeed); f('p-extract').value = String(p.extractS);
  f('p-pick').value = String(p.pickS); f('p-vision').value = String(p.visionS);
  f('p-reels').value = String(p.reels); f('p-store').value = String(Math.round(p.storeShare * 100)); f('p-target').value = String(p.target);
}
if (!benchMin) {
  try { const s = JSON.parse(localStorage.getItem(PKEY) || 'null'); if (s && typeof s === 'object') Object.assign(cell.params, s, { wrongPick: false }); } catch { /* defaults */ }
}
writeForm(cell.params);
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_GRID, p = cell.params;
  p.liftSpeed = v('p-speed', d.liftSpeed, 0.3, 3); p.extractS = v('p-extract', d.extractS, 2, 20);
  p.pickS = v('p-pick', d.pickS, 2, 60); p.visionS = v('p-vision', d.visionS, 0.5, 10);
  p.reels = Math.round(v('p-reels', d.reels, 1, 10)); p.storeShare = v('p-store', d.storeShare * 100, 0, 100) / 100;
  p.target = Math.round(v('p-target', d.target, 1, 300));
  writeForm(p);
  try { const { wrongPick: _w, ...keep } = p; localStorage.setItem(PKEY, JSON.stringify(keep)); } catch { /* not saved */ }
  cell.resetStats();
  $('p-status').textContent = 'Aplicado. Indicadores zerados.';
});
const wrongBtn = $('b-wrong');
wrongBtn.onclick = () => { cell.params.wrongPick = !cell.params.wrongPick; wrongBtn.setAttribute('aria-pressed', String(cell.params.wrongPick)); };
let cut = true;
const cutBtn = $('b-cut');
cutBtn.onclick = () => { cut = !cut; cell.setCutaway(cut); cutBtn.setAttribute('aria-pressed', String(cut)); };

// ---------- panel ----------
const flow = $<HTMLOListElement>('flow');
const flowItems = STEPS.map(s => { const li = document.createElement('li'); li.textContent = s.label; flow.appendChild(li); return li; });
const capBody = $<HTMLTableSectionElement>('cap-rows');
const row = (cells: string[], cls = '') => { const tr = capBody.insertRow(); if (cls) tr.className = cls; cells.forEach(c => { tr.insertCell().textContent = c; }); };
const n0 = (x: number) => num(x, 0);
(['small', 'large'] as Kind[]).forEach(k => row([k === 'small' ? 'Rolos P (Ø177)' : 'Rolos G (Ø330–380)', n0(capacity(L, k)), n0(NEED[k]), pct(coverage(L, k))]));
row(['Hoje · 130 prateleiras', n0(TODAY.small + TODAY.large), '', '']);
$('cap-note').textContent = `Proposta 1 (colmeias): ${L.trays.small} bandejas de rolos pequenos com ${n0(reelsPerTray(L, 'small'))} rolos cada e ${L.trays.large} de grandes com ${n0(reelsPerTray(L, 'large'))}. Área do LOGIMAT ≈ ${n0(MACHINE.w * MACHINE.d)} m², contra ${n0(TODAY.area)} m² do estoque de hoje. Os rolos grandes que não cabem seguem fora da máquina.`;
const wBody = $<HTMLTableSectionElement>('w-rows');
(['small', 'large'] as Kind[]).forEach(k => {
  const tr = wBody.insertRow(), kg = fullTrayKg(L, k);
  [k === 'small' ? 'Bandeja de rolos P' : 'Bandeja de rolos G', `${n0(kg)} kg`, `${TRAY.maxKg} kg`].forEach(t => { tr.insertCell().textContent = t; });
  if (kg > TRAY.maxKg) tr.className = 'over';
});
$('w-note').textContent = `Ponto em aberto do estudo de peso: com ${num(L.reelKg.small, 1)} kg por rolo pequeno, a bandeja cheia passa do limite. Dentro dos ${TRAY.maxKg} kg cabem ${n0(reelsWithinPayload(L, 'small'))} rolos P por bandeja, ou ${n0(capacityByWeight(L, 'small'))} no total (${pct(capacityByWeight(L, 'small') / NEED.small)} da necessidade).`;
const useBody = $<HTMLTableSectionElement>('use-rows');
const useRows = ['Elevador e extrator', 'Operador na abertura', 'Visão (4 câmeras)'].map(n => { const tr = useBody.insertRow(); tr.insertCell().textContent = n; tr.insertCell(); return tr; });
const logList = $<HTMLUListElement>('log');
let dashT = 0;

function panel() {
  const s = cell.stats, p = cell.params, oph = ordersPerHour(s);
  $('k-oph').textContent = oph ? num(oph, 0) : '—';
  $('k-access').textContent = s.accessN ? `${num(s.accessSum / s.accessN, 0)} s` : '—';
  $('k-reels').textContent = String(s.reels);
  $('k-orders').textContent = String(s.orders);
  const o = cell.order, at = o ? STEPS.findIndex(x => x.id === o.step) : -1;
  flowItems.forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'now' : ''; });
  $('flow-head').textContent = o ? `Ordem #${o.id} · ${o.type === 'retirada' ? 'retirada para a linha SMD' : 'abastecimento'} · ${cell.trays[o.tray].name}` : '—';
  $('k-checks').textContent = String(s.checks);
  $('k-ng').textContent = String(s.ng);
  const T = Math.max(1, s.t);
  [s.liftT / T, s.opT / T, s.visionT / T].forEach((u, i) => { useRows[i].cells[1].textContent = pct(u); useRows[i].cells[1].appendChild(bar(u)); });
  const av = 1, pf = oph ? Math.min(1, oph / p.target) : null, q = s.checks ? (s.checks - s.ng) / s.checks : null;
  $('o-pf').textContent = pf == null ? '—' : pct(pf);
  $('o-q').textContent = q == null ? '—' : pct(q);
  $('o-oee').textContent = pf == null || q == null ? '—' : pct(av * pf * q);
  logList.replaceChildren(...cell.log.map(l => { const li = document.createElement('li'); li.textContent = l.text; if (!l.ok) li.className = 'ng'; return li; }));
  const now = performance.now();
  if (now - dashT > 1000) { dashT = now; cell.drawDash(); }
}

// ---------- start ----------
const H = MACHINE.h, FZ = MACHINE.d / 2;
const LABELS: LabelDef[] = [
  { lines: ['LOGIMAT · 7,95 m · 52 bandejas'], x: 0, y: H + 0.75, z: 0.4 },
  { lines: ['Elevador e extrator'], x: 2.0, y: 4.6, z: 0 },
  { lines: ['Coluna traseira'], x: 1.2, y: 6.6, z: -1.4 },
  { lines: ['Coluna da frente'], x: 1.2, y: 6.6, z: 1.4 },
  { lines: ['Abertura de acesso · Logibar'], x: -1.2, y: 0.55, z: FZ + 0.2 },
  { lines: ['4 câmeras · conferência (E-PART 2)'], x: -0.5, y: 2.35, z: FZ + 0.35 },
  { lines: ['Terminal WAMAS'], x: 2.45, y: 1.95, z: FZ + 0.5 },
  { lines: ['Painel E-PART 2'], x: -3.9, y: 2.15, z: FZ + 1.15 },
  { lines: ['Nobreak 30 kVA · baterias · transformador'], x: INFRA_X, y: 1.65, z: 0.2 },
  { lines: ['Painel elétrico · CLP e visão'], x: INFRA_X, y: 2.2, z: -1.8 },
  { lines: ['Climatização · temperatura e umidade'], x: HVAC_X, y: 2.55, z: -1.3 },
];
for (let i = 0; i < 30 * 20; i++) cell.step(1 / 30); // 20 s: the first tray is already on its way when the page opens
cell.resetStats();
page.start({
  first: 'geral',
  views: {
    geral: { pos: [7.8, 6.2, 10.5], target: [0, 3.2, 0.6] },
    abertura: { pos: [1.4, 2.2, 5.2], target: [0, 1.0, 1.6] },
    elevador: { pos: [8.5, 4.4, 1.2], target: [0, 3.6, 0] },
    infra: { pos: [10.8, 3.6, 6.8], target: [4.2, 0.9, -0.2] },
    cima: { pos: [0.2, 16, 0.8], target: [0.2, 0, 0.6] },
  },
  tour: { positions: [[8, 6, 10], [9, 4.5, 1.5], [2, 2.3, 5.4], [-5.5, 2.6, 5.4], [-7, 6, -6]], targets: [[0, 3, 0.5], [0, 3.6, 0], [0, 1, 1.6], [-2, 1.2, 2], [0, 3.5, 0]], seconds: 50 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => cell.andons.update(performance.now() / 1000),
  panel,
  shotName: (w, h) => `grid-eparts-${w}x${h}.png`,
});

declare global { interface Window { __grid: unknown; __gridBench?: { minutes: number; orders: number; reels: number; checks: number; ng: number; access: number; ms: number } } }
window.__grid = { cell, stage, panel };
(window as unknown as { __capa: () => void }).__capa = () => { page.labels.setVisible(false); stage.camera.position.set(9.2, 5.4, 11.6); stage.controls.target.set(0.6, 3.3, 0.6); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats;
  window.__gridBench = { minutes: benchMin, orders: s.orders, reels: s.reels, checks: s.checks, ng: s.ng, access: Math.round(s.accessSum / Math.max(1, s.accessN)), ms: Math.round(performance.now() - t0) };
} else {
  useHDRI(stage.renderer, stage.scene, `${import.meta.env.BASE_URL}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
