// HARMAN WCM: one fixed robot loads the AFT boxes, the Laser Mark and the CSL of the FA-03 WCM post (OP4–OP7) and
// hands the modules to the manual packing. Layout from HARMAN's drawing.
//
// No shadows and nothing blinking on this page (user preference). The NR-12 cage can be hidden ("Gaiola").
// URL options: ?robo=ur10e|ur20|kuka picks the robot (KUKA by default); ?bench=20 runs 20 simulated minutes at once (default parameters) and publishes window.__wcmBench
// (skips the original robot meshes and the HDRI).
import { pct } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { cageSize, createSafetyOverlay, meshGap, metres } from '../../sim/safety';
import { useHDRI, useUR10eMeshes } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { createWcmCell, dwg, isCageMode, isRobotId, modulesPerHour, ROBOTS, setIkIters } from './cell';
import { DEFAULT_WCM, OPS_TODAY, aftCapacity, cslCapacity, laserCapacity, type WcmParams } from './logic';

const page = createPage({ stage: { shadowFrustum: { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 60 } }, font: FONT, labelScale: 0.4, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.95;
stage.sun.castShadow = false;
stage.renderer.shadowMap.enabled = false;
const benchMin = page.num('bench');
const M = createMaterials();
const query = new URLSearchParams(location.search), roboParam = query.get('robo'), cageParam = query.get('gaiola');
const cageMode = isCageMode(cageParam) ? cageParam : 'atual';
const DEFAULT_ROBOT = 'kuka'; // KUKA by default; ?robo=ur10e or ?robo=ur20 for the cobots
const robotId = isRobotId(roboParam) ? roboParam : DEFAULT_ROBOT;
const robot = ROBOTS[robotId];
// study only: ?tuck= ?ped= ?safe= ?dip= override the robot's travel settings
const tune = Object.fromEntries((['tuck', 'ped', 'safe', 'dip'] as const).map(k => [k, page.num(k)]).filter(([, x]) => (x as number) > 0));
const cell = createWcmCell(stage.scene, M, FONT, robotId, tune, cageMode);
// room of the layout; deeper to the north when the HMI moves out with a larger cage (no software limit)
const rz0 = Math.min(-2.9, cell.hmi.z - 0.8);
const room = buildRoom(stage.scene, { w: 11.8, d: 3.5 - rz0, x: -2.45, z: (3.5 + rz0) / 2, band: 0x006397, name: 'FA-03 · WCM', font: FONT });

// ---------- parameters ----------
const PKEY = 'harman-wcm.params.v1';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const r1 = (x: number) => String(Math.round(x * 10) / 10);
function writeForm(p: WcmParams) {
  f('p-aft').value = String(p.aftS); f('p-laser').value = r1(p.laserS); f('p-csl').value = r1(p.cslS);
  f('p-fail').value = r1(p.firstFail * 100); f('p-real').value = String(Math.round(p.realShare * 100));
}
if (!benchMin) {
  try {
    const s = JSON.parse(localStorage.getItem(PKEY) || 'null');
    if (s && typeof s === 'object') { Object.assign(cell.params, s); cell.reset(); }
  } catch { /* defaults */ }
}
writeForm(cell.params);
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_WCM, p = cell.params;
  p.aftS = v('p-aft', d.aftS, 5, 900);
  p.laserS = v('p-laser', d.laserS, 1, 300);
  p.cslS = v('p-csl', d.cslS, 1, 300);
  p.firstFail = v('p-fail', d.firstFail * 100, 0, 50) / 100;
  p.realShare = v('p-real', d.realShare * 100, 0, 100) / 100;
  writeForm(p);
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { /* not saved */ }
  cell.reset();
  $('p-status').textContent = 'Aplicado. A célula recomeçou com o AFT em teste e os indicadores zerados.';
});
const roboSel = $<HTMLSelectElement>('p-robo');
roboSel.value = robotId;
roboSel.onchange = () => {
  const u = new URL(location.href);
  if (roboSel.value === DEFAULT_ROBOT) u.searchParams.delete('robo'); else u.searchParams.set('robo', roboSel.value);
  location.assign(u.toString());
};
if (robotId !== 'ur10e') {
  $('robot-note').textContent = robotId === 'kuka'
    ? 'Robô industrial KUKA KR 10 R1440-2 (só dentro da gaiola fechada), medidas e velocidades da ficha da KUKA; forma simplificada.'
    : 'Cobot UR20, medidas e velocidades da ficha da Universal Robots; forma simplificada.';
}
const cageSel = $<HTMLSelectElement>('p-gaiola');
cageSel.value = cageMode;
cageSel.onchange = () => {
  const u = new URL(location.href);
  if (cageSel.value === 'atual') u.searchParams.delete('gaiola'); else u.searchParams.set('gaiola', cageSel.value);
  location.assign(u.toString());
};

