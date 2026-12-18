import { describe, expect, it } from 'vitest';
import { bestShift, edgeMap } from './align';

const W = 64;
const H = 48;
/** Rectangles and a disc, moved by (dx, dy). */
function scene(dx: number, dy: number) {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x - dx;
      const v = y - dy;
      let value = 0.2;
      if (u > 10 && u < 26 && v > 8 && v < 30) value = 0.8;
      if ((u - 44) ** 2 + (v - 24) ** 2 < 81) value = 0.5;
      g[y * W + x] = value;
    }
  }
  return g;
}

describe('lining up a picture drawn again', () => {
  it('finds no shift for the same picture, and calls it alike', () => {
    const a = edgeMap(scene(0, 0), W, H);
    const hit = bestShift(a, a, W, H, 4);
    expect([hit.dx, hit.dy]).toEqual([0, 0]);
    expect(hit.score).toBeGreaterThan(0.9);
  });

  it('finds how far the drawn picture has to move back', () => {
    const a = edgeMap(scene(0, 0), W, H);
    const b = edgeMap(scene(3, -2), W, H);
    const hit = bestShift(a, b, W, H, 5);
    // b sits 3 to the right and 2 up: drawn 3 to the left and 2 down, it lies on a.
    expect([hit.dx, hit.dy]).toEqual([-3, 2]);
  });

  it('scores an unrelated picture low', () => {
    const a = edgeMap(scene(0, 0), W, H);
    const noise = new Float32Array(W * H).map((_, i) => ((i * 2654435761) % 1000) / 1000);
    expect(bestShift(a, edgeMap(noise, W, H), W, H, 3).score).toBeLessThan(0.3);
  });
});
