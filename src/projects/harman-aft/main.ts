// HARMAN AFT DUO: robotic cell for the AFT test with traceable retest on the opposite tester.
//
// URL options: ?bench=20 runs 20 simulated minutes at once (default parameters) and publishes window.__aftBench
// (skips the original robot meshes and the HDRI).
import { pct } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI, useUR10eMeshes } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { createAftCell, modulesPerHour, setIkIters } from './cell';
import { DEFAULT_AFT, type AftParams } from './logic';

const page = createPage({ stage: { shadowFrustum: { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 60 } }, font: FONT, labelScale: 0.4, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.9;
const benchMin = page.num('bench');
const room = buildRoom(stage.scene, { w: 7.4, d: 5.6, x: -0.2, z: 0, band: 0x006397, name: 'FA-05 · AFT DUO', font: FONT });
const M = createMaterials();
const cell = createAftCell(stage.scene, M, FONT);

// ---------- parameters ----------
const PKEY = 'harman-aft.params.v1';
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
function writeForm(p: AftParams) {
  $<HTMLSelectElement>('p-mode').value = p.mode;
  $<HTMLSelectElement>('p-sockets').value = String(p.sockets);
  f('p-test').value = String(p.testS); f('p-fail').value = String(Math.round(p.firstFail * 1000) / 10);
  f('p-real').value = String(Math.round(p.realShare * 100)); f('p-arrival').value = String(p.arrivalS);
}
if (!benchMin) {
  try { const s = JSON.parse(localStorage.getItem(PKEY) || 'null'); if (s && typeof s === 'object') Object.assign(cell.params, s); } catch { /* defaults */ }
}
writeForm(cell.params);
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_AFT, p = cell.params;
  p.mode = $<HTMLSelectElement>('p-mode').value === 'compartilhado' ? 'compartilhado' : 'dedicado';
  p.sockets = $<HTMLSelectElement>('p-sockets').value === '1' ? 1 : 2;
  p.testS = v('p-test', d.testS, 5, 600);
  p.firstFail = v('p-fail', d.firstFail * 100, 0, 50) / 100;
  p.realShare = v('p-real', d.realShare * 100, 0, 100) / 100;
  p.arrivalS = v('p-arrival', d.arrivalS, 0, 600);
  writeForm(p);
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { /* not saved */ }
  cell.reset();
  $('p-status').textContent = 'Aplicado. A célula recomeçou vazia e os indicadores foram zerados.';
});

// ---------- panel ----------
const useBody = $<HTMLTableSectionElement>('use-rows');
const useRows = ['Robô UR10e', 'Testador A', 'Testador B', 'Bandeja NOK'].map(n => { const tr = useBody.insertRow(); tr.insertCell().textContent = n; tr.insertCell(); tr.insertCell(); return tr; });
const traceBody = $<HTMLTableSectionElement>('trace-rows');
const STATE: Record<string, string> = { free: 'livre', reserved: 'carregando', seated: 'carregando', testing: 'testando', done: 'aguardando robô', picking: 'descarregando' };
function sockText(t: 'A' | 'B') {
  return cell.sockets.filter(s => s.tester === t && s.idx < cell.params.sockets).map(s => `${s.id} ${STATE[s.state]}`).join(' · ');
}
function panel() {
  const s = cell.stats, p = cell.params, mph = modulesPerHour(s), T = Math.max(1, s.t);
  $('k-uph').textContent = mph ? num(mph, 0) : '—';
  $('k-cycle').textContent = mph ? `${num(3600 / mph, 1)} s` : '—';
  $('k-ok').textContent = String(s.ok);
  $('k-nok').textContent = String(s.nok);
  $('mode-note').textContent = mph
    ? `${p.mode === 'dedicado' ? 'O testador B fica reservado ao reteste.' : 'Os dois testadores fazem o primeiro teste; o reteste vai sempre ao oposto.'} Com ${p.sockets * 2} sockets e teste de ${num(p.testS, 0)} s, o teórico sem robô seria ${num((3600 / p.testS) * p.sockets * (p.mode === 'dedicado' ? 1 : 2), 0)} módulos/h.`
    : 'A vazão aparece depois de 3 minutos simulados.';
  $('k-first').textContent = s.firstTests ? pct(s.firstFails / s.firstTests) : '—';
  $('k-retest').textContent = String(s.retests);
  $('k-recov').textContent = String(s.recovered);
  $('k-nok2').textContent = String(s.nok);
  $('k-real').textContent = String(s.realNok);
  $('k-false').textContent = String(s.falseNok);
  $('ai-note').textContent = `Hoje a regra é fixa: duas falhas = NOK. A hipótese da proposta é que os logs A/B com serial (e, se houver, força e deslocamento do encaixe) permitam separar falha de contato de defeito real. No piloto, a IA só sugere a causa; a regra da Qualidade é que libera a peça.`;
  const testers = (t: 'A' | 'B') => s.testT[t] / (T * p.sockets);
  const uses = [s.robotT / T, testers('A'), testers('B'), cell.nokCount / 3];
  const robotBusy = cell.actor.seq.some(x => !x.ready);
  const st = [robotBusy ? 'em movimento' : 'livre', sockText('A'), sockText('B'), cell.nokFull ? 'cheia · operador esvaziando' : `${cell.nokCount}/3`];
  useRows.forEach((tr, i) => { tr.cells[1].textContent = pct(uses[i]); tr.cells[1].appendChild(bar(uses[i])); tr.cells[2].textContent = st[i]; });
  traceBody.replaceChildren(...cell.trace.slice(0, 6).map(r => {
    const tr = document.createElement('tr');
    const cellOf = (text: string, cls: string) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); };
    cellOf(r.sn, '');
    cellOf(r.a1, r.a1.endsWith('PASS') ? 'pass' : 'fail');
    cellOf(r.a2, r.a2 === '—' ? '' : r.a2.endsWith('PASS') ? 'pass' : 'fail');
    cellOf(r.dest, r.dest === 'OK' ? 'ok' : 'nok');
    return tr;
  }));
}

