// Honda LET · overhead transporter of the LET consoles on assembly line 6 (MDE T-D1102-98-9999-P00Y21-EA).
// The line runs at one pitch per tact; each box waits at the start position, follows its motorcycle during the
// process, goes up, returns and goes down again (logic.ts). The panel shows the live indicators, the cycle
// calculation (figure B against the real oval), the MDE measures and the parameters.
//
// URL options: ?bench=30 runs 30 simulated minutes at once and publishes window.__letBench (skips the HDRI).
import { pct, uph } from '../../sim/kpi';
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { bar, num } from '../memory-flow/ui/format';
import { createLetCell } from './cell';
import { CYCLE, DEFAULT_PARAMS, LINE, OVAL, R_CURVE, X_END, Z_RETURN, cycleOf, endMargin, lineSpeed, ovalLength, perDay, processDistance, type LetParams } from './config';
import { LS_RELEASE, SWAP_TIME, S_HOME, S_LS, S_WARN, X_HOME, createLetSim, meanInterval, type Box, type LetSim } from './logic';

const page = createPage({ stage: { shadowFrustum: { left: -11, right: 11, top: 8, bottom: -8, near: 1, far: 60 } }, font: FONT, labelScale: 0.9, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.8;
const benchMin = page.num('bench');
buildRoom(stage.scene, { w: 22, d: 9, x: 0, z: 0.2, band: 0xcc0000, name: 'Linha de montagem 6 · transportador aéreo do LET', font: FONT });
const M = createMaterials();
const cell = createLetCell(stage.scene, M, FONT);
cell.sensor(S_HOME, 0x22c55e);
cell.sensor(S_WARN, 0xf59e0b);
cell.sensor(S_LS, 0xef4444);

// ---------- parameters ----------
const PKEY = 'honda-let.params.v1';
const params: LetParams = { ...DEFAULT_PARAMS };
if (!benchMin) {
  try { const s = JSON.parse(localStorage.getItem(PKEY) || 'null'); if (s && typeof s === 'object') Object.assign(params, s); } catch { /* defaults */ }
}
let sim!: LetSim;
/** A fresh simulation with the parameters; two minutes run first so the page opens with the line already working. */
function restart() {
  sim = createLetSim(params);
  for (let i = 0; i < 30 * 120; i++) sim.step(1 / 30);
  sim.resetStats();
  renderCalc();
}
const f = (id: string) => $<HTMLInputElement>(id);
const v = (id: string, d: number, lo: number, hi: number) => { const x = Number(f(id).value); return f(id).value !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
function writeForm() {
  f('p-tact').value = String(params.tact); f('p-test').value = String(params.test); f('p-boxes').value = String(params.boxes);
  f('p-ret').value = String(Math.round(params.returnSpeed * 1000)); f('p-curve').value = String(Math.round(params.curveSpeed * 1000));
  f('p-lift').value = String(params.liftTime);
}
writeForm();
$<HTMLFormElement>('params').addEventListener('submit', e => {
  e.preventDefault();
  const d = DEFAULT_PARAMS;
  params.tact = v('p-tact', d.tact, LINE.tactMin, LINE.tactMax);
  params.test = v('p-test', d.test, 10, 120);
  params.boxes = Math.round(v('p-boxes', d.boxes, 2, OVAL.boxes));
  params.returnSpeed = v('p-ret', d.returnSpeed * 1000, 100, 1500) / 1000;
  params.curveSpeed = v('p-curve', d.curveSpeed * 1000, 50, 1000) / 1000;
  params.liftTime = v('p-lift', d.liftTime, 0.5, 15);
  writeForm();
  try { localStorage.setItem(PKEY, JSON.stringify(params)); } catch { /* not saved */ }
  restart();
  $('p-status').textContent = 'Aplicado. Simulação reiniciada.';
});
$('p-reset').onclick = () => { Object.assign(params, DEFAULT_PARAMS); writeForm(); try { localStorage.removeItem(PKEY); } catch { /* ignore */ } restart(); $('p-status').textContent = 'Valores do MDE restaurados.'; };

// ---------- cycle calculation (depends on the parameters) ----------
const n0 = (x: number) => num(x, 0), n1 = (x: number) => num(x, 1), n2 = (x: number) => num(x, 2);
function rows(id: string, data: (string | number)[][], cls?: (r: (string | number)[]) => string) {
  const body = $<HTMLTableSectionElement>(id);
  body.replaceChildren();
  for (const r of data) { const tr = body.insertRow(); r.forEach(c => { tr.insertCell().textContent = String(c); }); if (cls) tr.className = cls(r); }
}
rows('m-rows', [
  ['Passo da esteira', '2380 mm'],
  ['Tact', `${LINE.tactMin} a ${LINE.tactMax} s`],
  ['Velocidade no tact 19 s', `${n1(lineSpeed(19) * 1000)} mm/s`],
  ['Trilho oval', `${n0(OVAL.straight * 1000)} mm de reta · ${n0(OVAL.width * 1000)} mm de largura`],
  ['Raio das curvas', `${n0(R_CURVE * 1000)} mm`],
  ['Perímetro do oval', `${n2(ovalLength())} m`],
  ['Curso útil acompanhando', `${n0(OVAL.useful * 1000)} mm`],
  ['Piso à base do console', `${n0(OVAL.consoleBottom * 1000)} mm`],
  ['Boxes motorizados', `${OVAL.boxes}`],
  ['Tomada por console', '12 Vcc · 6 A'],
]);
function renderCalc() {
  const p = params, c = cycleOf(p), mdeNeed = Math.ceil(CYCLE.mdeTotal / 19);
  $('calc-tact').textContent = `Tact ${n0(p.tact)} s`;
  rows('c-rows', [
    ['Processo LET (conectado)', `${n1(CYCLE.test)} s`, `${n1(p.test)} s`],
    ['Distância no processo', `${n0(CYCLE.mdeAdvance * 1000)} mm`, `${n0(processDistance(p.tact, p.test) * 1000)} mm`],
    ['Subir e descer o console', '—', `${n0(2 * p.liftTime)} s`],
    ['Retorno à posição inicial', `${n1(CYCLE.mdeReturn)} s · ${n0(CYCLE.mdeAdvance * 1000)} mm`, `${n1(c.back.seconds)} s · ${n0(c.back.metres * 1000)} mm`],
    ['Ciclo de um box', `${n1(CYCLE.mdeTotal)} s`, `${n1(c.total)} s`],
    ['Boxes necessários', `${mdeNeed}`, `${c.need}`],
    [`Reserva com ${p.boxes} boxes`, `${OVAL.boxes - mdeNeed}`, `${p.boxes - c.need}`],
  ], r => (String(r[0]).startsWith('Reserva') ? (Number(r[2]) < 0 ? 'bad' : 'hl') : ''));
  rows('t-rows', [19, 25, 30, 45, 60, 100].map(t => {
    const q = { ...p, tact: t }, cc = cycleOf(q), m = endMargin(t, p.test);
    return [`${t} s`, n0(lineSpeed(t) * 1000), n1(processDistance(t, p.test)), n1(m.seconds), n0(cc.total), `${cc.need}`];
  }), r => (Number(r[5]) > p.boxes ? 'bad' : ''));
  const m = endMargin(p.tact, p.test);
  $('c-note').textContent = `A figura B (tact 19 s) conta o retorno com os mesmos ${n0(CYCLE.mdeAdvance * 1000)} mm do avanço. No oval, o box percorre o resto da reta de avanço, a curva, a reta de retorno de ${n0(OVAL.straight)} m e a outra curva: ${n1(c.back.metres)} m. Com ${n0(p.returnSpeed * 1000)} mm/s nas retas e ${n0(p.curveSpeed * 1000)} mm/s nas curvas de ${n0(R_CURVE * 1000)} mm, o ciclo fica em ≈ ${n0(c.total)} s e pede ${c.need} boxes no tact de ${n0(p.tact)} s.`;
  $('e-note').textContent = m.metres > 0
    ? `O processo de ${n1(p.test)} s ocupa ${n2(processDistance(p.tact, p.test))} m dos ${n0(OVAL.useful)} m úteis: sobram ${n0(m.metres * 1000)} mm (≈ ${n1(m.seconds)} s) antes do LS. Produção: ${n0(perDay(p.tact))} motos por dia (${LINE.hoursPerDay} h).`
    : `O processo de ${n1(p.test)} s passa dos ${n0(OVAL.useful)} m úteis no tact de ${n0(p.tact)} s: o box chega ao LS ainda conectado.`;
}
restart();

// ---------- operators: one connects, one reads the QR, two disconnect near the end ----------
type Job = { x: number } | null;
const OP_HOME = [X_HOME + 0.45, X_HOME - 0.9, X_HOME - 4.4, X_HOME - 5.3];
const opWalk = cell.operators.map((o, i) => { o.g.position.set(OP_HOME[i], 0, 0.95); return { x: OP_HOME[i] }; });
const batteryX = (b: Box) => sim.motoX(b.moto!) + 0.2;
function operatorJobs(): Job[] {
  const proc = sim.boxes.filter(b => b.state === 'process');
  const conn = proc.find(b => b.tp < CYCLE.connect);
  const qr = proc.find(b => b.tp > 0.8 && b.tp < CYCLE.connect + 2.5);
  // the disconnecting operators walk to the box a little before the LET signals the end
  // a late operator only gets there when the LS has stopped the line
  const end = proc.filter(b => (b.late ? sim.lsBox === b : b.tp >= params.test - CYCLE.disconnect - 3)).sort((a, b) => b.tp - a.tp);
  return [conn ? { x: batteryX(conn) } : null, qr ? { x: sim.motoX(qr.moto!) - 0.45 } : null, end[0] ? { x: batteryX(end[0]) } : null, end[1] ? { x: batteryX(end[1]) } : null];
}
function moveOperators(dt: number, time: number) {
  const jobs = operatorJobs();
  cell.operators.forEach((o, i) => {
    const w = opWalk[i], job = jobs[i], tx = job ? job.x : OP_HOME[i], dx = tx - w.x, stepX = 1.3 * dt;
    const walking = Math.abs(dx) > 0.05 && Math.abs(dx) > (sim.signals().lineRunning ? lineSpeed(params.tact) * dt * 1.5 : 0);
    w.x = Math.abs(dx) <= stepX ? tx : w.x + Math.sign(dx) * stepX;
    o.g.position.x = w.x;
    const working = !!job && Math.abs(tx - w.x) < 0.2;
    o.arms.forEach((a, k) => {
      a.rotation.x = working ? -1.05 - 0.2 * Math.sin(time * 5 + k * 2) : walking ? 0.35 * Math.sin(time * 7 + k * Math.PI) : -0.15;
      a.rotation.z = working ? (k ? -0.15 : 0.15) : 0;
    });
  });
}

// ---------- the scene follows the simulation ----------
let simTime = 0;
function draw(dt: number) {
  simTime += dt;
  const d = sim.d, len = LINE.x0 - LINE.x1;
  cell.hideMotos();
  for (let n = Math.floor((d - len) / LINE.pitch); n <= Math.ceil(d / LINE.pitch); n++) cell.setMoto(n, sim.motoX(n));
  cell.setLinePos(d);
  sim.boxes.forEach((b, i) => {
    const view = cell.boxes[i];
    view.root.visible = b.state !== 'off';
    if (b.state === 'off') { cell.setCable(i, null); return; }
    if (b.state === 'swap') cell.setBoxOnCart(i); else cell.setBox(i, b.s, b.lift);
    const ready = b.state === 'home', blink = Math.sin(simTime * 4) > 0, alarm = sim.lsBox === b || b.fault;
    view.lampMat.emissive.setHex(alarm ? 0xef4444 : 0x22c55e);
    view.lampMat.color.setHex(alarm ? 0xef4444 : 0x22c55e);
    view.lampMat.emissiveIntensity = alarm ? (blink ? 1.8 : 0.1) : b.state === 'process' ? 1.6 : ready ? (blink ? 1.2 : 0.1) : 0.08;
  });
  stage.scene.updateMatrixWorld(true);
  sim.boxes.forEach((b, i) => cell.setCable(i, b.state === 'process' ? b.moto : null));
  // tower (items 41–44): green ligado, amber manual/set up, red falha (blinking), white automático; buzzer (item 36)
  const g = sim.signals();
  cell.tower.set([!sim.ctl.emergency, g.setup, g.fault && Math.sin(simTime * 8) > 0, g.auto], g.buzzer && Math.sin(simTime * 10) > 0);
}

// ---------- panel ----------
const stateText = (b: Box) => {
  switch (b.state) {
    case 'home': return 'Posição inicial · pronto';
    case 'descend': return 'Descendo na posição inicial';
    case 'process': {
      const ph = sim.phaseOf(b), m = `moto #${b.moto! + 1}`;
      if (sim.lsBox === b) return `No LS · desconectando (${n0(Math.max(0, LS_RELEASE - b.t))} s)`;
      return ph === 'connect' ? `Conectando · ${m}` : ph === 'test' ? `Teste LET · ${m}` : ph === 'disconnect' ? `Desconectando · ${m}` : `Cabo ainda conectado · ${m}`;
    }
    case 'lift': return 'Subindo o console';
    case 'return': return b.fault ? 'Falha no troller · indo ao set up' : b.waiting ? 'Fila para reentrada' : 'Retorno';
    case 'swap': return b.t < SWAP_TIME ? `Troca rápida no set up (${n0(SWAP_TIME - b.t)} s)` : 'Trocado · aguardando vão no trilho';
    default: return 'Fora do trilho (reserva)';
  }
};
const boxBody = $<HTMLTableSectionElement>('box-rows');
const boxRows = sim.boxes.map(b => { const tr = boxBody.insertRow(); [`${b.id + 1}`, '', '', ''].forEach(t => { tr.insertCell().textContent = t; }); return tr; });
const logList = $<HTMLUListElement>('log');
function panel() {
  const s = sim.stats, p = params, iv = meanInterval(s), rate = uph(s.motos, s.t);
  $('k-uph').textContent = rate ? n0(rate) : '—';
  $('k-int').textContent = iv === null ? '—' : `${n1(iv)} s`;
  $('k-missed').textContent = String(s.missed);
  $('k-missed').parentElement!.classList.toggle('alarm', s.missed > 0);
  const now = sim.boxes.filter(b => b.state === 'process').length;
  $('k-conn').textContent = `${now} / ${s.maxConnected}`;
  $('k-gap').textContent = Number.isFinite(s.minGap) ? `${n0(s.minGap * 1000)} mm` : '—';
  $('k-ls').textContent = Number.isFinite(s.minLsMargin) ? `${n1(s.minLsMargin / lineSpeed(p.tact))} s` : '—';
  $('k-wait').textContent = s.departs.length > 1 ? `${n1(s.homeWaitSum / s.departs.length)} s` : '—';
  $('k-cycle').textContent = s.cycleN ? `${n0(s.cycleSum / s.cycleN)} s` : '—';
  const g = sim.signals(), c = sim.ctl;
  $('k-stop').textContent = s.t > 1 ? `${n0(s.stopByLetT)} s` : '—';
  sig('s-line', g.lineRunning ? 'Andando' : `Parada · ${g.lineWhy}`, g.lineRunning ? '' : 'ng');
  sig('s-rail', g.railPower ? 'Energizado' : 'Desligado', g.railPower ? '' : 'ng');
  sig('s-buzz', g.buzzer ? (sim.lsBox ? 'Tocando · LS' : 'Tocando · perto do fim') : 'Desligado', g.buzzer ? 'warn' : '');
  sig('s-mode', c.emergency ? 'Emergência' : c.needRearm ? 'Aguardando rearme' : g.setup ? 'Automático · set up de um box' : 'Automático', c.needRearm || c.emergency ? 'ng' : g.setup ? 'warn' : '');
  press('b-late', sim.boxes.some(b => b.late));
  press('b-hold', c.lineHold);
  press('b-fault', c.faultNext || sim.boxes.some(b => b.fault || b.state === 'swap'));
  press('b-fire', c.fire);
  press('b-estop', c.emergency);
  $<HTMLButtonElement>('b-rearm').disabled = !(c.needRearm && !c.emergency && !c.fire);
  $('k-clock').textContent = `${Math.floor(s.t / 60)} min ${String(Math.floor(s.t % 60)).padStart(2, '0')} s`;
  const T = Math.max(1, s.t);
  sim.boxes.forEach((b, i) => {
    const c = boxRows[i].cells;
    c[1].textContent = stateText(b);
    c[2].textContent = b.state === 'off' ? '—' : String(b.cycles);
    c[3].textContent = b.state === 'off' ? '—' : pct(Math.min(1, b.connectedT / T));
    if (b.state !== 'off') c[3].appendChild(bar(Math.min(1, b.connectedT / T)));
    boxRows[i].className = b.state === 'process' ? 'on' : b.state === 'off' ? 'off' : '';
  });
  logList.replaceChildren(...sim.log.map(l => { const li = document.createElement('li'); li.textContent = l.text; if (!l.ok) li.className = 'ng'; return li; }));
}

function sig(id: string, text: string, cls: string) { const e = $(id); e.textContent = text; e.className = cls; }
function press(id: string, on: boolean) { $(id).setAttribute('aria-pressed', String(on)); }

// ---------- events of the MDE: buttons ----------
$('b-late').onclick = () => { sim.cableStuck(); panel(); };
$('b-hold').onclick = () => { sim.holdLine(!sim.ctl.lineHold); panel(); };
$('b-fault').onclick = () => { sim.trolleyFault(); panel(); };
$('b-fire').onclick = () => { sim.fire(!sim.ctl.fire); panel(); };
$('b-estop').onclick = () => { sim.emergency(!sim.ctl.emergency); panel(); };
$('b-rearm').onclick = () => { sim.rearm(); panel(); };

// ---------- labels and views ----------
const Y = OVAL.railY;
const LABELS: LabelDef[] = [
  { lines: ['Trilho oval energizado · 8 m'], x: 0, y: Y + 0.75, z: -0.25 },
  { lines: ['Posição inicial'], x: X_HOME, y: Y + 0.4, z: 0.2 },
  { lines: ['LS · fim do curso útil (6 m)'], x: X_END - S_LS, y: Y + 0.4, z: 0.2 },
  { lines: ['Retorno · 400 mm/s'], x: -0.5, y: Y + 0.4, z: Z_RETURN - 0.2 },
  { lines: ['Set up do box (troca rápida)'], x: cell.setupX, y: 1.4, z: Z_RETURN - 0.8 },
  { lines: ['Esteira · passo 2380 mm'], x: -6, y: 0.9, z: 0.8 },
  { lines: ['Painel · IHM · torre'], x: cell.panelX, y: 2.6, z: cell.panelZ },
  { lines: ['Armário de carga do LET'], x: X_END + 2.6, y: 2.1, z: -2.4 },
];
type V3 = [number, number, number];
const views: Record<string, { pos: V3; target: V3 }> = {
  geral: { pos: [6.5, 5.2, 9.5], target: [-0.3, 1.6, -0.2] },
  linha: { pos: [-7.5, 2.4, 3.6], target: [1.5, 1.6, -0.2] },
  operador: { pos: [3.9, 1.65, 2.4], target: [2.2, 1.5, 0] },
  console: { pos: [1.9, 2.9, 1.5], target: [0.72, 2.45, 0] },
  retorno: { pos: [-2.7, 3.0, -3.5], target: [-2.9, 2.5, -0.5] },
  cima: { pos: [0, 15, 0.6], target: [0, 0, 0.2] },
};
draw(0);
page.start({
  first: 'geral',
  views,
  tour: { positions: [[7, 5, 9], [-7.5, 2.4, 3.6], [1.9, 2.9, 1.5], [-2.7, 3.0, -3.5], [8, 3, -5]], targets: [[0, 1.6, 0], [1.5, 1.6, 0], [0.7, 2.4, 0], [-2.9, 2.5, -0.5], [3, 1.5, 0]], seconds: 50 },
  labels: LABELS,
  step: dt => { sim.step(dt); moveOperators(dt, simTime); },
  frame: dt => draw(dt),
  panel,
  shotName: (w, h) => `honda-let-${w}x${h}.png`,
});

declare global { interface Window { __let: unknown; __letBench?: Record<string, number> } }
window.__let = { get sim() { return sim; }, cell, stage, views, panel, params, restart };
(window as unknown as { __capa: () => void }).__capa = () => { page.labels.setVisible(false); stage.camera.position.set(6.8, 4.4, 8.4); stage.controls.target.set(0, 1.7, -0.2); stage.controls.update(); };
if (benchMin) {
  const t0 = performance.now();
  for (let i = 0, n = Math.round(benchMin * 60 * 30); i < n; i++) sim.step(1 / 30);
  const s = sim.stats;
  window.__letBench = { minutes: benchMin, motos: s.motos, missed: s.missed, interval: Math.round((meanInterval(s) ?? 0) * 100) / 100, minGapMm: Math.round(s.minGap * 1000), lsHits: s.lsHits, ms: Math.round(performance.now() - t0) };
} else {
  useHDRI(stage.renderer, stage.scene, `${import.meta.env.BASE_URL}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
}
