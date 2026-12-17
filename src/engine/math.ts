// Pure maths shared by the renderer, the analysis step and the UI. No DOM, no WebGL.
import { HSL_COLORS, type Crop, type Heal, type Params, type PersonEdit, type Point } from './edit';

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- geometry

const isSideways = (crop: Crop) => crop.turns % 2 !== 0;

/** Photo size after quarter turns, before cropping. */
export const orientedSize = (w: number, h: number, crop: Crop): [number, number] =>
  isSideways(crop) ? [h, w] : [w, h];

export function outputSize(w: number, h: number, crop: Crop): [number, number] {
  const [ow, oh] = orientedSize(w, h, crop);
  return [Math.max(1, Math.round(ow * crop.w)), Math.max(1, Math.round(oh * crop.h))];
}

/** Maps an output coordinate (0..1, origin top-left) to a source coordinate. */
export function outputToSource(u: number, v: number, w: number, h: number, crop: Crop): Point {
  const [ow, oh] = orientedSize(w, h, crop);
  let x = (crop.x + u * crop.w - 0.5) * ow;
  let y = (crop.y + v * crop.h - 0.5) * oh;
  if (crop.flipH) x = -x;
  if (crop.flipV) y = -y;
  // Straightening zooms in just enough that no empty corner shows.
  const a = (crop.angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const zoom = cos + Math.abs(sin) * Math.max(ow / oh, oh / ow);
  [x, y] = [(x * cos + y * sin) / zoom, (-x * sin + y * cos) / zoom];
  for (let i = 0; i < crop.turns; i++) [x, y] = [y, -x];
  return [x / w + 0.5, y / h + 0.5];
}

/** The same mapping as a column-major mat3 for GLSL. */
export function outputToSourceMatrix(w: number, h: number, crop: Crop): number[] {
  const o = outputToSource(0, 0, w, h, crop);
  const i = outputToSource(1, 0, w, h, crop);
  const j = outputToSource(0, 1, w, h, crop);
  return [i[0] - o[0], i[1] - o[1], 0, j[0] - o[0], j[1] - o[1], 0, o[0], o[1], 1];
}

/** Largest centred rectangle with the given pixel ratio. */
export function centredCrop(w: number, h: number, crop: Crop, aspect: number | null): Crop {
  if (!aspect) return { ...crop, aspect: null };
  const [ow, oh] = orientedSize(w, h, crop);
  const rel = aspect / (ow / oh);
  const cw = Math.min(1, rel);
  const ch = Math.min(1, 1 / rel);
  return { ...crop, aspect, x: (1 - cw) / 2, y: (1 - ch) / 2, w: cw, h: ch };
}

// ---------------------------------------------------------------- tone curve

/** Monotone cubic interpolation through the points, sampled at `size` steps. */
export function curveTable(points: Point[], size = 256): Float32Array {
  const n = points.length;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    slope.push((points[i + 1][1] - points[i][1]) / Math.max(1e-5, points[i + 1][0] - points[i][0]));
  }
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const out = new Float32Array(size);
  let seg = 0;
  for (let s = 0; s < size; s++) {
    const x = s / (size - 1);
    while (seg < n - 2 && x > points[seg + 1][0]) seg++;
    const [x0, y0] = points[seg];
    const [x1, y1] = points[seg + 1];
    const d = Math.max(1e-5, x1 - x0);
    const t = clamp((x - x0) / d);
    const t2 = t * t;
    const t3 = t2 * t;
    out[s] = clamp(
      (2 * t3 - 3 * t2 + 1) * y0 +
        (t3 - 2 * t2 + t) * d * tangent[seg] +
        (-2 * t3 + 3 * t2) * y1 +
        (t3 - t2) * d * tangent[seg + 1],
    );
  }
  return out;
}

export const hslUniform = (params: Params) =>
  HSL_COLORS.flatMap(({ id }) => [
    params[`${id}Hue`] / 100,
    params[`${id}Sat`] / 100,
    params[`${id}Lum`] / 100,
  ]);

// ---------------------------------------------------------------- face warping

/** Landmarks and sizes use units of the photo's long side, so they are resolution independent. */
export interface Face {
  points: Point[];
  width: number;
}

export interface Warp {
  x: number;
  y: number;
  radius: number;
  dx: number;
  dy: number;
  scale: number;
}

export const MAX_WARPS = 80;

