import { describe, expect, it } from 'vitest';
import type { Point } from './edit';
import { alignPoints, ID_SPECS, keepConnected, keyOut, measureHead, misfit, place, planSheet, setDensity, sheetSpots, SHEETS } from './idspec';

const apply = (m: readonly number[], [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** An upright head of 300 px with its crown at (500, 200), turned about the origin. */
function face(roll: number) {
  const [cos, sin] = [Math.cos(roll), Math.sin(roll)];
  const turn = ([x, y]: Point): Point => [(x * cos - y * sin) / 1000, (x * sin + y * cos) / 1000];
  const points: Point[] = Array.from({ length: 478 }, () => turn([500, 380]));
  points[33] = turn([440, 360]);
  points[263] = turn([560, 360]);
  points[234] = turn([400, 380]);
  points[454] = turn([600, 380]);
  points[10] = turn([500, 270]);
  points[152] = turn([500, 500]);
  const mask = (x: number, y: number) => {
    const [u, v] = [x * cos + y * sin, -x * sin + y * cos];
    return v > 200 && u > 300 && u < 700 ? 1 : 0;
  };
  return measureHead({ points, width: 0.2 }, 1000, mask);
}

describe('id photos', () => {
  it.each([0, 0.2, -0.15])('puts a head tilted by %f upright where the papers want it', (roll) => {
    const head = face(roll);
    expect(head.roll).toBeCloseTo(roll, 5);
    expect(Math.abs(head.height - 300)).toBeLessThan(3);
    for (const spec of ID_SPECS) {
      const [w, h] = [spec.w * 10, spec.h * 10];
      const m = place(head, spec, w, h);
      const [crown, chin] = [apply(m, head.crown), apply(m, head.chin)];
      expect(crown[0]).toBeCloseTo(w / 2, 4);
      expect(chin[0]).toBeCloseTo(w / 2, 4);
      expect(crown[1]).toBeCloseTo(spec.top * h, 4);
      expect(chin[1]).toBeCloseTo((spec.top + spec.head) * h, 4);
    }
  });

  it('fills a sheet without leaving the paper or overlapping', () => {
    expect(planSheet(SHEETS[0], { w: 30, h: 40 })).toMatchObject({ cols: 3, rows: 3 });
    expect(planSheet(SHEETS[0], { w: 40, h: 60 })).toMatchObject({ cols: 2, rows: 2 });
    for (const paper of SHEETS)
      for (const photo of ID_SPECS) {
        const plan = planSheet(paper, photo);
        const spots = sheetSpots(plan, photo);
        expect(spots.length).toBeGreaterThan(1);
        for (const [x, y] of spots) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + photo.w).toBeLessThanOrEqual(plan.w);
          expect(y + photo.h).toBeLessThanOrEqual(plan.h);
        }
      }
  });

  it('drops people who stand apart', () => {
    const mask = Uint8Array.from([255, 255, 0, 255, 255, 40, 0, 255]);
    keepConnected(mask, 1, 0, 4, 2, 0, 0);
    expect([...mask]).toEqual([255, 255, 0, 0, 255, 40, 0, 0]);
  });

  it('finds the transform between two sets of points', () => {
    const from: Point[] = [[0, 0], [10, 0], [4, 7]];
    const m = [0.8, 0.3, -0.3, 0.8, 12, -5];
    const found = alignPoints(from, from.map((p) => apply(m, p)));
    found.forEach((v, i) => expect(v).toBeCloseTo(m[i], 6));
  });

  it('writes the print size into a JPEG', () => {
    const jpeg = new Uint8Array(30);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);
    expect([...setDensity(jpeg, 300).slice(13, 18)]).toEqual([1, 1, 44, 1, 44]);
  });
});

describe('taking the studio backdrop off', () => {
  const size = 40;
  const back = [8, 244, 14];
  const hair = [60, 40, 30];
  /** Backdrop everywhere, with a solid square and one half-covered column beside it. */
  const picture = (bg: number[]) => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const [x, y] = [i % size, Math.floor(i / size)];
      const solid = y < 15 || x < 10 || x > 30 ? 0 : x === 10 ? 0.5 : 1;
      data.set([0, 1, 2].map((c) => hair[c] * solid + bg[c] * (1 - solid)).concat(255), i * 4);
    }
    return data;
  };
  const pixel = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];

  it('clears the backdrop, keeps the person and gives the edge its own colour', () => {
    const data = picture(back);
    expect(keyOut(data, size, size, 'green')).toBe(true);
    expect(pixel(data, 2, 2)[3]).toBe(0);
    expect(pixel(data, 20, 25)).toEqual([...hair, 255]);
    const edge = pixel(data, 10, 25);
    expect(edge[3]).toBeGreaterThan(90);
    expect(edge[3]).toBeLessThan(165);
    expect(edge[1]).toBeLessThanOrEqual(Math.max(edge[0], edge[2]));
  });

  it('refuses a backdrop that is not the one asked for', () => {
    expect(keyOut(picture([230, 230, 230]), size, size, 'green')).toBe(false);
    expect(keyOut(picture(back), size, size, 'blue')).toBe(false);
  });
});

it('tells the same face moved from another face', () => {
  const from: Point[] = [[0, 0], [100, 0], [50, 60], [50, 120]];
  const moved = from.map(([x, y]): Point => [2 * x + 30, 2 * y - 5]);
  expect(misfit(from, moved, alignPoints(from, moved), 200)).toBeCloseTo(0);
  moved[3] = [130, 320];
  expect(misfit(from, moved, alignPoints(from, moved), 200)).toBeGreaterThan(0.05);
});