// ---------- cage safety: floor drawing (button) and the table in the panel ----------
const st = cell.study;
const safety = createSafetyOverlay(stage.scene, FONT, st, cell.cageRect, { labelAngle: -Math.PI * 0.55 });
const safeBtn = $('b-safety');
safeBtn.onclick = () => { safety.setVisible(!safety.visible); safeBtn.setAttribute('aria-pressed', String(safety.visible)); };
{
  const now = cageSize(st.now), free = cageSize(st.noLimits), m2 = (a: number) => `${num(a, 1)} m²`;
  const sw = robotId === 'kuka' ? 'KUKA SafeOperation (opcional)' : 'Planos de segurança do UR (já vêm no controlador)';
  const rows: [string, string, string][] = [
    ['Gaiola (largura × profundidade)', `${metres(now.w)} × ${metres(now.d)}`, `${metres(free.w)} × ${metres(free.d)}`],
    ['Área', m2(now.area), m2(free.area)],
    ['Espaço do robô considerado', `${metres(st.limited)} (limitado por software)`, `${metres(st.restricted)} (alcance + garra)`],
    ['Menor folga até a tela (mín. 0,50 m)', metres(meshGap(st.now, st.base, st.limited, st.fixed)), metres(meshGap(st.noLimits, st.base, st.restricted, st.fixed))],
    ['O que exige', sw, 'Só a gaiola maior'],
  ];
  const body = $<HTMLTableSectionElement>('safe-rows');
  for (const r of rows) { const tr = body.insertRow(); r.forEach(t => { tr.insertCell().textContent = t; }); }
  const col = cageMode === 'nr12' ? 2 : 1;
  $(cageMode === 'nr12' ? 'safe-col-nr12' : 'safe-col-now').classList.add('on');
  for (const tr of Array.from(body.rows)) tr.cells[col].classList.add('on');
  const cf = cell.conflicts, clash: string[] = [];
  if (cageMode === 'nr12' && cf.infeedRoom < 1.2) clash.push(`a parede oeste fica a ${metres(cf.infeedRoom)} do início da esteira de entrada: o operador do FA02 perde o corredor de 1,20 m para colocar a peça`);
  if (cf.layoutHits) clash.push('a gaiola invade postos vizinhos do layout (botão Layout)');
  $('safe-note').textContent = `${robot.label}: alcance até o flange ${metres(st.reach)} + garra com o módulo ${metres(st.tool)} = ${metres(st.restricted)}. No ciclo, o robô usa no máximo ${metres(st.used)} (medido na simulação). Sem limitação por software, as paredes de tela oeste e norte ficam a ${metres(st.restricted)} + 0,50 m da base; as caixas AFT, o Laser Mark e o CSL fecham as faces leste e sul. A gaiola desenhada é a da coluna destacada.${clash.length ? ` Conflito: ${clash.join('; ')}.` : ''} Estudo preliminar: a conformidade depende da apreciação de riscos, por profissional legalmente habilitado.`;
}
const cageBtn = $('b-cage');
cageBtn.onclick = () => { cell.setCage(!cell.cageOn); cageBtn.setAttribute('aria-pressed', String(cell.cageOn)); };
const layoutBtn = $('b-layout');
layoutBtn.onclick = () => { cell.setLayout(!cell.layoutOn); layoutBtn.setAttribute('aria-pressed', String(cell.layoutOn)); };

