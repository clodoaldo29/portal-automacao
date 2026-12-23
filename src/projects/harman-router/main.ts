// HARMAN Smart Router: ICT + Router cell in a pinwheel, one robot for three pairs (see cell.ts and logic.ts).
//
// The 3D cell and the scenario table run the KUKA KR 20 R3100 (the only catalogue robot that reaches the worst-case
// worst-case layout from a fixed base). ?bench=60 runs 60 simulated minutes at once with the default parameters and publishes
// window.__routerBench (skips the HDRI).
import { pct } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { CAGE, createRouterCell, setIkIters } from './cell';
import {
  CANDIDATES, DEFAULT_PARAMS, FACE_LEN, HALF, LAYOUT, MOTION, PRODUCT_IDS, PRODUCTS, STATION_START, facePoint, farthestPoint, reachVerdict, runScenario, scenarioList,
  type ProductId, type Recipe, type RouterParams,
} from './logic';

const page = createPage({ stage: { shadowFrustum: { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 60 } }, font: FONT, labelScale: 0.45, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.95;
stage.sun.castShadow = false;
stage.renderer.shadowMap.enabled = false;
const benchMin = page.num('bench');
const M = createMaterials();
const cell = createRouterCell(stage.scene, M, FONT, 'kr20');
const room = buildRoom(stage.scene, { w: 11.8, d: 9.8, x: 0, z: -1.0, band: 0x006397, name: 'SMART ROUTER · ICT E ROUTER', font: FONT });

// ---------- parameters ----------
const PKEY = 'harman-router.params.v1';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const r1 = (x: number) => String(Math.round(x * 10) / 10);
const pairSel = [0, 1, 2].map(i => $<HTMLSelectElement>(`p-pair${i}`));
for (const s of pairSel) {
  for (const id of PRODUCT_IDS) s.add(new Option(PRODUCTS[id].name, id));
  s.add(new Option('Desligado', 'off'));
}
function writeForm(p: RouterParams) {
  p.pairs.forEach((r, i) => { pairSel[i].value = r; });
  for (const id of PRODUCT_IDS) f(`p-cut-${id}`).value = String(p.cut[id]);
  f('p-trip').value = String(p.perTrip);
  f('p-fail').value = r1(p.firstFail * 100); f('p-real').value = String(Math.round(p.realShare * 100)); f('p-retests').value = String(p.retests);
}
if (!benchMin) {
  try {
    const s = JSON.parse(localStorage.getItem(PKEY) || 'null');
    if (s && typeof s === 'object') { Object.assign(cell.params, s, { cut: { ...cell.params.cut, ...(s.cut ?? {}) } }); cell.reset(); }
  } catch { /* defaults */ }
}
writeForm(cell.params);
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_PARAMS, p = cell.params;
  p.pairs = pairSel.map(s => s.value as Recipe);
  for (const id of PRODUCT_IDS) p.cut[id] = Math.round(v(`p-cut-${id}`, d.cut[id], 1, 8));
  p.perTrip = Math.round(v('p-trip', d.perTrip, 1, 8));
  p.firstFail = v('p-fail', d.firstFail * 100, 0, 50) / 100;
  p.realShare = v('p-real', d.realShare * 100, 0, 100) / 100;
  p.retests = Math.round(v('p-retests', d.retests, 0, 3));
  writeForm(p);
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { /* not saved */ }
  cell.reset();
  warm();
  scenarios();
  $('p-status').textContent = 'Aplicado. A célula recomeçou e a tabela de cenários foi recalculada.';
});
const cageBtn = $('b-cage');
cageBtn.onclick = () => { cell.setCage(!cell.cageOn); cageBtn.setAttribute('aria-pressed', String(cell.cageOn)); };
const maintBtn = $('b-maint');
maintBtn.onclick = () => {
  cell.setMaintenance(!cell.maintenance);
  maintBtn.setAttribute('aria-pressed', String(cell.maintenance));
  maintBtn.textContent = cell.maintenance ? 'Virar as telas do ICT para fora' : 'Virar as telas do ICT para dentro';
};

