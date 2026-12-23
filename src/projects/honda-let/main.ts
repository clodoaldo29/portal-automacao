// Honda LET · overhead transporter of the LET consoles on assembly line 6.
// Stage 1: the scene with the MDE measures, frozen at the moment of figure B (three consoles connected, one about to
// enter, one returning, one at the set-up station), and the cycle calculation in the panel.
import type { LabelDef } from '../../sim/labels';
import { createMaterials } from '../../sim/materials';
import { buildRoom } from '../../sim/room';
import { useHDRI } from '../../sim/robots/ur-arm';
import { $ } from '../../sim/ui/dom';
import { createPage } from '../../sim/ui/page';
import { FONT } from '../memory-flow/config';
import { num } from '../memory-flow/ui/format';
import { createLetCell } from './cell';
import { CYCLE, LINE, OVAL, R_CURVE, X_END, Z_RETURN, cycleOf, endMargin, lineSpeed, ovalLength, perDay, processDistance } from './config';

const page = createPage({ stage: { shadowFrustum: { left: -11, right: 11, top: 8, bottom: -8, near: 1, far: 60 } }, font: FONT, labelScale: 0.9, labelNear: 1.4 });
const { stage } = page;
stage.renderer.toneMappingExposure = 0.8;
buildRoom(stage.scene, { w: 22, d: 9, x: 0, z: 0.2, band: 0xcc0000, name: 'Linha de montagem 6 · transportador aéreo do LET', font: FONT });
const M = createMaterials();
const cell = createLetCell(stage.scene, M, FONT);

// ---------- the moment of figure B (tact 19 s) ----------
const HOME = 0.4; // start position: 0,4 m into the advance straight
const xOf = (s: number) => X_END - s;
const sReturn = (x: number) => OVAL.straight + Math.PI * R_CURVE + (x + X_END);
const phase = 0.5;
const motoX = (k: number) => xOf(HOME) - phase - (k - 2) * LINE.pitch; // k = 2 is the newest connected
for (let k = -1; k < 8; k++) cell.setMoto(k + 1, motoX(k));
// boxes 1–3 connected (1 is near the end), 4 waiting on the return to enter, 5 returning, 6 at the set-up station
const connected: [number, number][] = [[0, 4], [1, 3], [2, 2]]; // [box, moto index k]
for (const [b, k] of connected) cell.setBox(b, X_END - motoX(k), 0);
cell.setBox(3, sReturn(X_END - 1.0), OVAL.lift);
cell.setBox(4, sReturn(-0.5), OVAL.lift);
cell.setBox(5, sReturn(cell.setupX), OVAL.lift);
stage.scene.updateMatrixWorld(true);
for (const [b, k] of connected) cell.setCable(b, k + 1);
cell.boxes.forEach((b, i) => { const on = i < 3; b.lampMat.emissiveIntensity = on ? 1.6 : 0.1; });
// operators: one pulls the cables of the box at the start, one reads the QR, one follows, one disconnects at the end
const opAt: [number, number][] = [[xOf(HOME) + 0.1, 0.95], [motoX(2) - 0.35, 0.95], [motoX(3), 0.95], [motoX(4) - 0.2, 0.95]];
cell.operators.forEach((o, i) => { o.g.position.set(opAt[i][0], 0, opAt[i][1]); o.arms.forEach(a => { a.rotation.x = i === 2 ? -0.3 : -0.95; }); });
cell.sensor(HOME, 0x22c55e);
cell.sensor(HOME + OVAL.useful - 0.6, 0xf59e0b);
cell.sensor(HOME + OVAL.useful, 0xef4444);

