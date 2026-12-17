// Sizes of photos for papers, and how a head is placed in them. Pure arithmetic.
import type { Face } from './math';
import type { Point } from './edit';

export interface IdSpec {
  id: string;
  label: string;
  hint: string;
  /** Millimetres. */
  w: number;
  h: number;
  /** Chin to crown, and the room above the crown, as parts of the height. */
  head: number;
  top: number;
  bg: string;
  note?: string;
}

export const WHITE = '#ffffff';
export const BLUE = '#3f8fd9';

export const ID_SPECS: IdSpec[] = [
  { id: '3x4', label: '3 × 4', hint: 'Hồ sơ, thẻ, bằng lái', w: 30, h: 40, head: 0.64, top: 0.1, bg: BLUE },
  { id: '4x6', label: '4 × 6', hint: 'Hộ chiếu, lý lịch', w: 40, h: 60, head: 0.7, top: 0.08, bg: WHITE, note: 'Ảnh hộ chiếu: nền trắng, mặt nhìn thẳng, lộ hai tai, không đeo kính, trang phục lịch sự.' },
  { id: '2x3', label: '2 × 3', hint: 'Thẻ nhỏ, chứng chỉ', w: 20, h: 30, head: 0.64, top: 0.1, bg: BLUE },
  { id: '35x45', label: '3,5 × 4,5', hint: 'Visa châu Âu', w: 35, h: 45, head: 0.75, top: 0.08, bg: WHITE },
  { id: '5x5', label: '5 × 5', hint: 'Visa Mỹ', w: 51, h: 51, head: 0.6, top: 0.12, bg: WHITE, note: 'Visa Mỹ yêu cầu ảnh chưa chỉnh sửa. Nên chụp trước tường trắng, chỉ dùng công cụ này để căn khung.' },
];

export const SHEETS = [
  { id: '10x15', label: '10 × 15 cm', w: 100, h: 150 },
  { id: '13x18', label: '13 × 18 cm', w: 130, h: 180 },
  { id: 'a4', label: 'A4', w: 210, h: 297 },
];

export const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);

/** Where the head is, in pixels of the photo. */
export interface Head {
  /** Tilt to the side, in radians; clockwise is positive. */
  roll: number;
  /** In the middle between chin and crown as seen upright. */
  crown: Point;
  chin: Point;
  height: number;
}

/** The person mask at a place in the photo, 0..1. */
export type MaskAt = (x: number, y: number) => number;

/** Measures the head from the landmarks, and the hair above them from the mask. */
export function measureHead({ points, width }: Face, long: number, mask: MaskAt): Head {
  const at = (i: number): Point => [points[i][0] * long, points[i][1] * long];
  const [left, right] = [at(33), at(263)];
  const roll = Math.atan2(right[1] - left[1], right[0] - left[0]);
  const [cos, sin] = [Math.cos(roll), Math.sin(roll)];
  // Upright axes: u to the right, v down.
  const uv = ([x, y]: Point): Point => [x * cos + y * sin, -x * sin + y * cos];
  const xy = ([u, v]: Point): Point => [u * cos - v * sin, u * sin + v * cos];
  const middle = (uv(at(234))[0] + uv(at(454))[0]) / 2;
  const chin = uv(at(152))[1];
  const brow = uv(at(10))[1];
  const step = Math.max(1, (width * long) / 120);
  const reach = (chin - brow) * 0.9;
  const tops: number[] = [];
  for (let i = -4; i <= 4; i++) {
    const u = middle + (i / 4) * 0.28 * width * long;
    let v = brow;
    while (brow - v < reach && mask(...xy([u, v - step])) > 0.5) v -= step;
    tops.push(v);
  }
  // Not the very highest: that may be a single loose strand.
  const crown = Math.min(tops.sort((a, b) => a - b)[1], brow);
  return { roll, crown: xy([middle, crown]), chin: xy([middle, chin]), height: chin - crown };
}