/** `people` holds what differs for single faces, in the order of `faces`. */
export function buildWarps(faces: Face[], params: Params, people: (PersonEdit | undefined)[] = []): Warp[] {
  const warps: Warp[] = [];

  for (const [i, { points: pt, width }] of faces.entries()) {
    const { faceSlim, jaw, chin, eyeSize, noseSlim, smile } = { ...params, ...people[i]?.params };
    if (![faceSlim, jaw, chin, eyeSize, noseSlim, smile].some(Boolean)) continue;
    const rx = (pt[454][0] - pt[234][0]) / width;
    const ry = (pt[454][1] - pt[234][1]) / width;
    const [dx, dy] = [-ry, rx]; // face-down axis
    const push = (index: number, right: number, down: number, radius: number) => {
      if (!right && !down) return;
      warps.push({
        x: pt[index][0],
        y: pt[index][1],
        radius: radius * width,
        dx: (rx * right + dx * down) * width,
        dy: (ry * right + dy * down) * width,
        scale: 0,
      });
    };
    const pair = (l: number, r: number, inward: number, down: number, radius: number) => {
      push(l, inward, down, radius);
      push(r, -inward, down, radius);
    };
    const grow = (a: number, b: number, scale: number) => {
      if (!scale) return;
      warps.push({
        x: (pt[a][0] + pt[b][0]) / 2,
        y: (pt[a][1] + pt[b][1]) / 2,
        radius: 0.21 * width,
        dx: 0,
        dy: 0,
        scale,
      });
    };

    const slim = faceSlim / 100;
    pair(132, 361, slim * 0.032, 0, 0.34);
    pair(172, 397, slim * 0.032, 0, 0.34);
    const v = jaw / 100;
    pair(136, 365, v * 0.04, -v * 0.008, 0.26);
    pair(149, 378, v * 0.022, -v * 0.012, 0.22);
    push(152, 0, (chin / 100) * 0.055, 0.34);
    pair(129, 358, (noseSlim / 100) * 0.026, 0, 0.13);
    pair(61, 291, -(smile / 100) * 0.008, -(smile / 100) * 0.028, 0.15);
    grow(33, 133, (eyeSize / 100) * 0.2);
    grow(362, 263, (eyeSize / 100) * 0.2);
  }
  return warps.slice(0, MAX_WARPS);
}

/** Where the warped picture takes the pixel at `p` from; mirrors the WARP shader. */
export function warpPoint([x, y]: Point, warps: Warp[]): Point {
  let [qx, qy] = [x, y];
  for (const w of warps) {
    const [dx, dy] = [x - w.x, y - w.y];
    const f = Math.max(0, 1 - (dx * dx + dy * dy) / (w.radius * w.radius)) ** 2;
    qx -= w.dx * f + dx * w.scale * f;
    qy -= w.dy * f + dy * w.scale * f;
  }
  return [qx, qy];
}

// ---------------------------------------------------------------- healing brush

export const HEAL_RING = 32;

/** Evenly spaced discs along a stroke, starting with the first point. */
export function strokeDabs(path: Point[], r: number, limit = 150): Point[] {
  const spacing = Math.max(r * 0.6, 1e-5);
  const dabs: Point[] = [path[0]];
  for (const [x, y] of path.slice(1)) {
    for (;;) {
      const [lx, ly] = dabs[dabs.length - 1];
      const d = Math.hypot(x - lx, y - ly);
      if (d < spacing) break;
      if (dabs.length >= limit) return dabs;
      dabs.push([lx + ((x - lx) * spacing) / d, ly + ((y - ly) * spacing) / d]);
    }
  }
  return dabs;
}

/** 0 where the rim of disc `index` crosses a part of the stroke that is healed later. */
export function rimWeights({ r, dabs }: Heal, index: number): Float32Array {
  const { x, y } = dabs[index];
  const later = dabs.slice(index + 1).filter((d) => Math.hypot(d.x - x, d.y - y) < 2 * r);
  return Float32Array.from({ length: HEAL_RING }, (_, i) => {
    const a = (i * 2 * Math.PI) / HEAL_RING;
    const [px, py] = [x + r * Math.cos(a), y + r * Math.sin(a)];
    return later.some((d) => Math.hypot(d.x - px, d.y - py) < r) ? 0 : 1;
  });
}

const HEAL_DISTANCES = [2.1, 2.7, 3.5, 4.6, 5.9];

/**
 * Finds clean skin to cover the disc at (x, y) with: its rim should differ from the target's
 * rim by a constant at most, and it should be free of spots and edges itself.
 * `avoid` holds centres of discs, also of radius r, that must not be copied from.
 */