// ---------- panel: live ----------
const pairBody = $<HTMLTableSectionElement>('pair-rows');
const pairRows = [0, 1, 2].map(() => { const tr = pairBody.insertRow(); for (let k = 0; k < 5; k++) tr.insertCell(); return tr; });
const traceBody = $<HTMLTableSectionElement>('trace-rows');
function panel() {
  const s = cell.stats, core = cell.core, T = Math.max(1, s.t), on = T > 240;
  let boards = 0, ok = 0, nok = 0;
  const short: string[] = [];
  core.pairs.forEach((p, i) => {
    const b = p.boards - s.mark.boards[i];
    boards += b; ok += b; nok += p.nok - s.mark.nok[i];
    const tr = pairRows[i];
    if (!p.product) { tr.cells[0].innerHTML = `0${i + 1}<small>desligado</small>`; for (let k = 1; k < 5; k++) tr.cells[k].textContent = '—'; tr.cells[1].className = ''; return; }
    const uph = (b / p.product.boards.length / T) * 3600;
    tr.cells[0].innerHTML = `0${i + 1}<small>${p.product.name}</small>`;
    tr.cells[1].textContent = on ? num(uph, 0) : 'medindo…';
    tr.cells[2].textContent = num(p.product.target, 1);
    const iu = (p.ict.runT - s.mark.ict[i]) / T, ru = (p.router.runT - s.mark.router[i]) / T;
    const hasIct = p.product.boards.some(x => x.ict != null);
    tr.cells[3].textContent = hasIct ? pct(iu) : '—'; if (hasIct) tr.cells[3].appendChild(bar(iu));
    tr.cells[4].textContent = pct(ru); tr.cells[4].appendChild(bar(ru));
    tr.cells[1].className = on ? (uph >= p.product.target ? 'met' : 'short') : '';
    if (on && uph < p.product.target) short.push(`par 0${i + 1}`);
  });
  const ru = s.robotT / T;
  $('k-boards').textContent = on ? num((boards / T) * 3600, 0) : '—';
  $('k-robot').textContent = pct(ru);
  $('k-ok').textContent = String(ok);
  $('k-nok').textContent = String(nok);
  $('pair-note').textContent = !on ? 'Os valores por hora aparecem depois de 4 minutos simulados.'
    : `Meta = capacidade da linha na planilha de balanceamento de cada produto. O robô fica ${pct(ru)} do tempo em movimento e ${pct(s.waitT / T)} esperando ao lado de uma máquina. ${ru > 0.85 ? 'Ele é o gargalo: as máquinas esperam por ele.' : short.length ? `Abaixo da meta (${short.join(', ')}): o limite é a máquina do par (um ICT e uma Router por par).` : 'Todos os pares atendem a meta.'}`;
  traceBody.replaceChildren(...core.trace.slice(0, 7).map(r => {
    const tr = document.createElement('tr');
    const td = (text: string, cls = '') => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.appendChild(c); };
    td(r.sn.slice(-6)); td(`0${r.pair + 1}`); td(r.board); td(r.ict, r.ict === '—' ? '' : r.ict.startsWith('PASS') ? 'pass' : 'fail'); td(r.dest, r.dest === 'OK' ? 'ok' : 'nok');
    return tr;
  }));
}

// ---------- panel: scenarios (same robot decisions and moves, without animation) and reach ----------
function scenarios() {
  const body = $<HTMLTableSectionElement>('scen-rows');
  body.replaceChildren();
  const m = MOTION.kr20, groups = ['Um produto num par', 'O mesmo produto em 2 pares', 'O mesmo produto nos 3 pares', 'Dois produtos', 'Três produtos'];
  scenarioList().forEach((sc, k) => {
    if (k % 4 === 0 && k < 12 || k === 12 || k === 18) {
      const g = body.insertRow(); g.className = 'group'; const c = g.insertCell(); c.colSpan = 3; c.textContent = groups[k < 12 ? k / 4 : k === 12 ? 3 : 4];
    }
    const r = runScenario({ ...cell.params, pairs: sc.pairs }, m);
    const tr = body.insertRow();
    tr.insertCell().textContent = sc.label;
    const res = tr.insertCell();
    for (const [id, uph] of Object.entries(r.byProduct) as [ProductId, number][]) {
      const t = PRODUCTS[id].target, sp = document.createElement('span');
      sp.className = uph >= t ? 'met' : 'short';
      sp.textContent = `${PRODUCTS[id].name} ${num(uph, 0)} (${num(t, 0)})`;
      res.appendChild(sp); res.appendChild(document.createElement('br'));
    }
    const rc = tr.insertCell(); rc.textContent = pct(r.robot); if (r.robot > 0.85) rc.className = 'short';
  });
  $('cen-robot').textContent = `(${cell.robot.label}, tempos estimados)`;
  $('scen-note').textContent = `Cada cenário roda 1 hora (depois de 10 minutos de aquecimento) com as mesmas decisões do robô da cena 3D e os tempos de movimento dele, sem animação; falhas, retestes, placas por corte e por viagem dos Parâmetros. Verde: atende a meta da planilha; amarelo: abaixo. Robô acima de 85%: ele é o gargalo.`;
}
{
  const need = farthestPoint(), body = $<HTMLTableSectionElement>('reach-rows');
  for (const c of CANDIDATES) {
    const vd = reachVerdict(c.reach, need.r), tr = body.insertRow();
    tr.insertCell().innerHTML = `${c.name}<small>${c.kind === 'cobot' ? 'cobot' : 'industrial'}, ${num(c.payload, c.payload % 1 ? 1 : 0)} kg${c.sim ? ' · na simulação' : ''}</small>`;
    tr.insertCell().textContent = `${num(c.reach, 2)} m`;
    tr.insertCell().textContent = `${vd.margin >= 0 ? '+' : ''}${num(vd.margin, 2)} m`;
    const s = tr.insertCell(); s.textContent = vd.ok; s.className = vd.ok === 'atende' ? 'met' : vd.ok === 'no limite' ? 'short' : 'no';
  }
  $('reach-note').textContent = `Layout em cata-vento no pior caso das medidas publicadas: cada lado tem ${num(FACE_LEN, 2)} m (esteira, ICT, Router, caixas OK e NOK na vertical), a ${num(HALF, 2)} m do eixo do robô; o loader e o console da Router ficam atrás, no corredor do operador. Ponto mais distante do flange: ${num(need.r, 2)} m do eixo do robô (${need.where}). Alcance do catálogo (KUKA até o centro do punho, UR até o flange), na altura do ombro; folga de 0,15 m para as alturas de trabalho. Com um robô para os três pares, só o KR 20 R3100 atende; ele roda a cena 3D, que confirma cada ponto e a folga de colisão. Um robô menor por par alcançaria cada par sozinho (estudo à parte).`;
}
scenarios();