// ---------- panel ----------
const capBody = $<HTMLTableSectionElement>('cap-rows');
const capRows = ['AFT · 4 caixas', 'Laser Mark + etiqueta', 'CSL', `Robô ${robotId === 'kuka' ? 'KUKA' : robot.label}`].map(n => { const tr = capBody.insertRow(); tr.insertCell().textContent = n; tr.insertCell(); tr.insertCell(); return tr; });
const traceBody = $<HTMLTableSectionElement>('trace-rows');
$('t-ops-today').textContent = num(OPS_TODAY, 0);
function panel() {
  const s = cell.stats, p = cell.params, mph = modulesPerHour(s), T = Math.max(1, s.t), done = s.ok + s.nok;
  $('k-uph').textContent = mph ? num(mph, 0) : '—';
  $('k-cycle').textContent = mph ? `${num(3600 / mph, 0)} s` : '—';
  $('k-ok').textContent = String(s.ok);
  $('k-nok').textContent = String(s.nok);
  $('t-uph-cell').textContent = mph ? `${num(mph, 0)}/h` : '—';
  const robotPer = done >= 5 ? s.robotT / done : null;
  const caps = [aftCapacity(p, cell.aftSlots.length), laserCapacity(p), cslCapacity(p), robotPer ? 3600 / robotPer : null];
  const uses = [s.aftT / (T * cell.aftSlots.length), s.laserT / T, s.cslT / T, s.robotT / T];
  const known = caps.filter((c): c is number => c != null), lim = Math.min(...known), bn = caps.indexOf(lim);
  capRows.forEach((tr, i) => {
    tr.className = i === bn ? 'bn' : '';
    tr.cells[1].textContent = caps[i] == null ? 'medindo…' : `${num(caps[i]!, 0)}/h`;
    tr.cells[2].textContent = pct(uses[i]); tr.cells[2].appendChild(bar(uses[i]));
  });
  $('cap-note').textContent = robotPer
    ? `O robô gasta ${num(robotPer, 0)} s por módulo (AFT, retestes, Laser, CSL e saída) e fica ocupado ${pct(s.robotT / T)} do tempo. ${bn === 3 ? 'Ele é o gargalo: vale estudar uma garra dupla ou um robô industrial mais rápido.' : `O limite é o ${['AFT', 'Laser', 'CSL'][bn]}.`}`
    : 'A capacidade do robô aparece depois de 5 módulos.';
  $('k-first').textContent = s.firstTests ? pct(s.firstFails / s.firstTests) : '—';
  $('k-retest').textContent = String(s.retests);
  $('k-recov').textContent = String(s.recovered);
  $('k-false').textContent = String(s.falseNok);
  traceBody.replaceChildren(...cell.trace.slice(0, 6).map(r => {
    const tr = document.createElement('tr');
    const td = (text: string, cls: string) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.appendChild(c); };
    const cls = (t: string) => (t === '—' ? '' : t.endsWith('FAIL') ? 'fail' : 'pass');
    td(r.sn.slice(-6), '');
    td(r.a1, cls(r.a1));
    td(r.a2, cls(r.a2));
    td(r.laser, cls(r.laser));
    td(r.csl, cls(r.csl));
    td(r.dest, r.dest === 'OK' ? 'ok' : 'nok');
    return tr;
  }));
}