export function findHealSource(
  img: { data: Uint8ClampedArray; width: number; height: number },
  x: number,
  y: number,
  r: number,
  avoid: Point[],
): Point | null {
  const at = (px: number, py: number) =>
    4 *
    (Math.min(img.height - 1, Math.max(0, Math.floor(py))) * img.width +
      Math.min(img.width - 1, Math.max(0, Math.floor(px))));
  const unit = Array.from({ length: 24 }, (_, i): Point => {
    const a = (i * 2 * Math.PI) / 24;
    return [Math.cos(a), Math.sin(a)];
  });
  const hidden = (px: number, py: number) =>
    avoid.some(([ax, ay]) => Math.hypot(ax - px, ay - py) < r && Math.hypot(ax - x, ay - y) > 0.01);
  const rim = unit.map(([c, s]): Point => [c * r, s * r]);
  const open = rim.filter(([dx, dy]) => !hidden(x + dx, y + dy));
  const compared = open.length >= 4 ? open : rim;
  const inside = [0, 0.35, 0.65, 0.9].flatMap((k) =>
    unit.filter((_, i) => i % (k < 0.5 ? 4 : 2) === 0).map(([c, s]): Point => [c * r * k, s * r * k]),
  );

  let best: Point | null = null;
  let bestCost = Infinity;
  for (const distance of HEAL_DISTANCES) {
    for (const [c, s] of unit) {
      const [cx, cy] = [x + c * r * distance, y + s * r * distance];
      if (cx < r || cy < r || cx > img.width - r || cy > img.height - r) continue;
      if (avoid.some(([ax, ay]) => Math.hypot(ax - cx, ay - cy) < 1.9 * r)) continue;
      let cost = 0;
      for (let ch = 0; ch < 3; ch++) {
        const diff = compared.map(
          ([dx, dy]) => img.data[at(x + dx, y + dy) + ch] - img.data[at(cx + dx, cy + dy) + ch],
        );
        const shift = diff.reduce((a, b) => a + b) / diff.length;
        cost += diff.reduce((a, d) => a + (d - shift) ** 2, 0) / diff.length + 0.05 * shift * shift;
        const values = inside.map(([dx, dy]) => img.data[at(cx + dx, cy + dy) + ch]);
        const mean = values.reduce((a, b) => a + b) / values.length;
        const worst = Math.max(...values.map((v) => Math.abs(v - mean)));
        cost += 0.6 * (values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
        cost += 0.15 * worst * worst;
      }
      cost = (cost + 4) * (1 + 0.06 * distance);
      if (cost < bestCost) {
        bestCost = cost;
        best = [cx, cy];
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------- single channel images

export interface Plane {
  w: number;
  h: number;
  data: Float32Array;
}

export function resizePlane(src: Plane, w: number, h: number): Plane {
  if (src.w === w && src.h === h) return src;
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = clamp(((y + 0.5) * src.h) / h - 0.5, 0, src.h - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.h - 1, y0 + 1);
    for (let x = 0; x < w; x++) {
      const fx = clamp(((x + 0.5) * src.w) / w - 0.5, 0, src.w - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.w - 1, x0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const top = src.data[y0 * src.w + x0] * (1 - tx) + src.data[y0 * src.w + x1] * tx;
      const bottom = src.data[y1 * src.w + x0] * (1 - tx) + src.data[y1 * src.w + x1] * tx;
      data[y * w + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return { w, h, data };
}

/** Mean filter with edge clamping, O(1) per pixel. */
export function boxBlur(src: Plane, radius: number): Plane {
  const r = Math.round(radius);
  if (r < 1) return src;
  const { w, h } = src;
  const pass = (input: Float32Array, len: number, lines: number, step: number, lineStep: number) => {
    const out = new Float32Array(input.length);
    const last = len - 1;
    for (let l = 0; l < lines; l++) {
      const base = l * lineStep;
      const at = (i: number) => input[base + Math.min(last, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < len; i++) {
        out[base + i * step] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    return out;
  };
  return { w, h, data: pass(pass(src.data, w, h, 1, w), h, w, w, 1) };
}

export const softBlur = (src: Plane, radius: number) =>
  boxBlur(boxBlur(src, radius / 2), radius / 2);

/** Snaps a coarse mask to the edges of the guide image (He et al., guided filter). */
export function guidedFilter(guide: Plane, mask: Plane, radius: number, eps: number): Plane {
  const { w, h } = guide;
  const map = (f: (i: number) => number): Plane => {
    const data = new Float32Array(w * h);
    for (let i = 0; i < data.length; i++) data[i] = f(i);
    return { w, h, data };
  };
  const g = guide.data;
  const m = mask.data;
  const meanG = boxBlur(guide, radius).data;
  const meanM = boxBlur(mask, radius).data;
  const corrGG = boxBlur(map((i) => g[i] * g[i]), radius).data;
  const corrGM = boxBlur(map((i) => g[i] * m[i]), radius).data;
  const a = map((i) => (corrGM[i] - meanG[i] * meanM[i]) / (corrGG[i] - meanG[i] ** 2 + eps));
  const b = map((i) => meanM[i] - a.data[i] * meanG[i]);
  const meanA = boxBlur(a, radius).data;
  const meanB = boxBlur(b, radius).data;
  return map((i) => clamp(meanA[i] * g[i] + meanB[i]));
}

/** Bounding boxes of connected areas above the threshold, as [x0, y0, x1, y1] in 0..1. */
export function blobBoxes(src: Plane, threshold: number, minArea: number) {
  const { w, h, data } = src;
  const seen = new Uint8Array(w * h);
  const boxes: { box: [number, number, number, number]; area: number }[] = [];
  for (let start = 0; start < data.length; start++) {
    if (seen[start] || data[start] < threshold) continue;
    const stack = [start];
    seen[start] = 1;
    let [x0, y0, x1, y1, area] = [w, h, 0, 0, 0];
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      area++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      const visit = (j: number, ok: boolean) => {
        if (ok && !seen[j] && data[j] >= threshold) {
          seen[j] = 1;
          stack.push(j);
        }
      };
      visit(i - 1, x > 0);
      visit(i + 1, x < w - 1);
      visit(i - w, y > 0);
      visit(i + w, y < h - 1);
    }
    if (area >= minArea) boxes.push({ box: [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h], area });
  }
  return boxes.sort((a, b) => b.area - a.area).map((b) => b.box);
}

// ---------------------------------------------------------------- automatic tone

/** Suggests light and white balance settings from RGBA pixels. */
/** Average and spread of brightness, blue - luma and red - luma over an RGBA image, all 0..1. */
export function colorStats(rgba: Uint8ClampedArray): { mean: number[]; std: number[] } {
  const sum = [0, 0, 0];
  const squares = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i] / 255;
    const g = rgba[i + 1] / 255;
    const b = rgba[i + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const axes = [y, b - y, r - y];
    for (let k = 0; k < 3; k++) {
      sum[k] += axes[k];
      squares[k] += axes[k] * axes[k];
    }
    n++;
  }
  n = Math.max(n, 1);
  const mean = sum.map((s) => s / n);
  return { mean, std: squares.map((s, k) => Math.sqrt(Math.max(0, s / n - mean[k] * mean[k]))) };
}

/**
 * The shift and stretch that gives `own` colours the average and spread of `reference`.
 * The stretch is held back so a flat photo is not blown up into noise or a rich one drained.
 */
export function matchColors(own: ReturnType<typeof colorStats>, reference: ReturnType<typeof colorStats>) {
  const limits = [[0.6, 1.7], [0.4, 2.5], [0.4, 2.5]];
  return {
    from: own.mean,
    to: reference.mean,
    scale: own.std.map((s, k) => clamp(reference.std[k] / Math.max(s, 1e-3), limits[k][0], limits[k][1])),
  };
}

export function autoTone(rgba: Uint8ClampedArray): Partial<Params> {
  const hist = new Float64Array(256);
  const sum = [0, 0, 0];
  let n = 0;
  let neutral = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
    hist[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
    n++;
    // Only near-grey pixels say anything about the light's colour.
    const max = Math.max(r, g, b);
    if (max > 40 && max < 245 && max - Math.min(r, g, b) < max * 0.22) {
      sum[0] += r;
      sum[1] += g;
      sum[2] += b;
      neutral++;
    }
  }
  if (!n) return {};
  const percentile = (q: number, from = 0, to = 255) => {
    let total = 0;
    for (let i = from; i <= to; i++) total += hist[i];
    let acc = 0;
    for (let i = from; i <= to; i++) {
      acc += hist[i];
      if (total && acc >= q * total) return i / 255;
    }
    return null;
  };
  const low = percentile(0.01)!;
  const high = percentile(0.99)!;
  // Studio backdrops are pure white or black and say nothing about how the subject is lit.
  const mid = percentile(0.5, 8, 240) ?? 0.46;
  const round = (v: number, lo: number, hi: number) => Math.round(clamp(v, lo, hi));
  const result: Partial<Params> = {
    exposure: round(Math.log2(0.46 / Math.max(0.05, mid)) * 22, -12, 35),
    blacks: round(-low * 250, -40, 0),
    whites: round((0.97 - high) * 150, 0, 40),
    highlights: round((0.9 - high) * 150, -15, 0),
    shadows: round((0.12 - low) * 150 * (mid < 0.4 ? 1 : 0.5), 0, 25),
    vibrance: 10,
  };
  if (neutral > n * 0.05) {
    const [r, g, b] = sum;
    result.temp = round((b / r - 1) * 130, -30, 30);
    result.tint = round((g / ((r + b) / 2) - 1) * 130, -20, 20);
  }
  return result;
}
