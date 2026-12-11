import { describe, expect, it } from 'vitest';
import { BAY_X, CAMERA, CAM_X, LAYOUT, OPEN, PITCH, TRAYS_TOTAL, ZONES, allocateSlots, boxesPerTray, cameraCover, cameraFor, cameraPose, capacity, checkedArea, fullTrayKg, liftTime, project, reelsPerTray, splitTrays } from '../../src/projects/grid-eparts/model';

describe('Grid E-parts · trays, boxes and positions', () => {
  it('splits the 52 trays 80/20: 42 with KB-02 boxes, 10 with KB-04 boxes', () => {
    expect(splitTrays()).toEqual({ small: 42, large: 10 });
    expect(LAYOUT.trays.small + LAYOUT.trays.large).toBe(TRAYS_TOTAL);
  });

  it('boxes per tray follow from the box size, reels per box from the box drawing (12 × 7″, 5 × 13″/15″)', () => {
    expect(LAYOUT.perBox).toEqual({ small: 12, large: 5 });
    expect(reelsPerTray(LAYOUT, 'small')).toBe(boxesPerTray(LAYOUT, 'small') * 12);
    expect(capacity(LAYOUT, 'large')).toBe(10 * reelsPerTray(LAYOUT, 'large'));
    expect(fullTrayKg(LAYOUT, 'small')).toBeLessThan(400);
  });

  it('every tray has its own place, out of the opening window, without overlapping', () => {
    const slots = allocateSlots(LAYOUT);
    expect(slots).toHaveLength(52);
    expect(slots.filter(s => s.kind === 'small')).toHaveLength(42);
    for (const z of new Set(slots.map(s => s.z))) {
      const col = slots.filter(s => s.z === z).sort((a, b) => a.y - b.y);
      for (let i = 1; i < col.length; i++) expect(col[i].y - col[i - 1].y).toBeGreaterThanOrEqual(PITCH[col[i - 1].kind] - 1e-6);
      for (const s of col) {
        const top = s.y + PITCH[s.kind];
        expect(top <= OPEN.y0 + 1e-6 || s.y >= ZONES.upper[0] - 1e-6).toBe(true);
        expect(top).toBeLessThanOrEqual(ZONES.upper[1] + 1e-6);
      }
    }
  });

  it('lift time: triangular profile on short moves, trapezoidal on long ones', () => {
    expect(liftTime(0, 1)).toBe(0);
    expect(liftTime(0.3, 1, 1.5)).toBeCloseTo(2 * Math.sqrt(0.3 / 1.5), 6);
    expect(liftTime(6, 1, 1.5)).toBeCloseTo(6 + 1 / 1.5, 6);
  });
});

describe('Grid E-parts · cameras (ZLKC VM0828MP10, crossed, as in the test at Denso)', () => {
  it('stand 1.5 m from the inner side walls and cross: the right camera watches the left half', () => {
    expect(BAY_X - CAM_X).toBeCloseTo(CAMERA.fromWall, 6);
    expect(cameraFor(-1)).toBe(1);
    expect(cameraFor(1)).toBe(-1);
    // each camera looks across the centre, down at the tray
    for (const sx of [1, -1] as const) { const p = cameraPose(sx); expect(Math.sign(p.dir[0])).toBe(-sx); expect(p.dir[1]).toBeLessThan(0); expect(p.dir[2]).toBe(0); }
  });

  it('see the whole of their half (box openings, reel tops and the hand over them, 4% inside the image) and only a strip of the other half', () => {
    for (const k of ['small', 'large'] as const) {
      const c = cameraCover(LAYOUT, k);
      expect(c.boxes).toBe(boxesPerTray(LAYOUT, k));
      expect(c.full).toBe(c.boxes);
      expect(c.reels).toBe(c.boxes);
      expect(c.hands).toBe(c.boxes);
      expect(c.margin).toBeGreaterThanOrEqual(0.04); // mounting tolerance
      expect(c.other).toBeLessThanOrEqual(0.35); // only a strip of the first box of the other half (box 8)
    }
  });

  it('the volume drawn by "Campo de visão" (centre to end of the half, openings to hand height) lies inside the angle of view of the lens', () => {
    for (const sx of [1, -1] as const) for (const q of checkedArea(sx)) {
      const p = project(cameraPose(sx), q)!;
      expect(Math.abs(p[0])).toBeLessThanOrEqual(1);
      expect(Math.abs(p[1])).toBeLessThanOrEqual(1);
    }
  });

  it('the far end of the half is on the image, the camera itself is not', () => {
    const cam = cameraPose(1);
    const far = project(cam, [-1.9, 0.1, 0.3])!;
    expect(Math.abs(far[0])).toBeLessThanOrEqual(1);
    expect(Math.abs(far[1])).toBeLessThanOrEqual(1);
    expect(project(cam, [cam.pos[0] + 0.5, cam.pos[1], cam.pos[2]])).toBeNull(); // behind it
    expect(OPEN.y).toBeGreaterThan(0);
  });
});