// ---------- panel: measures and the cycle calculation ----------
const n0 = (x: number) => num(x, 0), n1 = (x: number) => num(x, 1), n2 = (x: number) => num(x, 2);
const rows = (id: string, data: (string | number)[][], cls?: (r: (string | number)[]) => string) => {
  const body = $<HTMLTableSectionElement>(id);
  for (const r of data) { const tr = body.insertRow(); r.forEach(c => { tr.insertCell().textContent = String(c); }); if (cls) tr.className = cls(r); }
};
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
const c19 = cycleOf(19), m19 = endMargin(19);
rows('c-rows', [
  ['Processo LET (conectado)', `${n1(CYCLE.test)} s`, `${n1(CYCLE.test)} s`],
  ['Distância no processo', `${n0(CYCLE.mdeAdvance * 1000)} mm`, `${n0(processDistance(19) * 1000)} mm`],
  ['Conectar, subir e descer', '—', `${n0(CYCLE.connect + 2 * CYCLE.liftTime)} s`],
  ['Retorno à posição inicial', `${n1(CYCLE.mdeReturn)} s · ${n0(CYCLE.mdeAdvance * 1000)} mm`, `${n1(c19.back.seconds)} s · ${n0(c19.back.metres * 1000)} mm`],
  ['Ciclo de um box', `${n1(CYCLE.mdeTotal)} s`, `${n1(c19.total)} s`],
  ['Boxes circulando no tact 19 s', `${Math.ceil(CYCLE.mdeTotal / 19)}`, `${c19.need}`],
  ['Reserva com 6 boxes', `${OVAL.boxes - Math.ceil(CYCLE.mdeTotal / 19)}`, `${OVAL.boxes - c19.need}`],
], r => (r[0] === 'Reserva com 6 boxes' ? 'hl' : ''));
rows('t-rows', [19, 25, 30, 45, 60, 100].map(t => {
  const c = cycleOf(t), m = endMargin(t);
  return [`${t} s`, n0(lineSpeed(t) * 1000), n1(processDistance(t)), n1(m.seconds), n0(c.total), `${c.need}`];
}));
$('c-note').textContent = `A figura B conta o retorno com os mesmos ${n0(CYCLE.mdeAdvance * 1000)} mm do avanço. No oval, o box percorre o resto da reta de avanço, a curva, a reta de retorno de ${n0(OVAL.straight)} m e a outra curva: cerca de ${n1(c19.back.metres)} m. Com ${n0(CYCLE.returnSpeed * 1000)} mm/s nas retas e ${n0(CYCLE.curveSpeed * 1000)} mm/s nas curvas de ${n0(R_CURVE * 1000)} mm, o ciclo fica em ≈ ${n0(c19.total)} s e pede ${c19.need} boxes no tact de 19 s: os 6 atendem, com ${OVAL.boxes - c19.need} de reserva.`;
$('e-note').textContent = `No tact de 19 s, o teste de ${n1(CYCLE.test)} s ocupa ${n2(processDistance(19))} m dos ${n0(OVAL.useful)} m úteis: sobram ${n0(m19.metres * 1000)} mm (≈ ${n1(m19.seconds)} s) para o operador desconectar antes do LS. Produção no tact 19 s: ${n0(perDay(19))} motos por dia (${LINE.hoursPerDay} h).`;

// ---------- labels and views ----------
const Y = OVAL.railY;
const LABELS: LabelDef[] = [
  { lines: ['Trilho oval energizado · 8 m'], x: 0, y: Y + 0.75, z: -0.25 },
  { lines: ['Posição inicial'], x: xOf(HOME), y: Y + 0.4, z: 0.2 },
  { lines: ['LS · fim do curso útil (6 m)'], x: xOf(HOME + OVAL.useful), y: Y + 0.4, z: 0.2 },
  { lines: ['Retorno · 400 mm/s'], x: -0.5, y: Y + 0.4, z: Z_RETURN - 0.2 },
  { lines: ['Set up do box (troca rápida)'], x: cell.setupX, y: 1.4, z: Z_RETURN - 0.8 },
  { lines: ['Box com LET conectado'], x: X_END - 0.9, y: 1.9, z: 0.6 },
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
page.start({
  first: 'geral',
  views,
  tour: { positions: [[7, 5, 9], [-7.5, 2.4, 3.6], [1.9, 2.9, 1.5], [-2.5, 3.3, -3.6], [8, 3, -5]], targets: [[0, 1.6, 0], [1.5, 1.6, 0], [0.7, 2.4, 0], [-1.5, 2.6, -0.4], [3, 1.5, 0]], seconds: 50 },
  labels: LABELS,
  step: () => {},
  panel: () => {},
  shotName: (w, h) => `honda-let-${w}x${h}.png`,
});

declare global { interface Window { __let: unknown } }
window.__let = { cell, stage, views };
(window as unknown as { __capa: () => void }).__capa = () => { page.labels.setVisible(false); stage.camera.position.set(6.8, 4.4, 8.4); stage.controls.target.set(0, 1.7, -0.2); stage.controls.update(); };
useHDRI(stage.renderer, stage.scene, `${import.meta.env.BASE_URL}assets/env/empty_warehouse_01_1k.hdr`).catch(err => console.warn('HDRI not loaded', err));
