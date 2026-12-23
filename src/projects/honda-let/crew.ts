// Honda LET · the three operators along the line, without any 3D.
//
// From the documents: A connects the 12 V cables at the start position and a second operator, B, reads the QR code.
// The documents only say "the operator disconnects"; A cannot do it (the end is ~6 m away and two more motorcycles have
// arrived by then), so C disconnects near the end (estimate, to confirm with Honda). Each one keeps the order along the
// line and never comes closer than SEPARATION to a neighbour: if a neighbour is in the way, it waits.
import { CYCLE, lineSpeed } from './config';
import { X_HOME, type Box, type LetSim } from './logic';

/** Smallest distance between two operators (centre to centre): shoulders ≈ 0.45 m plus a little room. */
export const SEPARATION = 0.6;
/** Walking speed (m/s). */
const WALK = 1.3;
/** Where each one stands when free, from the start of the line (+X) to the end (−X). */
export const CREW_HOME = [X_HOME + 0.45, X_HOME - 0.9, X_HOME - 5];
export const CREW_ROLES = ['Conexão', 'Leitura do QR', 'Desconexão'];

export interface CrewMember { x: number; target: number; working: boolean; walking: boolean; dir: number; jobs: number; busy: boolean }

export function createCrew(getSim: () => LetSim, getTest: () => number) {
  const crew: CrewMember[] = CREW_HOME.map(x => ({ x, target: x, working: false, walking: false, dir: 0, jobs: 0, busy: false }));
  const batteryX = (b: Box) => getSim().motoX(b.moto!) + 0.2;

  /** Target of each operator: the motorcycle they work on, or home. */
  function targets(): (number | null)[] {
    const sim = getSim(), test = getTest();
    const proc = sim.boxes.filter(b => b.state === 'process');
    const conn = proc.find(b => b.tp < CYCLE.connect);
    const qr = proc.find(b => b.tp > 0.8 && b.tp < CYCLE.connect + 2.5);
    // disconnection: walk there a little before the LET signals the end; a late operator only when the LS stops the line
    const ending = (b: Box) => (b.late ? sim.lsBox === b : b.tp >= test - CYCLE.disconnect - 3);
    const c = proc.filter(ending).sort((a, b) => b.tp - a.tp)[0];
    return [conn ? batteryX(conn) : null, qr ? sim.motoX(qr.moto!) - 0.45 : null, c ? batteryX(c) : null];
  }

  function step(dt: number) {
    const sim = getSim(), tg = targets(), lineV = sim.signals().lineRunning ? lineSpeed(sim.params.tact) : 0;
    crew.forEach((m, i) => {
      const job = tg[i];
      if (job !== null && !m.busy) m.jobs++;
      m.busy = job !== null;
      m.target = job ?? CREW_HOME[i];
      const dx = m.target - m.x, stepX = WALK * dt;
      let nx = Math.abs(dx) <= stepX ? m.target : m.x + Math.sign(dx) * stepX;
      // keep the order along the line and the distance to both neighbours (index 0 is the furthest toward +X)
      if (i > 0) nx = Math.min(nx, crew[i - 1].x - SEPARATION);
      if (i < crew.length - 1) nx = Math.max(nx, crew[i + 1].x + SEPARATION);
      const moved = nx - m.x;
      m.x = nx;
      // walking: moving faster than just following the line
      m.walking = Math.abs(moved) > Math.max(0.002, lineV * dt * 1.5);
      m.dir = m.walking ? Math.sign(moved) : 0;
      m.working = m.busy && Math.abs(m.target - m.x) < 0.2;
    });
  }

  /** Smallest distance between two neighbours right now. */
  const minDistance = () => Math.min(...crew.slice(1).map((m, i) => crew[i].x - m.x));
  return { crew, step, minDistance };
}
export type Crew = ReturnType<typeof createCrew>;