export interface Adjust {
  /** All in hundredths, the last in degrees. */
  size: number;
  x: number;
  y: number;
  turn: number;
}
export const NO_ADJUST: Adjust = { size: 0, x: 0, y: 0, turn: 0 };

/** Canvas transform [a, b, c, d, e, f] that puts the head where the papers want it. */
export function place(head: Head, spec: Pick<IdSpec, 'head' | 'top'>, w: number, h: number, adjust = NO_ADJUST) {
  const s = ((spec.head * h) / head.height) * (1 + adjust.size / 100);
  const angle = -head.roll + (adjust.turn * Math.PI) / 180;
  const [a, b] = [s * Math.cos(angle), s * Math.sin(angle)];
  const [c, d] = [-b, a];
  // Grows and turns about the middle of the head, so that it stays where it is.
  const mx = (head.crown[0] + head.chin[0]) / 2;
  const my = (head.crown[1] + head.chin[1]) / 2;
  const x = w / 2 + (adjust.x / 100) * w;
  const y = (spec.top + spec.head / 2 + adjust.y / 100) * h;
  return [a, b, c, d, x - a * mx - c * my, y - b * mx - d * my] as const;
}

export interface Check {
  ok: boolean;
  text: string;
}

/** What an official would send the photo back for. */
export function checkFace({ points }: Face, faces: number): Check[] {
  const far = (i: number, j: number) => Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
  const [left, right] = [far(1, 234), far(1, 454)];
  const open = Math.min(far(159, 145) / far(33, 133), far(386, 374) / far(263, 362));
  const check = (ok: boolean, yes: string, no: string): Check => ({ ok, text: ok ? yes : no });
  return [
    check(Math.abs(left - right) / (left + right) < 0.16, 'Nhìn thẳng', 'Mặt đang quay sang bên'),
    check(open > 0.15, 'Mắt mở', 'Mắt đang nhắm hoặc khép'),
    check(far(13, 14) / far(78, 308) < 0.1, 'Miệng khép', 'Miệng đang mở'),
    ...(faces > 1 ? [{ ok: false, text: `Có ${faces} người, lấy mặt lớn nhất` }] : []),
  ];
}

export interface SheetPlan {
  w: number;
  h: number;
  cols: number;
  rows: number;
}

const GAP = 2;
const MARGIN = 3;

/** Turns the paper whichever way holds more photos. Millimetres. */
export function planSheet(paper: { w: number; h: number }, photo: { w: number; h: number }): SheetPlan {
  const fit = (w: number, h: number): SheetPlan => ({
    w,
    h,
    cols: Math.max(0, Math.floor((w - 2 * MARGIN + GAP) / (photo.w + GAP))),
    rows: Math.max(0, Math.floor((h - 2 * MARGIN + GAP) / (photo.h + GAP))),
  });
  const [tall, wide] = [fit(paper.w, paper.h), fit(paper.h, paper.w)];
  return wide.cols * wide.rows > tall.cols * tall.rows ? wide : tall;
}

/** Top left corners of the photos on the sheet, in millimetres, centred as a block. */
export function sheetSpots({ w, h, cols, rows }: SheetPlan, photo: { w: number; h: number }): Point[] {
  const x0 = (w - cols * photo.w - (cols - 1) * GAP) / 2;
  const y0 = (h - rows * photo.h - (rows - 1) * GAP) / 2;
  return Array.from({ length: cols * rows }, (_, i): Point => [
    x0 + (i % cols) * (photo.w + GAP),
    y0 + Math.floor(i / cols) * (photo.h + GAP),
  ]);
}

