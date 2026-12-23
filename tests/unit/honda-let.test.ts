import { describe, expect, it } from 'vitest';
import { createOval } from '../../src/projects/honda-let/cell';
import { CYCLE, OVAL, cycleOf, endMargin, lineSpeed, ovalLength, processDistance } from '../../src/projects/honda-let/config';

describe('Honda LET · cálculo do ciclo', () => {
  it('tact 19 s com passo 2380 mm dá 125,3 mm/s, como no texto do MDE', () => {
    expect(lineSpeed(19) * 1000).toBeCloseTo(125.3, 1);
  });

  it('o oval tem 2 retas de 8 m e curvas de 250 mm de raio', () => {
    expect(ovalLength()).toBeCloseTo(16 + Math.PI * 0.5, 6);
    expect(createOval().length).toBeCloseTo(ovalLength(), 6);
  });

  it('o teste de 42,99 s cabe nos 6 m úteis em todo o tact de 19 a 100 s', () => {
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
    expect(c.need).toBeLessThanOrEqual(OVAL.boxes);
    expect(c.connectedMax).toBe(3);
  });
});
