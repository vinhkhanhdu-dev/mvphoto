// Finding the sky of a photo, and the skies it can be swapped for. No DOM, no WebGL.
import { guidedFilter, resizePlane, type Plane } from './math';

/** Skies drawn by the SKY shader. Colours are hex; `clouds` is how much of the sky they cover. */
export const SKIES = {
  clear: { label: 'Trời xanh', top: '#2f6fd0', horizon: '#bcd9f2', cloud: '#ffffff', shade: '#c9d3df', clouds: 0.4, scale: 3 },
  fluffy: { label: 'Mây bồng', top: '#3b82d6', horizon: '#cfe4f5', cloud: '#ffffff', shade: '#b4c1d1', clouds: 0.62, scale: 2.2 },
  sunset: { label: 'Hoàng hôn', top: '#3a4a8c', horizon: '#ffb066', cloud: '#ffd3a6', shade: '#b0567a', clouds: 0.52, scale: 2.6 },
  dusk: { label: 'Chạng vạng', top: '#141a3c', horizon: '#c56a8a', cloud: '#e59aa8', shade: '#3a2f5c', clouds: 0.42, scale: 2.8 },
  overcast: { label: 'U ám', top: '#8d97a3', horizon: '#c9cfd6', cloud: '#e3e6ea', shade: '#7d8791', clouds: 0.85, scale: 2 },
} as const;
export type SkyPreset = keyof typeof SKIES;

/** What replaces the sky: nothing, a drawn sky, or a picture of the user's. */
export interface Sky {
  kind: 'none' | SkyPreset | 'image';
  imageId: string | null;
  /** How much of the new sky shows, 0..100. */
  amount: number;
  /** Slides the clouds sideways, -100..100. */
  shift: number;
}
export const NO_SKY: Sky = { kind: 'none', imageId: null, amount: 100, shift: 0 };

const GRID = 192;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ramp = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Solves a small system of equations in place; the last column holds the right side. */
function solve(m: number[][]): number[] {
  const n = m.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * For each column, the row the sky ends at: one line from the left side to the right that keeps
 * to strong edges with another colour below, crosses few edges on its way down and seldom jumps.
 * That holds where the edge itself is faint, such as a horizon in the glare of the sun.
 */
function skyline(rgb: Float32Array, light: Uint8Array, body: Float32Array, gw: number, gh: number): Int32Array {
  const at = (x: number, y: number, c: number) => rgb[(y * gw + x) * 3 + c];
  const band = Math.max(3, Math.round(gh * 0.07));
  const score = new Float32Array((gh + 1) * gw);
  const sums = new Float64Array((gh + 1) * 3);
  const lights = new Float64Array(gh + 1);
  for (let x = 0; x < gw; x++) {
    for (let y = 0; y < gh; y++) {
      for (let c = 0; c < 3; c++) sums[(y + 1) * 3 + c] = sums[y * 3 + c] + at(x, y, c);
      lights[y + 1] = lights[y] + light[y * gw + x];
    }
    let crossed = 0;
    for (let y = 1; y < gh; y++) {
      if (body[y * gw + x] > 0.3) {
        // The sky goes on behind people, whatever clouds there are above them: the columns
        // beside them decide where it ends.
        score[y * gw + x] = 0.15;
        continue;
      }
      const [from, to] = [Math.max(0, y - band), Math.min(gh, y + band)];
      let [edge, apart, darker] = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        edge = Math.max(edge, Math.abs(at(x, y, c) - at(x, y - 1, c)));
        const d = (sums[y * 3 + c] - sums[from * 3 + c]) / (y - from) - (sums[to * 3 + c] - sums[y * 3 + c]) / (to - y);
        apart = Math.max(apart, Math.abs(d));
        darker += d / 3;
      }
      // Light blue or white below the edge as well: the rim of a cloud, not the end of the sky.
      const strong = ramp(0.008, 0.09, edge) * (1 - 0.85 * ramp(0.6, 1, (lights[to] - lights[y]) / (to - y)));
      score[y * gw + x] = strong * (0.15 + ramp(0.02, 0.22, apart) * (darker > 0 ? 1 : 0.6)) - crossed;
      crossed += 0.3 * strong * ramp(0.01, 0.2, apart);
    }
    score[gh * gw + x] = -crossed - 0.1;
  }

  const [step, most] = [0.05, 0.9]; // what a jump costs per row, and at most
  const from = new Int32Array((gh + 1) * gw);
  let total = Float32Array.from({ length: gh + 1 }, (_, y) => score[y * gw]);
  for (let x = 1; x < gw; x++) {
    const reach = total.slice();
    const origin = Int32Array.from(reach, (_, y) => y);
    let top = 0;
    for (let y = 1; y <= gh; y++) {
      if (total[y] > total[top]) top = y;
      if (reach[y - 1] - step > reach[y]) [reach[y], origin[y]] = [reach[y - 1] - step, origin[y - 1]];
    }
    for (let y = gh - 1; y >= 0; y--) if (reach[y + 1] - step > reach[y]) [reach[y], origin[y]] = [reach[y + 1] - step, origin[y + 1]];
    const next = new Float32Array(gh + 1);
    for (let y = 0; y <= gh; y++) {
      const jump = total[top] - most > reach[y];
      from[y * gw + x] = jump ? top : origin[y];
      next[y] = (jump ? total[top] - most : reach[y]) + score[y * gw + x];
    }
    total = next;
  }
  const line = new Int32Array(gw);
  let y = total.indexOf(Math.max(...total));
  for (let x = gw - 1; x >= 0; x--) {
    line[x] = y;
    y = from[y * gw + x];
  }
  return line;
}