/** Keeps only what hangs together with the pixel (x, y); someone else in the picture does not. */
export function keepConnected(mask: Uint8Array, stride: number, offset: number, w: number, h: number, x: number, y: number, least = 30) {
  const seen = new Uint8Array(w * h);
  const stack = [Math.round(y) * w + Math.round(x)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const cx = i % w;
    for (const j of [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= w * h || seen[j] || mask[j * stride + offset] < least) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  for (let i = 0; i < w * h; i++) if (!seen[i]) mask[i * stride + offset] = 0;
}

/** Writes the print size into a JPEG made by a canvas. */
export function setDensity<T extends Uint8Array>(jpeg: T, dpi: number) {
  // SOI, then the JFIF header: units at 13, densities at 14 and 16.
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0 && jpeg[6] === 0x4a) jpeg.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 13);
  return jpeg;
}

/**
 * Takes a person off a flat green or blue backdrop: writes how solid each pixel is into alpha, and
 * gives half-covered ones, such as hair, their own colour back. False when there is no such backdrop.
 */
export function keyOut(data: Uint8ClampedArray, w: number, h: number, key: 'green' | 'blue') {
  const k = key === 'green' ? 1 : 2;
  const [p, q] = key === 'green' ? [0, 2] : [0, 1];
  const excess = (i: number) => data[i + k] - Math.max(data[i + p], data[i + q]);
  // The backdrop as it came out, along the top and the upper half of the sides.
  const rim: number[] = [];
  for (let x = 0; x < w; x += 4) rim.push((2 * w + x) * 4);
  for (let y = 0; y < h / 2; y += 4) rim.push((y * w + 2) * 4, (y * w + w - 3) * 4);
  rim.sort((a, b) => excess(a) - excess(b));
  const middle = rim[rim.length >> 1];
  const back = [data[middle], data[middle + 1], data[middle + 2]];
  const full = excess(middle);
  if (full < 90 || excess(rim[Math.floor(rim.length * 0.15)]) < full * 0.75) return false;
  for (let i = 0; i < data.length; i += 4) {
    const solid = 1 - Math.max(0, Math.min(1, (excess(i) / full - 0.06) / 0.8));
    if (solid > 0 && solid < 1) for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] - (1 - solid) * back[c]) / solid;
    data[i + k] = Math.min(data[i + k], Math.max(data[i + p], data[i + q]));
    data[i + 3] = solid * 255;
  }
  // Light from the backdrop also falls on the rim of ears and shoulders, which turns yellowish.
  const REACH = 4;
  const rimmed = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 0 && a < 255)
        for (let v = Math.max(0, y - REACH); v <= Math.min(h - 1, y + REACH); v++) rimmed.fill(1, v * w + Math.max(0, x - REACH), v * w + Math.min(w, x + REACH + 1));
    }
  for (let j = 0; j < rimmed.length; j++) if (rimmed[j]) data[j * 4 + k] = Math.min(data[j * 4 + k], (data[j * 4 + p] + data[j * 4 + q]) / 2);
  return true;
}

/** How far the points are from where they should be once moved, as a part of `size`. */
export function misfit(from: Point[], to: Point[], [a, b, c, d, e, f]: readonly number[], size: number) {
  const off = from.reduce((s, [x, y], i) => s + (a * x + c * y + e - to[i][0]) ** 2 + (b * x + d * y + f - to[i][1]) ** 2, 0);
  return Math.sqrt(off / from.length) / size;
}

/** The turn, scale and shift that brings the points `from` onto `to` as closely as possible. */
export function alignPoints(from: Point[], to: Point[]) {
  const mean = (p: Point[]) => [0, 1].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
  const [f, t] = [mean(from), mean(to)];
  let re = 0;
  let im = 0;
  let size = 0;
  from.forEach((p, i) => {
    const [x, y] = [p[0] - f[0], p[1] - f[1]];
    const [u, v] = [to[i][0] - t[0], to[i][1] - t[1]];
    re += x * u + y * v;
    im += x * v - y * u;
    size += x * x + y * y;
  });
  const [a, b] = [re / size, im / size];
  return [a, b, -b, a, t[0] - a * f[0] + b * f[1], t[1] - b * f[0] - a * f[1]] as const;
}
