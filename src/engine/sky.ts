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

/**
 * The sky of a photo, 0..1 per pixel: what is blue or bright and pale, smooth, not a person, and
 * reaches the top of the frame without a break. A pale wall behind someone looks the same to it.
 */
export function findSky(rgba: Uint8ClampedArray, guide: Plane, person: Plane): Plane {
  const { w, h } = guide;
  const k = Math.min(1, GRID / Math.max(w, h));
  const [gw, gh] = [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))];
  const n = gw * gh;
  const lum = new Float32Array(n);
  const tone = new Uint8Array(n); // 1: has the colour of sky
  const body = resizePlane(person, gw, gh).data;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = 4 * (Math.min(h - 1, Math.floor(((y + 0.5) * h) / gh)) * w + Math.min(w - 1, Math.floor(((x + 0.5) * w) / gw)));
      const [r, g, b] = [rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255];
      const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
      const sat = hi ? (hi - lo) / hi : 0;
      const blue = b === hi && b > r * 1.08 && sat > 0.1 && hi > 0.3;
      const pale = hi > 0.74 && sat < 0.22;
      lum[y * gw + x] = 0.3 * r + 0.59 * g + 0.11 * b;
      tone[y * gw + x] = (blue || pale) && body[y * gw + x] < 0.3 ? 1 : 0;
    }
  }
  const smooth = (i: number, x: number, y: number) => {
    const v = lum[i];
    const rough = Math.max(
      x > 0 ? Math.abs(v - lum[i - 1]) : 0,
      x < gw - 1 ? Math.abs(v - lum[i + 1]) : 0,
      y > 0 ? Math.abs(v - lum[i - gw]) : 0,
      y < gh - 1 ? Math.abs(v - lum[i + gw]) : 0,
    );
    return rough < 0.11;
  };

  const sky = new Float32Array(n);
  const queue: number[] = [];
  const visit = (x: number, y: number) => {
    const i = y * gw + x;
    if (sky[i] || !tone[i] || !smooth(i, x, y)) return;
    sky[i] = 1;
    queue.push(i);
  };
  for (let x = 0; x < gw; x++) visit(x, 0);
  for (let y = 0; y < gh * 0.4; y++) {
    visit(0, y);
    visit(gw - 1, y);
  }
  let count = 0;
  for (let at = 0; at < queue.length; at++, count++) {
    const [x, y] = [queue[at] % gw, Math.floor(queue[at] / gw)];
    if (x > 0) visit(x - 1, y);
    if (x < gw - 1) visit(x + 1, y);
    if (y > 0) visit(x, y - 1);
    if (y < gh - 1) visit(x, y + 1);
  }
  if (count < n * 0.015) return { w, h, data: new Float32Array(w * h) };

  // Clouds have hard rims the search stops at: whatever has the colour of sky and is closed in
  // by sky on all sides belongs to it too.
  const outside = new Uint8Array(n);
  const rest: number[] = [];
  const leave = (x: number, y: number) => {
    const i = y * gw + x;
    if (sky[i] || outside[i]) return;
    outside[i] = 1;
    rest.push(i);
  };
  for (let x = 0; x < gw; x++) leave(x, gh - 1);
  for (let y = Math.floor(gh * 0.4); y < gh; y++) {
    leave(0, y);
    leave(gw - 1, y);
  }
  for (let at = 0; at < rest.length; at++) {
    const [x, y] = [rest[at] % gw, Math.floor(rest[at] / gw)];
    if (x > 0) leave(x - 1, y);
    if (x < gw - 1) leave(x + 1, y);
    if (y > 0) leave(x, y - 1);
    if (y < gh - 1) leave(x, y + 1);
  }
  for (let i = 0; i < n; i++) if (!outside[i] && tone[i]) sky[i] = 1;

  // The photo's own edges put the border where the roofs and the leaves are.
  const fine = guidedFilter(guide, resizePlane({ w: gw, h: gh, data: sky }, w, h), Math.max(w, h) * 0.012, 1e-3);
  for (let i = 0; i < fine.data.length; i++) {
    // Up to the middle of the person's soft edge, so no rim of the old sky is left around hair.
    const body = Math.min(1, Math.max(0, (person.data[i] - 0.45) / 0.4));
    fine.data[i] = Math.min(1, Math.max(0, fine.data[i])) * (1 - body * body * (3 - 2 * body));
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
