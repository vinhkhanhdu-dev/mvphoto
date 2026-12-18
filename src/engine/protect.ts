// The part of the photo that the seasons leave exactly as it is: every person, their face and
// hair, plus whatever the user painted in or out by hand. No DOM, no WebGL.
import { clamp } from './math';
import type { Stroke } from './edit';

/** What `protectionOf` needs from the analysis. */
export interface PeopleMasks {
  w: number;
  h: number;
  /** Blue: a person (body, clothes, skin) or a face. */
  maskB: Uint8Array;
  /** Alpha: strands of hair. */
  maskC: Uint8Array;
}

export interface Protection {
  w: number;
  h: number;
  /** One byte a place, 255 = kept exactly as in the photo, 0 = free to change. */
  keep: Uint8Array;
  /** Share of the photo kept, 0..1. */
  share: number;
}

// The models are unsure at the very edge of a person. Above HIGH they are sure enough, and the
// place is kept whole; below LOW it is background. In between the edge stays soft.
export const KEEP_LOW = 0.25;
export const KEEP_HIGH = 0.6;
/** Of a brush's radius, the share in the middle that is fully on; the rest fades out. */
export const BRUSH_CORE = 0.7;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** People and hair as found by the AI, before any hand painting. */
export function peopleMask({ w, h, maskB, maskC }: PeopleMasks): Uint8Array {
  const keep = new Uint8Array(w * h);
  const span = KEEP_HIGH - KEEP_LOW;
  for (let i = 0; i < keep.length; i++) {
    const v = Math.max(maskB[i * 4 + 2], maskC[i * 4 + 3]) / 255;
    keep[i] = Math.round(smooth(clamp((v - KEEP_LOW) / span)) * 255);
  }
  return keep;
}

/**
 * Paints one stroke into `keep`. Places are in units of the photo's long side, as everywhere in
 * the edit. `erase` lets the season through; otherwise the stroke keeps what it covers.
 */
export function paintKeep(keep: Uint8Array, w: number, h: number, { r, erase, points }: Stroke) {
  if (!points.length) return;
  const long = Math.max(w, h);
  const radius = Math.max(r * long, 1);
  const inner = radius * BRUSH_CORE;
  const at = points.map(([x, y]) => [x * long, y * long]);
  for (let s = 0; s < Math.max(1, at.length - 1); s++) {
    const [ax, ay] = at[s];
    const [bx, by] = at[Math.min(s + 1, at.length - 1)];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + radius));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const t = len2 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
        const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
        if (d >= radius) continue;
        const a = d <= inner ? 1 : 1 - smooth((d - inner) / (radius - inner));
        const i = y * w + x;
        keep[i] = erase ? Math.min(keep[i], Math.round((1 - a) * 255)) : Math.max(keep[i], Math.round(a * 255));
      }
    }
  }
}

/** The people from `base` (see peopleMask), then the hand-painted strokes in order. */
export function protectionOf(masks: PeopleMasks, strokes: readonly Stroke[], base = peopleMask(masks)): Protection {
  const { w, h } = masks;
  const keep = base.slice();
  for (const stroke of strokes) paintKeep(keep, w, h, stroke);
  let sum = 0;
  for (let i = 0; i < keep.length; i++) sum += keep[i];
  return { w, h, keep, share: keep.length ? sum / (keep.length * 255) : 0 };
}

/**
 * Whether the kept part can be trusted. A photo with faces but next to nothing kept, or one kept
 * almost whole, most likely went wrong. Something kept without a single face may be a person
 * seen from behind, or a rock or a hill the model took for one. In all three the user should look
 * at it and paint it right.
 */
export type KeepCheck = 'ok' | 'no-people' | 'no-faces' | 'empty' | 'nearly-all';
export const NEARLY_NONE = 0.002;
export const NEARLY_ALL = 0.9;

export function checkKeep({ share }: Pick<Protection, 'share'>, faces: number): KeepCheck {
  if (share > NEARLY_ALL) return 'nearly-all';
  if (share < NEARLY_NONE) return faces > 0 ? 'empty' : 'no-people';
  return faces > 0 ? 'ok' : 'no-faces';
}
