// Everything the charts show, measured in one pass over a small copy of the frame.
import type { Frame } from './renderer';

export const LEVELS = 256;
export const VECTOR_SIZE = 160;
/** Chroma is magnified so the 75 % colour targets sit just inside the vectorscope. */
export const VECTOR_GAIN = 1.25;
export const HUE_BINS = 24;

export interface Swatch {
  hex: string;
  share: number;
}

export interface ScopeData {
  /** Columns in the waveforms. */
  w: number;
  /** Rows of the frame, the most one waveform cell can hold. */
  h: number;
  /** Share of pixels at each level, per channel. */
  hist: Record<'r' | 'g' | 'b' | 'l', Float32Array>;
  /** Pixel counts per column and level, `w * LEVELS` each, level 0 first. */
  wave: Record<'r' | 'g' | 'b' | 'l', Uint16Array>;
  /** Pixel counts on a Cb (x) by Cr (y, up) grid. */
  vector: Uint32Array;
  /** Chroma-weighted share of each hue, starting at red. */
  hues: Float32Array;
  colors: Swatch[];
  /** All in percent of full scale, or of all pixels. */
  stats: {
    mean: number;
    contrast: number;
    saturation: number;
    low: number;
    high: number;
    clippedLow: number;
    clippedHigh: number;
  };
}

export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Position on the vectorscope, 0..1 on both axes with y pointing up; inputs are 0..1. */
export function vectorPoint(r: number, g: number, b: number): [number, number] {
  const cb = -0.1146 * r - 0.3854 * g + 0.5 * b;
  const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
  return [0.5 + cb * VECTOR_GAIN, 0.5 + cr * VECTOR_GAIN];
}

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** The level below which `share` of the histogram lies, 0..255. */
export function percentile(hist: Float32Array, share: number): number {
  let sum = 0;
  for (let i = 0; i < hist.length; i++) {
    sum += hist[i];
    if (sum >= share) return i;
  }
  return hist.length - 1;
}

interface Bucket {
  r: number;
  g: number;
  b: number;
  n: number;
}
const apart = (a: Bucket, b: Bucket) => (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2;

/** Up to `count` distinct colours with the share of the picture closest to each. */
function palette(sums: Float64Array, count: number): Swatch[] {
  const buckets: Bucket[] = [];
  for (let i = 0; i < sums.length; i += 4) {
    const n = sums[i + 3];
    if (n) buckets.push({ r: sums[i] / n, g: sums[i + 1] / n, b: sums[i + 2] / n, n });
  }
  if (!buckets.length) return [];
  buckets.sort((a, b) => b.n - a.n);
  const picked: Bucket[] = [];
  for (const bucket of buckets) {
    if (picked.length === count) break;
    if (picked.every((p) => apart(p, bucket) > 56 ** 2)) picked.push({ ...bucket, n: 0 });
  }
  let total = 0;
  for (const bucket of buckets) {
    let best = picked[0];
    for (const p of picked) if (apart(p, bucket) < apart(best, bucket)) best = p;
    best.n += bucket.n;
    total += bucket.n;
  }
  return picked
    .map((p) => ({ hex: hex(p.r, p.g, p.b), share: p.n / total }))
    .sort((a, b) => b.share - a.share);
}

const channels = <T>(make: () => T) => ({ r: make(), g: make(), b: make(), l: make() });

export function measure({ data, w, h }: Frame): ScopeData {
  const counts = channels(() => new Uint32Array(LEVELS));
  const wave = channels(() => new Uint16Array(w * LEVELS));
  const vector = new Uint32Array(VECTOR_SIZE * VECTOR_SIZE);
  const hues = new Float32Array(HUE_BINS);
  const sums = new Float64Array(512 * 4);
  let n = 0;
  let saturation = 0;
  let chromaSum = 0;
  let clippedLow = 0;
  let clippedHigh = 0;

  for (let i = 0, x = 0; i < data.length; i += 4, x = x + 1 === w ? 0 : x + 1) {
    if (data[i + 3] < 128) continue; // cut-out background
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const l = Math.round(luma(r, g, b));
    n++;
    counts.r[r]++;
    counts.g[g]++;
    counts.b[b]++;
    counts.l[l]++;
    const column = x * LEVELS;
    wave.r[column + r]++;
    wave.g[column + g]++;
    wave.b[column + b]++;
    wave.l[column + l]++;

    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (max >= 254) clippedHigh++;
    if (max <= 1) clippedLow++;
    if (max) saturation += chroma / max;
    if (chroma > 8) {
      const hue =
        max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
      hues[Math.floor((hue / 6) * HUE_BINS + 0.5) % HUE_BINS] += chroma;
      chromaSum += chroma;
    }
    const [vx, vy] = vectorPoint(r / 255, g / 255, b / 255);
    const px = Math.round(vx * (VECTOR_SIZE - 1));
    const py = Math.round(vy * (VECTOR_SIZE - 1));
    if (px >= 0 && py >= 0 && px < VECTOR_SIZE && py < VECTOR_SIZE) vector[py * VECTOR_SIZE + px]++;

    const bucket = (((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)) * 4;
    sums[bucket] += r;
    sums[bucket + 1] += g;
    sums[bucket + 2] += b;
    sums[bucket + 3]++;
  }

  const total = Math.max(1, n);
  const share = (c: Uint32Array) => Float32Array.from(c, (v) => v / total);
  const hist = { r: share(counts.r), g: share(counts.g), b: share(counts.b), l: share(counts.l) };
  let mean = 0;
  hist.l.forEach((v, i) => (mean += v * i));
  let variance = 0;
  hist.l.forEach((v, i) => (variance += v * (i - mean) ** 2));
  if (chromaSum) for (let i = 0; i < HUE_BINS; i++) hues[i] /= chromaSum;

  return {
    w,
    h,
    hist,
    wave,
    vector,
    hues,
    colors: palette(sums, 6),
    stats: {
      mean: (mean / 255) * 100,
      contrast: (Math.sqrt(variance) / 255) * 100,
      saturation: (saturation / total) * 100,
      low: (percentile(hist.l, 0.01) / 255) * 100,
      high: (percentile(hist.l, 0.99) / 255) * 100,
      clippedLow: (clippedLow / total) * 100,
      clippedHigh: (clippedHigh / total) * 100,
    },
  };
}

export const ZONES = [
  { label: 'Đen', to: 26 },
  { label: 'Tối', to: 77 },
  { label: 'Trung tính', to: 179 },
  { label: 'Sáng', to: 230 },
  { label: 'Trắng', to: 256 },
];

/** Share of pixels in each tonal zone. */
export function zones(l: Float32Array): number[] {
  let from = 0;
  return ZONES.map(({ to }) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += l[i];
    from = to;
    return sum;
  });
}

/** The scale that fits the histograms, ignoring the clipped ends which would flatten the rest. */
export function histogramPeak(...series: Float32Array[]): number {
  let peak = 0;
  for (const c of series) for (let i = 2; i < LEVELS - 2; i++) peak = Math.max(peak, c[i]);
  return peak * 1.08 || 1;
}

/** A lightly smoothed histogram as an SVG area over a 256 by 100 box. */
export function histogramPath(values: Float32Array, peak: number): string {
  let d = 'M0 100';
  for (let i = 0; i < LEVELS; i++) {
    const v = (values[Math.max(0, i - 1)] + 2 * values[i] + values[Math.min(LEVELS - 1, i + 1)]) / 4;
    d += `L${i + 0.5} ${(100 - Math.min(1, v / peak) * 100).toFixed(1)}`;
  }
  return `${d}L256 100Z`;
}
