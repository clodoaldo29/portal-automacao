import { describe, expect, it } from 'vitest';
import { createOval } from '../../src/projects/honda-let/cell';
import { CYCLE, OVAL, cycleOf, endMargin, lineSpeed, ovalLength, processDistance } from '../../src/projects/honda-let/config';
import { L, S_LS, createLetSim, meanInterval } from '../../src/projects/honda-let/logic';

describe('Honda LET · cálculo do ciclo', () => {
  it('tact 19 s com passo 2380 mm dá 125,3 mm/s, como no texto do MDE', () => {
    expect(lineSpeed(19) * 1000).toBeCloseTo(125.3, 1);
  });

  it('o oval tem 2 retas de 8 m e curvas de 250 mm de raio', () => {
    expect(ovalLength()).toBeCloseTo(16 + Math.PI * 0.5, 6);
    expect(createOval().length).toBeCloseTo(ovalLength(), 6);
  });

  it('o processo de 42,99 s cabe nos 6 m úteis em todo o tact de 19 a 100 s', () => {
    for (const t of [19, 25, 30, 60, 100]) {
      expect(processDistance(t)).toBeLessThan(OVAL.useful);
      expect(endMargin(t).seconds).toBeGreaterThan(0);
    }
    expect(processDistance(19)).toBeCloseTo(5.385, 2);
  });

  it('o retorno real é mais longo que os 5158 mm da figura B e pede 5 boxes no tact de 19 s', () => {
    const c = cycleOf(19);
    expect(c.back.metres).toBeGreaterThan(CYCLE.mdeAdvance * 2);
    expect(c.total).toBeGreaterThan(CYCLE.mdeTotal);
    expect(c.need).toBe(5);
    expect(c.connectedMax).toBe(3);
  });
});

/** 2 min to fill the line, then `minutes` measured. */
function measure(tact: number, boxes: number, minutes = 30) {
  const sim = createLetSim({ tact, boxes });
  for (let i = 0; i < 30 * 120; i++) sim.step(1 / 30);
  sim.resetStats();
  let maxS = 0;
  for (let i = 0; i < 30 * 60 * minutes; i++) {
    sim.step(1 / 30);
    for (const b of sim.boxes) if (b.state === 'process') maxS = Math.max(maxS, b.s);
  }
  return { s: sim.stats, maxS, sim };
}

describe('Honda LET · simulação', () => {
  it('tact 19 s com 6 boxes: um box a cada 19 s, nenhuma moto sem box, folga entre carros > 0', () => {
    const { s, maxS } = measure(19, 6);
    expect(s.missed).toBe(0);
    expect(meanInterval(s)).toBeCloseTo(19, 1);
    expect(s.minGap).toBeGreaterThan(0);
    expect(s.lsHits).toBe(0);
    expect(maxS).toBeLessThan(S_LS);
    expect(s.maxConnected).toBe(3);
  });

  it('5 boxes ainda atendem o tact de 19 s; com 4, parte das motos passa sem box', () => {
    expect(measure(19, 5).s.missed).toBe(0);
    const four = measure(19, 4).s;
    expect(four.missed).toBeGreaterThan(0);
    expect(four.missed / four.motos).toBeCloseTo(0.2, 1);
  });

  it('no tact de 100 s, 3 boxes bastam', () => {
    expect(measure(100, 3).s.missed).toBe(0);
  });

  it('os boxes nunca se ultrapassam nem saem do oval', () => {
    const { sim } = measure(19, 6, 10);
    for (const b of sim.active()) { expect(b.s).toBeGreaterThanOrEqual(0); expect(b.s).toBeLessThan(L); }
  });
});
