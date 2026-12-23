import { describe, expect, it } from 'vitest';
import { createOval } from '../../src/projects/honda-let/cell';
import { CYCLE, OVAL, cycleOf, endMargin, lineSpeed, ovalLength, processDistance } from '../../src/projects/honda-let/config';
import { CREW_HOME, SEPARATION, createCrew } from '../../src/projects/honda-let/crew';
import { L, LS_RELEASE, SWAP_TIME, S_LS, createLetSim, meanInterval } from '../../src/projects/honda-let/logic';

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

/** A line already running for 2 minutes. */
function warm(boxes = 6) {
  const sim = createLetSim({ tact: 19, boxes });
  for (let i = 0; i < 30 * 120; i++) sim.step(1 / 30);
  sim.resetStats();
  return sim;
}
const run = (sim: ReturnType<typeof createLetSim>, seconds: number) => { for (let i = 0; i < 30 * seconds; i++) sim.step(1 / 30); };

describe('Honda LET · eventos do MDE', () => {
  it('cabo preso: aviso sonoro perto do fim, a esteira para no LS e retoma sozinha depois da desconexão', () => {
    const sim = warm();
    expect(sim.cableStuck()).toBe(true);
    const late = sim.boxes.find(b => b.late)!;
    let buzzed = false, stopped = false;
    for (let i = 0; i < 30 * 60 && (late.late || !stopped); i++) {
      sim.step(1 / 30);
      const g = sim.signals();
      if (g.buzzer) buzzed = true;
      if (!g.lineRunning) { stopped = true; expect(g.fault).toBe(true); expect(sim.lsBox).toBe(late); }
    }
    expect(buzzed).toBe(true);
    expect(stopped).toBe(true);
    expect(sim.stats.lsHits).toBe(1);
    expect(late.s).toBeCloseTo(S_LS, 6);
    expect(sim.signals().lineRunning).toBe(true);
    expect(sim.stats.stopByLetT).toBeGreaterThan(LS_RELEASE - 0.1);
    run(sim, 300);
    expect(sim.stats.missed).toBe(0);
  });

  it('parada da esteira: os boxes conectados param junto e retomam junto', () => {
    const sim = warm();
    sim.holdLine(true);
    // the LET test keeps its own clock: a box may still finish while the line stands; those still connected do not move
    const before = new Map(sim.boxes.filter(b => b.state === 'process').map(b => [b.id, b.s]));
    run(sim, 10);
    const still = sim.boxes.filter(b => b.state === 'process' && before.has(b.id));
    expect(still.length).toBeGreaterThan(0);
    for (const b of still) expect(b.s).toBe(before.get(b.id));
    expect(sim.signals().lineRunning).toBe(false);
    expect(sim.signals().fault).toBe(false);
    sim.holdLine(false);
    run(sim, 300);
    expect(sim.stats.missed).toBe(0);
    expect(sim.stats.stopByLetT).toBe(0);
  });

  it('falha no troller: o box sai no set up, a linha segue com 5 sem perder moto, e ele volta trocado', () => {
    const sim = warm();
    sim.trolleyFault();
    let swapped = false;
    for (let i = 0; i < 30 * (SWAP_TIME + 120); i++) {
      sim.step(1 / 30);
      if (sim.boxes.some(b => b.state === 'swap')) { swapped = true; expect(sim.signals().setup).toBe(true); }
    }
    expect(swapped).toBe(true);
    expect(sim.stats.swaps).toBe(1);
    expect(sim.stats.missed).toBe(0);
    expect(sim.boxes.every(b => !b.fault && b.state !== 'swap')).toBe(true);
    expect(sim.stats.minGap).toBeGreaterThan(0);
  });

  it('incêndio: trilho desligado e esteira parada; só volta depois de normalizar e rearmar', () => {
    const sim = warm();
    sim.fire(true);
    const s0 = sim.boxes.map(b => b.s);
    run(sim, 5);
    expect(sim.boxes.map(b => b.s)).toEqual(s0);
    expect(sim.signals().railPower).toBe(false);
    expect(sim.rearm()).toBe(false); // the signal is still there
    sim.fire(false);
    run(sim, 2);
    expect(sim.signals().lineRunning).toBe(false);
    expect(sim.rearm()).toBe(true);
    expect(sim.signals().lineRunning).toBe(true);
    expect(sim.signals().railPower).toBe(true);
  });

  it('emergência: tudo para; volta com destravar e rearme', () => {
    const sim = warm();
    sim.emergency(true);
    const d0 = sim.d;
    run(sim, 5);
    expect(sim.d).toBe(d0);
    expect(sim.signals().fault).toBe(true);
    sim.emergency(false);
    expect(sim.signals().lineRunning).toBe(false);
    expect(sim.rearm()).toBe(true);
    run(sim, 5);
    expect(sim.d).toBeGreaterThan(d0);
  });
});

describe('Honda LET · operadores', () => {
  for (const tact of [19, 30, 100]) {
    it(`tact ${tact} s: os 3 trabalham e nunca ficam a menos de ${SEPARATION} m um do outro`, () => {
      const sim = createLetSim({ tact });
      const crew = createCrew(() => sim, () => sim.params.test);
      let min = Infinity;
      for (let i = 0; i < 30 * 60 * 10; i++) {
        sim.step(1 / 30); crew.step(1 / 30);
        min = Math.min(min, crew.minDistance());
        if (i === 30 * 120) sim.cableStuck(); // also with a box stopped at the LS
      }
      expect(min).toBeGreaterThanOrEqual(SEPARATION - 1e-9);
      for (const m of crew.crew) expect(m.jobs).toBeGreaterThan(1);
      expect(CREW_HOME).toHaveLength(3);
    });
  }
});