// ---------- start ----------
const LABELS: LabelDef[] = [
  { lines: ['Esteira de entrada'], x: -2.1, y: 1.25, z: 0 },
  { lines: ['Leitura do serial'], x: -1.2, y: 1.65, z: 0 },
  { lines: ['Testador A · teste inicial'], x: 0, y: 2.35, z: -1.1 },
  { lines: ['Testador B · reteste'], x: 0, y: 2.35, z: 1.1 },
  { lines: ['UR10e · garra paralela'], x: 0, y: 2.2, z: 0 },
  { lines: ['Saída OK'], x: 2.0, y: 1.25, z: 0 },
  { lines: ['Bandeja NOK'], x: 0.55, y: 1.15, z: 0.57 },
  { lines: ['Acesso intertravado'], x: 0.95, y: 2.15, z: 1.6 },
  { lines: ['IHM · rastreabilidade'], x: -2.05, y: 2.0, z: 1.05 },
];
for (let i = 0; i < 300; i++) cell.step(1 / 30); // 10 s: the cell is already working when the page opens
cell.resetStats();
page.start({
  first: 'celula',
  views: {
    celula: { pos: [3.3, 3.2, 3.6], target: [0, 0.9, 0] },
    a: { pos: [0.9, 1.75, 0.6], target: [0, 1.1, -0.9] },
    b: { pos: [-0.9, 1.75, -0.6], target: [0, 1.1, 0.9] },
    entrada: { pos: [-2.5, 1.9, -1.9], target: [-1.0, 0.9, 0] },
    cima: { pos: [0, 7.5, 0.01], target: [0, 0, 0] },
  },
  tour: { positions: [[3.4, 2.8, 3.4], [-2.8, 2, 2.2], [1.4, 2.0, 1.0], [-1.4, 2.0, -1.0], [3.0, 2.4, -2.6]], targets: [[0, 0.9, 0], [-1, 0.9, 0], [0, 1.1, -0.9], [0, 1.1, 0.9], [0.5, 0.9, 0.3]], seconds: 45 },
  labels: LABELS,
  step: dt => cell.step(dt),
  frame: () => { cell.andons.update(performance.now() / 1000); room.ceiling.visible = stage.camera.position.y < room.h - 0.1; },
  panel,
  shotName: (w, h) => `harman-aft-duo-${w}x${h}.png`,
});

declare global {
  interface Window {
    __aft: unknown;
    __aftBench?: { minutes: number; ok: number; nok: number; retests: number; recovered: number; firstTests: number; maxIkErr: number; minClear: number; minClearAt: string; ms: number };
  }
}
window.__aft = { cell, stage, panel, setIkIters };
(window as unknown as { __capa: () => void }).__capa = () => { stage.camera.position.set(3.0, 2.9, 3.1); stage.controls.target.set(0, 0.95, 0); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) cell.step(1 / 30);
  const s = cell.stats;
  window.__aftBench = {
    minutes: benchMin, ok: s.ok, nok: s.nok, retests: s.retests, recovered: s.recovered, firstTests: s.firstTests,
    maxIkErr: Math.round(s.maxIkErr * 1e4) / 1e4, minClear: Math.round(s.minClear * 1000) / 1000, minClearAt: s.minClearAt, ms: Math.round(performance.now() - t0),
  };
} else {
  const base = import.meta.env.BASE_URL;
  useUR10eMeshes([cell.arm], `${base}assets/ur10e/`).catch(err => console.warn('UR10e meshes not loaded', err));
  useHDRI(stage.renderer, stage.scene, `${base}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