/**
 * The sky of a photo, 0..1 per pixel: what lies above the skyline, without the people and whatever
 * else stands in it. Empty when that does not look like a sky. A pale wall may pass for one.
 */
export function findSky(rgba: Uint8ClampedArray, guide: Plane, person: Plane): Plane {
  const { w, h } = guide;
  const none = { w, h, data: new Float32Array(w * h) };
  const k = Math.min(1, GRID / Math.max(w, h));
  const [gw, gh] = [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))];
  const n = gw * gh;
  const rgb = new Float32Array(n * 3);
  const body = resizePlane(person, gw, gh).data;
  // The person finder now and then takes a patch of cloud for somebody: only the big parts count.
  const keep = new Float32Array(n);
  const part = new Int32Array(n).fill(-1);
  for (let start = 0; start < n; start++) {
    if (body[start] < 0.3 || part[start] >= 0) continue;
    const cells = [start];
    part[start] = start;
    for (let at = 0; at < cells.length; at++) {
      const i = cells[at];
      for (const j of [i % gw ? i - 1 : -1, (i + 1) % gw ? i + 1 : -1, i - gw, i + gw]) {
        if (j < 0 || j >= n || body[j] < 0.3 || part[j] >= 0) continue;
        part[j] = start;
        cells.push(j);
      }
    }
    if (cells.length >= n * 0.01) for (const i of cells) keep[i] = 1;
  }
  for (let i = 0; i < n; i++) body[i] *= keep[i] || (body[i] < 0.3 ? 1 : 0);
  for (let y = 0; y < gh; y++) {
    const [y0, y1] = [Math.floor((y * h) / gh), Math.max(Math.floor((y * h) / gh) + 1, Math.floor(((y + 1) * h) / gh))];
    for (let x = 0; x < gw; x++) {
      const [x0, x1] = [Math.floor((x * w) / gw), Math.max(Math.floor((x * w) / gw) + 1, Math.floor(((x + 1) * w) / gw))];
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += rgba[(v * w + u) * 4 + c];
        rgb[(y * gw + x) * 3 + c] = sum / ((y1 - y0) * (x1 - x0) * 255);
      }
    }
  }

  const tone = new Uint8Array(n); // 1: blue, or bright and pale
  const light = new Uint8Array(n); // 1: that, and bright enough for clouds and the air between them
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
    const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
    const sat = hi ? (hi - lo) / hi : 0;
    tone[i] = (b === hi && b > r * 1.08 && sat > 0.1 && hi > 0.3) || (hi > 0.74 && sat < 0.22) ? 1 : 0;
    light[i] = tone[i] && hi > 0.82 ? 1 : 0;
  }
  const line = skyline(rgb, light, body, gw, gh);

  // The colour of this sky as a smooth surface, fitted again without what does not belong to it.
  const above = new Uint8Array(n);
  let [count, toned] = [0, 0];
  for (let i = 0; i < n; i++) {
    if (Math.floor(i / gw) >= line[i % gw] || body[i] >= 0.3) continue;
    above[i] = 1;
    count++;
    toned += tone[i];
  }
  if (count < n * 0.015) return none;
  const t = new Float64Array(6);
  const terms = (i: number) => {
    const [x, y] = [(i % gw) / gw, Math.floor(i / gw) / gh];
    t[0] = 1;
    t[1] = x;
    t[2] = y;
    t[3] = x * x;
    t[4] = x * y;
    t[5] = y * y;
  };
  const brighter = new Uint8Array(n); // 1: lighter than this sky should be there, as the sun and clouds are
  const off = new Float32Array(n);
  let spread = 1;
  let model: number[][] = [];
  for (let round = 0; round < 4; round++) {
    const sums = [0, 1, 2].map(() => Array.from({ length: 6 }, (_, r) => Array.from({ length: 7 }, (_, c) => (r === c ? 1e-3 : 0))));
    for (let i = 0; i < n; i++) {
      if (!above[i] || (round && off[i] > spread * 2)) continue;
      terms(i);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 6; r++) {
        for (let q = 0; q < 6; q++) sums[c][r][q] += t[r] * t[q];
        sums[c][r][6] += t[r] * rgb[i * 3 + c];
      }
    }
    model = sums.map(solve);
    const all: number[] = [];
    for (let i = 0; i < n; i++) {
      terms(i);
      let [far, more] = [0, 0];
      for (let c = 0; c < 3; c++) {
        let d = rgb[i * 3 + c];
        for (let r = 0; r < 6; r++) d -= model[c][r] * t[r];
        far = Math.max(far, Math.abs(d));
        more += d;
      }
      off[i] = far;
      brighter[i] = more > 0 ? 1 : 0;
      if (above[i]) all.push(off[i]);
    }
    spread = Math.max(0.03, all.sort((a, b) => a - b)[Math.floor(all.length * 0.6)]);
  }

  // Blue, white and grey are the usual skies. Any other colour has to glow towards the horizon,
  // as at sunset: a wall or a curtain behind somebody does not.
  const colour = (y: number) => model.map((m) => m[0] + m[1] / 2 + m[2] * y + m[3] / 4 + (m[4] * y) / 2 + m[5] * y * y);
  const low = [...line].sort((a, b) => a - b)[Math.floor(gw * 0.6)] / gh;
  const [overhead, horizon] = [colour(0), colour(low)];
  const glow = Math.max(...horizon) - Math.max(...overhead);
  if (toned < count * 0.5 && !(glow > 0.15 && Math.max(...horizon) > 0.5)) return none;

  // A branch over the sky ends the line early: look a little further down, as far as the columns
  // on both sides of it go. A slope that only rises to one side is left alone.
  // A column whose line stops on somebody's head says nothing about how far down the sky goes.
  const reach = Math.round(gw * 0.12);
  const open = Int32Array.from(line, (y, x) => {
    for (let v = y; v < Math.min(gh, y + 3); v++) if (body[v * gw + x] >= 0.3) return -1;
    return y;
  });
  const sky = new Float32Array(n);
  for (let x = 0; x < gw; x++) {
    let [left, right] = [-1, -1];
    for (let u = Math.max(0, x - reach); u < x; u++) left = Math.max(left, open[u]);
    for (let u = x + 1; u <= Math.min(gw - 1, x + reach); u++) right = Math.max(right, open[u]);
    const edge = x < reach || x >= gw - reach || left < 0 || right < 0;
    const deep = Math.max(line[x], edge ? Math.max(left, right) : Math.min(left, right));
    // Above a head the line has nothing to go by and may stop at a cloud: there the columns
    // beside it say where the sky ends.
    let end = line[x];
    for (let y = line[x]; y < deep; y++) if (body[y * gw + x] >= 0.3) end = deep;
    if (open[x] < 0) for (let y = line[x]; y < gh && body[y * gw + x] < 0.3; y++) end = Math.max(end, y + 1);
    for (let y = 0; y < Math.max(deep, end); y++) {
      const i = y * gw + x;
      if (body[i] >= 0.3) continue;
      // The sun on the horizon is the brightest thing there, and is sky too.
      const sun = Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) > 0.9;
      const near = off[i] < (y < end ? Math.max(0.1, spread * 3) : Math.max(0.05, spread * 1.5));
      sky[i] = near || sun || (y < end && (tone[i] || brighter[i])) ? 1 : 0;
    }
  }

  // Between a head and the shoulders, and under the ears, the sky is cut off from the columns
  // above. It is reached from the side, as far down as the sky goes in the columns around.
  const nearBody = new Uint8Array(n);
  const pad = Math.max(2, Math.round(gw * 0.04));
  for (let i = 0; i < n; i++) {
    if (body[i] < 0.3) continue;
    const [x, y] = [i % gw, Math.floor(i / gw)];
    for (let v = Math.max(0, y - pad); v <= Math.min(gh - 1, y + pad); v++)
      for (let u = Math.max(0, x - pad); u <= Math.min(gw - 1, x + pad); u++) nearBody[v * gw + u] = 1;
  }
  const lowest = Int32Array.from(line, (_, x) => {
    let y = 0;
    for (let u = Math.max(0, x - reach); u <= Math.min(gw - 1, x + reach); u++) y = Math.max(y, line[u]);
    return y;
  });
  const grow: number[] = [];
  for (let i = 0; i < n; i++) if (sky[i]) grow.push(i);
  for (let at = 0; at < grow.length; at++) {
    const i = grow[at];
    for (const j of [i % gw ? i - 1 : -1, (i + 1) % gw ? i + 1 : -1, i - gw, i + gw]) {
      if (j < 0 || j >= n || sky[j] || !nearBody[j] || body[j] >= 0.3 || Math.floor(j / gw) >= lowest[j % gw]) continue;
      if (!(tone[j] || brighter[j] || off[j] < Math.max(0.1, spread * 3))) continue;
      sky[j] = 1;
      grow.push(j);
    }
  }

  // The photo's own edges put the border where the roofs and the leaves are.
  const fine = guidedFilter(guide, resizePlane({ w: gw, h: gh, data: sky }, w, h), Math.max(w, h) * 0.012, 1e-3);
  const kept = resizePlane({ w: gw, h: gh, data: Float32Array.from(keep, (v, i) => v || (part[i] < 0 ? 1 : 0)) }, w, h).data;
  for (let i = 0; i < fine.data.length; i++) {
    // Up to the middle of the person's soft edge, so no rim of the old sky is left around hair.
    fine.data[i] = clamp01(fine.data[i]) * (1 - ramp(0.45, 0.85, person.data[i] * clamp01(kept[i])));
  }
  return fine;
}

/** How far down the frame the sky reaches, 0..1, from a mask with the sky in its first channel. */
export function skyExtent(mask: Uint8Array, w: number, h: number): number {
  const step = Math.max(1, Math.floor(w / 128));
  for (let y = h - 1; y >= 0; y -= 2) {
    let seen = 0;
    for (let x = 0; x < w; x += step) if (mask[(y * w + x) * 4] > 128) seen++;
    if (seen * step > w * 0.04) return (y + 1) / h;
  }
  return 0;
}
