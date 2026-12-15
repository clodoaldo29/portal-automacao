// HARMAN Run-in + AFT: one fixed robot serves the two Run-in cabinets and the three AFT testers of the FA-05 post.
//
// No shadows and nothing blinking on this page (requested by the user). The NR-12 cage can be hidden ("Gaiola").
// URL options: ?robo=ur10e|ur20|kuka picks the robot (KUKA by default); ?gaiola=nr12 sizes the cage for the robot with no
// software limit (default: the layout's cage, robot limited by a safety function); ?bench=20 runs 20 simulated minutes at once (default parameters) and publishes window.__aftBench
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
import { ROBOTS, createAftCell, isCageMode, isRobotId, modulesPerHour, setIkIters } from './cell';
import { DEFAULT_AFT, aftCapacity, runinCapacity, type AftParams } from './logic';

const page = createPage({ stage: { shadowFrustum: { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 60 } }, font: FONT, labelScale: 0.4, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.95;
// no shadows on this page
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
const cell = createAftCell(stage.scene, M, FONT, robotId, tune, cageMode);
// room round the cell: the layout's, larger when the cage grows (no software limit)
const R = cell.cageRect, rx0 = Math.min(-4.1, R.xw - 1.3, cell.hmi.x - 1.0), rx1 = Math.max(3.5, R.xe + 1.3);
const rz0 = Math.min(-2.75, R.zn - 1.1), rz1 = Math.max(3.65, cell.beltEnd + 0.45, cell.hmi.z + 0.8);
const room = buildRoom(stage.scene, { w: rx1 - rx0, d: rz1 - rz0, x: (rx0 + rx1) / 2, z: (rz0 + rz1) / 2, band: 0x006397, name: 'FA-05 · RUN-IN + AFT', font: FONT });

// ---------- parameters ----------
const PKEY = 'harman-runin-aft.params.v1';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const r1 = (x: number) => String(Math.round(x * 10) / 10);
function writeForm(p: AftParams) {
  f('p-runin').value = String(p.runinMin); f('p-runin-fail').value = r1(p.runinFail * 100);
  f('p-test').value = String(p.testS); f('p-fail').value = r1(p.firstFail * 100); f('p-real').value = String(Math.round(p.realShare * 100));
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
  const d = DEFAULT_AFT, p = cell.params;
  p.runinMin = v('p-runin', d.runinMin, 1, 600);
  p.runinFail = v('p-runin-fail', d.runinFail * 100, 0, 50) / 100;
  p.testS = v('p-test', d.testS, 5, 600);
  p.firstFail = v('p-fail', d.firstFail * 100, 0, 50) / 100;
  p.realShare = v('p-real', d.realShare * 100, 0, 100) / 100;
  writeForm(p);
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { /* not saved */ }
  cell.reset();
  $('p-status').textContent = 'Aplicado. A célula recomeçou com o Run-in cheio e os indicadores zerados.';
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
const safety = createSafetyOverlay(stage.scene, FONT, st, cell.cageRect, { labelAngle: Math.PI * 0.78 });
const safeBtn = $('b-safety');
safeBtn.onclick = () => { safety.setVisible(!safety.visible); safeBtn.setAttribute('aria-pressed', String(safety.visible)); };
{
  const now = cageSize(st.now), free = cageSize(st.noLimits), m2 = (a: number) => `${num(a, 1)} m²`;
  const sw = robotId === 'kuka' ? 'KUKA SafeOperation (opcional)' : 'Planos de segurança do UR (já vêm no controlador)';
  const rows: [string, string, string][] = [
    ['Gaiola (largura × profundidade)', `${metres(now.w)} × ${metres(now.d)}`, `${metres(free.w)} × ${metres(free.d)}`],
    ['Área', m2(now.area), m2(free.area)],
    ['Espaço do robô considerado', `${metres(st.limited)} (limitado por software)`, `${metres(st.restricted)} (alcance + garra)`],
    ['Menor folga até a tela (mín. 0,50 m)', metres(meshGap(st.now, st.base, st.limited)), metres(meshGap(st.noLimits, st.base, st.restricted))],
    ['O que exige', sw, 'Só a gaiola maior'],
  ];
  const body = $<HTMLTableSectionElement>('safe-rows');
  for (const r of rows) { const tr = body.insertRow(); r.forEach(t => { tr.insertCell().textContent = t; }); }
  const col = cageMode === 'nr12' ? 2 : 1;
  $(cageMode === 'nr12' ? 'safe-col-nr12' : 'safe-col-now').classList.add('on');
  for (const tr of Array.from(body.rows)) tr.cells[col].classList.add('on');
  $('safe-note').textContent = `${robot.label}: alcance até o flange ${metres(st.reach)} + garra com o módulo ${metres(st.tool)} = ${metres(st.restricted)}. No ciclo, o robô usa no máximo ${metres(st.used)} (medido na simulação). Sem limitação por software, cada parede de tela fica a ${metres(st.restricted)} + 0,50 m da base. A gaiola desenhada é a da coluna destacada. Estudo preliminar: a conformidade depende da apreciação de riscos, por profissional legalmente habilitado.`;
}
const cageBtn = $('b-cage');
cageBtn.onclick = () => { cell.setCage(!cell.cageOn); cageBtn.setAttribute('aria-pressed', String(cell.cageOn)); };

// ---------- panel ----------
const capBody = $<HTMLTableSectionElement>('cap-rows');
const capRows = ['Run-in · 20 posições', 'AFT · 6 sockets', `Robô ${robotId === 'kuka' ? 'KUKA' : robot.label}`].map(n => { const tr = capBody.insertRow(); tr.insertCell().textContent = n; tr.insertCell(); tr.insertCell(); return tr; });
const traceBody = $<HTMLTableSectionElement>('trace-rows');
function panel() {
  const s = cell.stats, p = cell.params, mph = modulesPerHour(s), T = Math.max(1, s.t), done = s.ok + s.nok;
  $('k-uph').textContent = mph ? num(mph, 0) : '—';
  $('k-cycle').textContent = mph ? `${num(3600 / mph, 0)} s` : '—';
  $('k-ok').textContent = String(s.ok);
  $('k-nok').textContent = String(s.nok);
  // capacity of each stage: Run-in and AFT in theory, the robot from its measured time per finished module
  const robotPer = done >= 5 ? s.robotT / done : null;
  const caps = [runinCapacity(p, cell.runinSlots.length), aftCapacity(p, cell.aftSlots.length), robotPer ? 3600 / robotPer : null];
  const uses = [s.runinT / (T * cell.runinSlots.length), s.aftT / (T * cell.aftSlots.length), s.robotT / T];
  const known = caps.filter((c): c is number => c != null), lim = Math.min(...known), bn = caps.indexOf(lim);
  capRows.forEach((tr, i) => {
    tr.className = i === bn ? 'bn' : '';
    tr.cells[1].textContent = caps[i] == null ? 'medindo…' : `${num(caps[i]!, 0)}/h`;
    tr.cells[2].textContent = pct(uses[i]); tr.cells[2].appendChild(bar(uses[i]));
  });
  $('cap-note').textContent = robotPer
    ? `O robô gasta ${num(robotPer, 0)} s por módulo (Run-in, AFT, retestes e saída) e fica ocupado ${pct(s.robotT / T)} do tempo. ${bn === 2 ? 'Ele é o gargalo: vale estudar um segundo robô fixo.' : `Um robô fixo basta; o limite é o ${bn === 0 ? 'Run-in' : 'AFT'}.`}`
    : 'A capacidade do robô aparece depois de 5 módulos.';
  $('k-first').textContent = s.firstTests ? pct(s.firstFails / s.firstTests) : '—';
  $('k-retest').textContent = String(s.retests);
  $('k-recov').textContent = String(s.recovered);
  $('k-runin').textContent = String(s.nokRunin);
  $('k-real').textContent = String(s.realNok);
  $('k-false').textContent = String(s.falseNok);
  traceBody.replaceChildren(...cell.trace.slice(0, 6).map(r => {
    const tr = document.createElement('tr');
    const td = (text: string, cls: string) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.appendChild(c); };
    const cls = (t: string) => (t === '—' ? '' : t.endsWith('FAIL') ? 'fail' : 'pass');
    td(r.sn.slice(-6), '');
    td(r.ri.replace(' OK', ''), cls(r.ri));
    td(r.a1, cls(r.a1));
    td(r.a2, cls(r.a2));
    td(r.dest, r.dest === 'OK' ? 'ok' : 'nok');
    return tr;
  }));
}

// ---------- start ----------
const LABELS: LabelDef[] = [
  { lines: ['Run-in R1 · 10 posições'], x: -1.5, y: 2.45, z: 0 },
  { lines: ['Run-in R2 · 10 posições'], x: 1.5, y: 2.45, z: 0 },
  { lines: ['AFT · 3 testadores, 6 sockets'], x: 0, y: 2.25, z: -1.1 },
  { lines: [`${robot.label} fixo · garra paralela`], x: 0, y: 2.0, z: 0.1 },
  { lines: ['Entrada · leitura do serial'], x: -0.22, y: 1.6, z: R.zs + 0.3 },
  { lines: ['Saída OK'], x: 0.22, y: 1.3, z: R.zs + 0.3 },
  { lines: ['Caixa NOK (quarentena, com cadeado)'], x: 0.86, y: 1.3, z: -0.6 },
  { lines: ['Gaiola NR-12 · porta com trava e bloqueio'], x: -1.3, y: 2.5, z: R.zs },
  { lines: ['Corredor de manutenção'], x: -0.75, y: 0.35, z: 0.6 },
  { lines: ['Emergência · acesso · rearme'], x: -1.95, y: 1.75, z: R.zs + 0.15 },
  { lines: ['IHM · rastreabilidade'], x: cell.hmi.x, y: 2.2, z: cell.hmi.z },
];
for (let i = 0; i < 300; i++) cell.step(1 / 30); // 10 s: the cell is already working when the page opens
cell.resetStats();
page.start({
  first: 'celula',
  views: {
    celula: { pos: [3.4, 3.7, 4.6], target: [0, 0.9, 0.2] },
    runin: { pos: [0.55, 2.35, 1.2], target: [-1.05, 1.2, -0.05] },
    aft: { pos: [0.35, 2.45, 1.35], target: [0, 1.05, -0.85] },
    entrada: { pos: [-1.7, 2.2, 3.4], target: [-0.2, 0.9, 0.8] },
    cima: { pos: [0, 8.5, 0.31], target: [0, 0, 0.3] },
  },
  tour: { positions: [[3.6, 3.2, 4.2], [-3.2, 2.6, 2.4], [0.8, 1.9, 0.6], [-0.8, 1.9, 0.6], [3.2, 2.6, -2.8]], targets: [[0, 0.9, 0.2], [-0.4, 0.9, 0.6], [-1.2, 1.15, 0], [1.2, 1.15, 0], [0, 1.1, -0.6]], seconds: 50 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => { room.ceiling.visible = stage.camera.position.y < room.h - 0.1; },
  panel,
  shotName: (w, h) => `harman-runin-aft-${w}x${h}.png`,
});

declare global {
  interface Window {
    __aft: unknown;
    __aftBench?: { minutes: number; ok: number; nok: number; retests: number; recovered: number; firstTests: number; robotUse: number; maxIkErr: number; minClear: number; minClearAt: string; ms: number };
  }
}
window.__aft = { cell, stage, panel, setIkIters, safety };
(window as unknown as { __capa: () => void }).__capa = () => { stage.camera.position.set(3.2, 3.3, 4.0); stage.controls.target.set(0, 0.95, 0.1); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats;
  window.__aftBench = {
    minutes: benchMin, ok: s.ok, nok: s.nok, retests: s.retests, recovered: s.recovered, firstTests: s.firstTests, robotUse: Math.round((s.robotT / s.t) * 100) / 100,
    maxIkErr: Math.round(s.maxIkErr * 1e4) / 1e4, minClear: Math.round(s.minClear * 1000) / 1000, minClearAt: s.minClearAt, ms: Math.round(performance.now() - t0),
  };
} else {
  const base = import.meta.env.BASE_URL;
  useUR10eMeshes([cell.arm], `${base}assets/ur10e/`).catch(err => console.warn('UR10e meshes not loaded', err));
  useHDRI(stage.renderer, stage.scene, `${base}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