// ---------- start ----------
const L = LAYOUT;
const LABELS: LabelDef[] = [
  ...[0, 1, 2].flatMap(i => [
    { lines: [`Loader 0${i + 1}`, 'magazine'], ...facePoint(i, STATION_START.feed + L.feed.s, L.feed.d + L.feed.loader.d / 2, 1.6) },
    { lines: [`Esteira 0${i + 1}`], ...facePoint(i, STATION_START.feed + L.feed.s, 0.5, 1.2) },
    { lines: [`ICT 0${i + 1} · Teradyne`], ...facePoint(i, STATION_START.ict + L.ict.s, 0.6, 1.75) },
    { lines: [`Router 0${i + 1} · SCHUNK ${i === 1 ? 'nova' : 'antiga'}`, 'duas bandejas'], ...facePoint(i, STATION_START.router + L.router.body / 2, 1.4, 2.35) },
    { lines: [`NOK 0${i + 1}`], ...facePoint(i, STATION_START.nok + L.nok.w / 2, 0.3, 1.3) },
    { lines: [`OK 0${i + 1}`], ...facePoint(i, STATION_START.box + L.box.w / 2, 0.3, 1.3) },
  ]),
  { lines: [`${cell.robot.label} · garra dupla`], x: 0, y: 2.6, z: 0 },
  { lines: ['Porta da gaiola'], x: 0, y: 2.3, z: CAGE.south },
];
function warm() { for (let i = 0; i < 30 * 30; i++) cell.step(1 / 30); cell.resetStats(); }
warm(); // 30 s: the machines are already working when the page opens
page.start({
  first: 'celula',
  views: {
    celula: { pos: [7.2, 8.2, 8.6], target: [0, 0.6, -1.0] },
    par1: { pos: [1.8, 3.4, 0.8], target: [-2.4, 0.9, -0.2] },
    par2: { pos: [-0.2, 3.4, 1.9], target: [0.2, 0.9, -2.6] },
    par3: { pos: [-1.8, 3.4, -0.8], target: [2.4, 0.9, 0.2] },
    operador: { pos: [5.2, 2.6, -5.3], target: [1.0, 0.9, -3.0] },
    cima: { pos: [0, 14.5, -0.99], target: [0, 0, -1.0] },
  },
  tour: { positions: [[7.2, 8.2, 8.6], [1.8, 3.4, 0.8], [-0.2, 3.4, 1.9], [-1.8, 3.4, -0.8], [5.2, 2.6, -5.3]], targets: [[0, 0.6, -1.0], [-2.4, 0.9, -0.2], [0.2, 0.9, -2.6], [2.4, 0.9, 0.2], [1.0, 0.9, -3.0]], seconds: 50 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => { room.ceiling.visible = stage.camera.position.y < room.h - 0.1; },
  panel,
  shotName: (w, h) => `harman-smart-router-${w}x${h}.png`,
});

declare global {
  interface Window {
    __router: unknown;
    __routerBench?: { minutes: number; boards: number[]; units: number[]; nok: number; robotUse: number; maxIkErr: number; minClear: number; minClearAt: string; accesses: number; zoneBreach: number; qMin: number[]; qMax: number[]; ms: number };
  }
}
window.__router = { cell, stage, panel, setIkIters };
(window as unknown as { __capa: () => void }).__capa = () => { stage.camera.position.set(6.2, 6.8, 7.4); stage.controls.target.set(0, 0.7, -1.0); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats, core = cell.core;
  window.__routerBench = {
    minutes: benchMin,
    boards: core.pairs.map((p, i) => p.boards - s.mark.boards[i]),
    units: core.pairs.map((p, i) => (p.product ? Math.round(((p.boards - s.mark.boards[i]) / p.product.boards.length) * 10) / 10 : 0)),
    nok: core.pairs.reduce((a, p, i) => a + p.nok - s.mark.nok[i], 0),
    robotUse: Math.round((s.robotT / s.t) * 100) / 100,
    maxIkErr: Math.round(s.maxIkErr * 1e4) / 1e4, minClear: Math.round(s.minClear * 1000) / 1000, minClearAt: s.minClearAt, accesses: s.accesses, zoneBreach: s.zoneBreach,
    qMin: s.qMin.map(Math.round), qMax: s.qMax.map(Math.round), ms: Math.round(performance.now() - t0),
  };
} else {
  useHDRI(stage.renderer, stage.scene, `${import.meta.env.BASE_URL}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
