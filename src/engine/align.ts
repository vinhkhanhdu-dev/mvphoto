// Lining up a picture someone else drew again with the photo it was drawn from. Pure functions.

/** The edges of a grey picture, softened and brought to mean 0 and spread 1, to compare pictures by. */
export function edgeMap(grey: Float32Array, w: number, h: number): Float32Array {
  const at = (x: number, y: number) => grey[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const edge = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      edge[y * w + x] = Math.hypot(gx, gy);
    }
  }
  // A 5 x 5 box, so that edges a pixel apart still meet.
  const soft = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let j = -2; j <= 2; j++) {
        for (let i = -2; i <= 2; i++) {
          const u = x + i;
          const v = y + j;
          if (u < 0 || v < 0 || u >= w || v >= h) continue;
          sum += edge[v * w + u];
          n++;
        }
      }
      soft[y * w + x] = sum / n;
    }
  }
  let mean = 0;
  for (const v of soft) mean += v;
  mean /= soft.length;
  let spread = 0;
  for (const v of soft) spread += (v - mean) ** 2;
  spread = Math.sqrt(spread / soft.length) || 1;
  return soft.map((v) => (v - mean) / spread);
}

/**
 * How far `b` has to move to lie on `a` (both edge maps of the same size), within `reach` pixels
 * either way, and how alike they are then: about 1 for the same picture, near 0 for unrelated ones.
 */
export function bestShift(a: Float32Array, b: Float32Array, w: number, h: number, reach: number) {
  let best = { dx: 0, dy: 0, score: -Infinity };
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      let sum = 0;
      let n = 0;
      for (let y = reach; y < h - reach; y++) {
        for (let x = reach; x < w - reach; x++) {
          sum += a[y * w + x] * b[(y - dy) * w + (x - dx)];
          n++;
        }
      }
      const score = sum / Math.max(1, n);
      if (score > best.score) best = { dx, dy, score };
    }
  }
  return best;
}
