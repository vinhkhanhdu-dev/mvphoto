// Draws what a makeup style needs and the photo does not have: eyebrows of another shape, and
// how far each point of an iris is from its centre.
import type { BrowStyle, Point } from './edit';
import { BROWS, EYES, IRISES } from './landmarks';
import type { Face } from './math';

/** Upper and lower edge of each eyebrow, from the nose outwards. */
const BROW_EDGES = [
  { upper: [107, 66, 105, 63, 70], lower: [55, 65, 52, 53, 46] },
  { upper: [336, 296, 334, 293, 300], lower: [285, 295, 282, 283, 276] },
];
const STEPS = 24;
const HAIRS = 150;

/** Height of the middle above the line between the ends, and thickness; both per brow length. */
type Shape = { rise: (s: number) => number; thick: number };
const bump = (s: number, peak: number) =>
  s < peak ? Math.sin(((s / peak) * Math.PI) / 2) : Math.cos((((s - peak) / (1 - peak)) * Math.PI) / 2);
const SHAPES: Record<Exclude<BrowStyle, 'natural' | 'thick'>, Shape> = {
  straight: { rise: (s) => 0.06 * bump(s, 0.5), thick: 0.2 },
  arched: { rise: (s) => 0.19 * bump(s, 0.6), thick: 0.165 },
  // Two straight runs meeting in a corner that is only just rounded.
  sharp: { rise: (s) => -0.03 * Math.log(Math.exp(-8 * (s / 0.68)) + Math.exp(-8 * (1 - ((s - 0.68) / 0.32) * 0.75))), thick: 0.17 },
  thin: { rise: (s) => 0.15 * bump(s, 0.58), thick: 0.1 },
};

/** The same hairs every time, so a brow does not flicker while its slider moves. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

const mean = (...p: Point[]): Point => [
  p.reduce((t, q) => t + q[0], 0) / p.length,
  p.reduce((t, q) => t + q[1], 0) / p.length,
];

/**
 * Red: the eyebrows of the chosen style. Green: distance from the centre of the iris, 1 at its
 * rim and all over the rest of the eye. Blue: the eyebrows as they are, with a margin, to be cleared away first.
 */
export function drawShapes(faces: Face[], style: BrowStyle, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const pen = canvas.getContext('2d')!;
  const long = Math.max(w, h);
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, w, h);
  pen.lineCap = pen.lineJoin = 'round';

  for (const { points, width } of faces) {
    pen.globalCompositeOperation = 'source-over';
    pen.fillStyle = pen.strokeStyle = '#0ff';
    pen.lineWidth = 0.055 * width * long;
    for (const loop of EYES) {
      pen.beginPath();
      loop.forEach((p) => pen.lineTo(points[p][0] * long, points[p][1] * long));
      pen.closePath();
      pen.fill();
      pen.stroke();
    }
    for (const [centre, ...rim] of IRISES) {
      if (!points[centre]) continue;
      const [x, y] = points[centre].map((v) => v * long);
      const r = (rim.reduce((t, i) => t + Math.hypot(points[i][0] * long - x, points[i][1] * long - y), 0) / rim.length) * 1.02;
      const fade = pen.createRadialGradient(x, y, 0, x, y, r);
      fade.addColorStop(0, '#00f');
      fade.addColorStop(1, '#0ff');
      pen.fillStyle = fade;
      pen.beginPath();
      pen.arc(x, y, r, 0, 7);
      pen.fill();
    }
    if (style === 'natural') continue;
    pen.globalCompositeOperation = 'lighter';

    BROWS.forEach((loop, side) => {
      // Built up from ever narrower outlines, which leaves a soft edge.
      for (let i = 0; i < 12; i++) {
        pen.fillStyle = pen.strokeStyle = 'rgb(0 0 34)';
        pen.lineWidth = Math.max(0.5, (0.1 - i * 0.006) * width * long);
        pen.beginPath();
        loop.forEach((p) => pen.lineTo(points[p][0] * long, points[p][1] * long));
        pen.closePath();
        pen.fill();
        pen.stroke();
      }

      const { upper, lower } = BROW_EDGES[side];
      const middle = upper.map((u, i) => mean(points[u], points[lower[i]]));
      const [from, to] = [middle[0], middle[4]];
      const size = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (!size) return;
      const along: Point = [(to[0] - from[0]) / size, (to[1] - from[1]) / size];
      const eye = mean(...EYES[side].map((i) => points[i]));
      let up: Point = [along[1], -along[0]];
      if (up[0] * (from[0] - eye[0]) + up[1] * (from[1] - eye[1]) < 0) up = [-up[0], -up[1]];
      const own = (s: number, list: number[]) => {
        const i = Math.min(3, Math.floor(s * 4));
        return list[i] + (list[i + 1] - list[i]) * (s * 4 - i);
      };
      const heights = middle.map((m) => ((m[0] - from[0]) * up[0] + (m[1] - from[1]) * up[1]) / size);
      const widths = upper.map((u, i) => Math.hypot(points[u][0] - points[lower[i]][0], points[u][1] - points[lower[i]][1]) / size);
      const shape: Shape =
        style === 'thick'
          ? { rise: (s) => own(s, heights), thick: Math.max(0.26, Math.max(...widths) * 1.3) }
          : SHAPES[style];
      /** A point of the brow: `s` from the nose outwards, `t` from -1 below to 1 above. */
      const at = (s: number, t: number): Point => {
        const taper = s < 0.6 ? 0.82 + 0.18 * Math.min(1, s / 0.25) : 1 - ((s - 0.6) / 0.4) ** 1.5 * 0.93;
        const lift = shape.rise(s) + (t * shape.thick * taper) / 2;
        return [(from[0] + (along[0] * s + up[0] * lift) * size) * long, (from[1] + (along[1] * s + up[1] * lift) * size) * long];
      };

      for (let i = 0; i < 5; i++) {
        const k = 1.12 - i * 0.17;
        const start = i * 0.035; // the end by the nose fades in
        pen.fillStyle = 'rgb(30 0 0)';
        pen.beginPath();
        for (let j = 0; j <= STEPS; j++) pen.lineTo(...at(start + (j / STEPS) * (1 - start), k));
        for (let j = STEPS; j >= 0; j--) pen.lineTo(...at(start + (j / STEPS) * (1 - start), -k));
        pen.closePath();
        pen.fill();
      }
      const next = random(7 + side);
      pen.lineWidth = Math.max(0.7, 0.011 * size * long);
      for (let i = 0; i < HAIRS; i++) {
        const s = next();
        const t = next() * 1.7 - 0.95;
        // Upright by the nose, lying along the brow towards the tail.
        const lean = 0.03 + 0.1 * Math.min(1, s * 1.6);
        const reach = (0.9 - 0.6 * s) * (0.6 + 0.5 * next());
        const end = Math.min(1, t + reach);
        pen.strokeStyle = `rgb(${Math.round((60 + 80 * next()) * Math.min(1, 0.35 + s * 4))} 0 0)`;
        pen.beginPath();
        pen.moveTo(...at(s, t));
        pen.quadraticCurveTo(...at(Math.min(1, s + lean * 0.4), (t + end) / 2), ...at(Math.min(1, s + lean), end * 0.92));
        pen.stroke();
      }
    });
  }
  return canvas;
}