// ---------- start ----------
const at = (x: number, y: number, h: number) => { const [X, Z] = dwg(x, y); return { x: X, y: h, z: Z }; };
const LABELS: LabelDef[] = [
  { lines: ['AFT · 4 caixas (2 × 2)'], x: 1.6, y: 2.6, z: 0 },
  { lines: ['Laser Mark + etiqueta'], x: 0.45, y: 2.3, z: 1.6 },
  { lines: ['CSL'], x: -0.47, y: 2.1, z: 1.55 },
  { lines: [`${robot.label} fixo · garra paralela`], x: 0, y: 2.0, z: 0 },
  { lines: ['Entrada · operador coloca a peça'], ...at(5.75, 3.7, 1.3) },
  { lines: ['Saída para a embalagem'], ...at(5.6, 2.07, 1.3) },
  { lines: ['Embalagem (manual)'], ...at(3.65, 1.25, 1.4) },
  { lines: ['Caixa NOK (quarentena, com cadeado)'], x: 0.5, y: 1.35, z: -0.82 },
  { lines: ['Gaiola NR-12 · porta com trava e bloqueio'], x: cell.cageRect.xw, y: 2.4, z: -0.15 },
  { lines: ['IHM · rastreabilidade'], x: cell.hmi.x, y: 2.2, z: cell.hmi.z },
];
for (let i = 0; i < 300; i++) cell.step(1 / 30); // 10 s: the cell is already working when the page opens
cell.resetStats();
page.start({
  first: 'celula',
  views: {
    celula: { pos: [-3.8, 4.2, -3.3], target: [-0.2, 0.9, 0.1] },
    aft: { pos: [-0.5, 1.95, -0.45], target: [1.05, 1.2, 0.05] },
    laser: { pos: [-0.3, 2.0, -0.6], target: [0.0, 1.05, 1.05] },
    entrada: { pos: [-3.3, 3.1, -3.3], target: [-1.2, 0.85, -0.7] },
    cima: { pos: [-2.45, 12, 0.31], target: [-2.45, 0, 0.3] },
  },
  tour: { positions: [[-3.8, 4.2, -3.3], [-3.9, 3.4, 2.9], [-0.5, 1.95, -0.45], [-0.3, 2.0, -0.6], [-3.3, 3.1, -3.3]], targets: [[-0.2, 0.9, 0.1], [-0.6, 0.9, 0.3], [1.05, 1.2, 0.05], [0.0, 1.05, 1.05], [-1.2, 0.85, -0.7]], seconds: 50 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => { room.ceiling.visible = stage.camera.position.y < room.h - 0.1; },
  panel,
  shotName: (w, h) => `harman-wcm-${w}x${h}.png`,
});

declare global {
  interface Window {
    __wcm: unknown;
    __wcmBench?: { minutes: number; ok: number; nok: number; retests: number; recovered: number; firstTests: number; robotUse: number; maxIkErr: number; minClear: number; minClearAt: string; ms: number };
  }
}
window.__wcm = { cell, stage, panel, setIkIters, safety };
(window as unknown as { __capa: () => void }).__capa = () => { stage.camera.position.set(-3.4, 3.9, -3.0); stage.controls.target.set(-0.2, 0.95, 0.15); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats;
  window.__wcmBench = {
    minutes: benchMin, ok: s.ok, nok: s.nok, retests: s.retests, recovered: s.recovered, firstTests: s.firstTests, robotUse: Math.round((s.robotT / s.t) * 100) / 100,
    maxIkErr: Math.round(s.maxIkErr * 1e4) / 1e4, minClear: Math.round(s.minClear * 1000) / 1000, minClearAt: s.minClearAt, ms: Math.round(performance.now() - t0),
  };
} else {
  const base = import.meta.env.BASE_URL;
  useUR10eMeshes([cell.arm], `${base}assets/ur10e/`).catch(err => console.warn('UR10e meshes not loaded', err));
  useHDRI(stage.renderer, stage.scene, `${base}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
