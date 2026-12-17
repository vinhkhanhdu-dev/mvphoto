import { describe, expect, it } from 'vitest';
import type { Plane } from './math';
import { findSky, skyExtent } from './sky';

const [W, H] = [200, 160];
function photo(colour: (x: number, y: number) => number[]) {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  const guide: Plane = { w: W, h: H, data: new Float32Array(W * H) };
  const person: Plane = { w: W, h: H, data: new Float32Array(W * H) };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const inBody = Math.hypot(x - 100, y - 110) < 40;
      const [r, g, b] = inBody ? [200, 150, 120] : colour(x, y);
      rgba.set([r, g, b], i * 4);
      guide.data[i] = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
      person.data[i] = inBody ? 1 : 0;
    }
  }
  return { rgba, guide, person };
}
const at = (p: Plane, x: number, y: number) => p.data[y * W + x];

describe('findSky', () => {
  it('takes the blue above the land, and neither the land nor the person', () => {
    const { rgba, guide, person } = photo((x, y) =>
      Math.hypot(x - 40, y - 35) < 14 ? [250, 250, 250] : y < 80 ? [90 + y, 150 + y / 2, 235] : (x * 7 + y * 13) % 5 < 2 ? [40, 90, 30] : [90, 140, 60],
    );
    const sky = findSky(rgba, guide, person);
    expect(at(sky, 20, 20)).toBeGreaterThan(0.9);
    expect(at(sky, 40, 35)).toBeGreaterThan(0.9); // a white cloud with a hard rim
    expect(at(sky, 180, 60)).toBeGreaterThan(0.9);
    expect(at(sky, 20, 130)).toBeLessThan(0.1);
    expect(at(sky, 100, 110)).toBeLessThan(0.05);

    const mask = new Uint8Array(W * H * 4);
    sky.data.forEach((v, i) => (mask[i * 4] = v * 255));
    expect(skyExtent(mask, W, H)).toBeGreaterThan(0.45);
    expect(skyExtent(mask, W, H)).toBeLessThan(0.58);
  });

  it('finds no sky in a dark studio, or in blue that does not reach the top', () => {
    const studio = photo(() => [96, 90, 84]);
    expect(Math.max(...findSky(studio.rgba, studio.guide, studio.person).data)).toBe(0);
    const pool = photo((_, y) => (y > 120 ? [60, 140, 230] : [70, 60, 50]));
    expect(Math.max(...findSky(pool.rgba, pool.guide, pool.person).data)).toBe(0);
    expect(skyExtent(new Uint8Array(W * H * 4), W, H)).toBe(0);
  });
});
