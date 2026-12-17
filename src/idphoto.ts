// The automatic way from any portrait to a photo for papers: find the face, cut the person out,
// measure the head, balance the light. Everything here happens on this device, except `remake`.
import type { Analysis } from './engine/analyze';
import { DEFAULT_EDIT, DEFAULT_PARAMS, type Params, type Point } from './engine/edit';
import {
  alignPoints,
  checkFace,
  ID_SPECS,
  keepConnected,
  keyOut,
  measureHead,
  misfit,
  NO_ADJUST,
  place,
  planSheet,
  px,
  setDensity,
  sheetSpots,
  type Adjust,
  type Check,
  type Head,
  type IdSpec,
} from './engine/idspec';
import { autoTone, type Face } from './engine/math';
import { analyzeBitmap, openBitmap, renderCutout } from './media';

const MAX_SIDE = 4096;
/** The head and shoulders are worked on at this size at most. */
const WORK_SIDE = 2400;
export const PHOTO_DPI = 600;
export const SHEET_DPI = 300;
/** A head smaller than this comes out soft in print. */
const ENOUGH_PIXELS = 420;

export interface Source {
  bitmap: ImageBitmap;
  analysis: Analysis;
  face: Face;
  head: Head;
  checks: Check[];
  /** Whether the person is cut off by the left and the right edge of the picture. */
  sides: [boolean, boolean];
  tone: Partial<Params>;
  /** The outline in full detail, where it is known better than the analysis can tell. */
  matte?: ImageBitmap;
}

export interface Finish {
  light: boolean;
  retouch: boolean;
}

const RETOUCH: Partial<Params> = { smooth: 22, evenTone: 20, shine: 25, darkCircle: 25 };

const newCanvas = (w: number, h: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
};
const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không mã hóa được ảnh.'))), type, quality));

const biggest = (a: Analysis) => {
  if (!a.faces.length) throw new Error('Không thấy khuôn mặt nào. Hãy dùng ảnh chụp chính diện, đủ sáng.');
  return a.faces.reduce((best, f) => (f.width > best.width ? f : best));
};

/** The part of the photo that can end up in an ID photo: the head with plenty around it. */
function surroundings(face: Face, bitmap: ImageBitmap) {
  const long = Math.max(bitmap.width, bitmap.height);
  const [x, y] = [face.points[1][0] * long, face.points[1][1] * long];
  const size = face.width * long;
  const left = Math.max(0, Math.floor(x - 2.4 * size));
  const top = Math.max(0, Math.floor(y - 2.4 * size));
  return {
    left,
    top,
    w: Math.min(bitmap.width, Math.ceil(x + 2.4 * size)) - left,
    h: Math.min(bitmap.height, Math.ceil(y + 3.4 * size)) - top,
  };
}

/** Takes over the bitmap. `tell` hears how the one-off download of the models comes along. */
export async function study(full: ImageBitmap, tell: (progress: number) => void, matte?: ImageBitmap): Promise<Source> {
  let bitmap = full;
  let analysis = await analyzeBitmap(bitmap, tell);
  const people = analysis.faces.length;
  const { left, top, w, h } = surroundings(biggest(analysis), bitmap);
  // Seen from closer, the outline of the hair is much finer.
  if (!matte && (w * h < 0.7 * bitmap.width * bitmap.height || Math.max(w, h) > WORK_SIDE)) {
    const k = Math.min(1, WORK_SIDE / Math.max(w, h));
    const near = await createImageBitmap(bitmap, left, top, w, h, {
      resizeWidth: Math.round(w * k),
      resizeHeight: Math.round(h * k),
      resizeQuality: 'high',
    });
    const closer = await analyzeBitmap(near, tell);
    bitmap.close();
    bitmap = near;
    analysis = closer;
  }
  const face = biggest(analysis);
  const long = Math.max(bitmap.width, bitmap.height);
  const m = { w: analysis.w, h: analysis.h, data: analysis.maskB };
  const k = m.w / bitmap.width;
  if (matte) {
    const { ctx } = newCanvas(m.w, m.h);
    ctx.drawImage(matte, 0, 0, m.w, m.h);
    const { data } = ctx.getImageData(0, 0, m.w, m.h);
    for (let i = 0; i < data.length; i += 4) m.data[i + 2] = data[i + 3];
  }
  keepConnected(m.data, 4, 2, m.w, m.h, face.points[1][0] * long * k, face.points[1][1] * long * k);
  // On white even a trace of the old background shows as a grey haze, so the faint rim goes.
  if (!matte) for (let i = 2; i < m.data.length; i += 4) m.data[i] = Math.max(0, Math.min(255, (m.data[i] - 72) * 1.5));
  const mask = (x: number, y: number) => {
    const [i, j] = [Math.floor(x * k), Math.floor(y * k)];
    return i < 0 || j < 0 || i >= m.w || j >= m.h ? 0 : m.data[(j * m.w + i) * 4 + 2] / 255;
  };
  const head = measureHead(face, long, mask);

  // Only the person says how the light was; the background goes anyway.
  const { ctx } = newCanvas(256, (256 * bitmap.height) / bitmap.width);
  ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
  const { data, width } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  const person: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const p = i / 4;
    const [x, y] = [((p % width) + 0.5) * (bitmap.width / width), (Math.floor(p / width) + 0.5) * (bitmap.width / width)];
    if (mask(x, y) > 0.8) person.push(data[i], data[i + 1], data[i + 2], 255);
  }
  const checks = checkFace(face, people);
  if (head.crown[1] < head.height * 0.03) checks.push({ ok: false, text: 'Đỉnh đầu bị cắt mất' });
  checks.push(
    head.height < ENOUGH_PIXELS
      ? { ok: false, text: 'Khuôn mặt hơi nhỏ, in ra có thể mờ' }
      : { ok: true, text: 'Đủ nét để in' },
  );
  const { width: bw, height: bh } = bitmap;
  const touches = (x: number) => [0.8, 0.9, 0.98].some((y) => mask(x, y * bh) > 0.5);
  return {
    bitmap,
    analysis,
    face,
    head,
    checks,
    sides: [touches(bw * 0.004), touches(bw * 0.996)],
    tone: autoTone(Uint8ClampedArray.from(person)),
    matte,
  };
}

export const openPhoto = async (file: File, tell: (progress: number) => void) => study(await openBitmap(file, MAX_SIDE), tell);

/** The person alone, on nothing. */
export async function cutOut({ bitmap, analysis, tone, matte }: Source, { light, retouch }: Finish) {
  const cut = await renderCutout(bitmap, analysis, {
    ...DEFAULT_EDIT,
    bg: { ...DEFAULT_EDIT.bg, mode: matte ? DEFAULT_EDIT.bg.mode : 'transparent' },
    params: { ...DEFAULT_PARAMS, ...(light && tone), ...(retouch && RETOUCH) },
  });
  if (!matte) return cut;
  const { canvas, ctx } = newCanvas(cut.width, cut.height);
  ctx.drawImage(cut, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(matte, 0, 0, cut.width, cut.height);
  cut.close();
  return createImageBitmap(canvas);
}

export function draw(
  ctx: CanvasRenderingContext2D,
  cut: ImageBitmap,
  head: Head,
  spec: Pick<IdSpec, 'head' | 'top'>,
  bg: string,
  adjust: Adjust = NO_ADJUST,
) {
  const { width: w, height: h } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(...place(head, spec, w, h, adjust));
  ctx.drawImage(cut, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Whether the picture ends before the ID photo does, so that the body would look cut off. */
export function bodyMissing(source: Source, spec: IdSpec, adjust: Adjust) {
  const [w, h] = [spec.w * 10, spec.h * 10];
  const m = place(source.head, spec, w, h, adjust);
  const { width, height } = source.bitmap;
  const at = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  if (Math.min(at(width * 0.3, height)[1], at(width * 0.7, height)[1]) < h - 1) return true;
  // The sides only matter as far down as the shoulders.
  return [0.8, 1].some((y) => (source.sides[0] && at(0, height * y)[0] > 1) || (source.sides[1] && at(width, height * y)[0] < w - 1));
}

const MOST_DOWN = 5;
const MOST_LARGER = 14;

/** A tightly framed portrait is moved down and enlarged a little, so that the body fills the photo. */
export function fitBody(source: Source, spec: IdSpec, adjust: Adjust): Adjust {
  for (let size = 0; size <= MOST_LARGER; size++)
    for (let y = 0; y <= MOST_DOWN; y++) {
      const fitted = { ...adjust, size: adjust.size + size, y: adjust.y + y };
      if (!bodyMissing(source, spec, fitted)) return fitted;
    }
  return adjust;
}

// ---------------------------------------------------------------- files

const jpeg = async (canvas: HTMLCanvasElement, dpi: number) => {
  const bytes = new Uint8Array(await (await toBlob(canvas, 'image/jpeg', 0.95)).arrayBuffer());
  return new Blob([setDensity(bytes, dpi)], { type: 'image/jpeg' });
};

export interface Look {
  cut: ImageBitmap;
  head: Head;
  spec: IdSpec;
  bg: string;
  adjust: Adjust;
}

function single({ cut, head, spec, bg, adjust }: Look, dpi: number) {
  const { canvas, ctx } = newCanvas(px(spec.w, dpi), px(spec.h, dpi));
  draw(ctx, cut, head, spec, bg, adjust);
  return canvas;
}

export const photoFile = (look: Look) => jpeg(single(look, PHOTO_DPI), PHOTO_DPI);

export function drawSheet(look: Look, paper: { w: number; h: number }, dpi: number) {
  const { spec } = look;
  const plan = planSheet(paper, spec);
  const { canvas, ctx } = newCanvas(px(plan.w, dpi), px(plan.h, dpi));
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const photo = single(look, dpi);
  ctx.strokeStyle = '#b5b5b5'; // where to cut; a white photo has no edge of its own
  ctx.lineWidth = Math.max(1, dpi / 200);
  for (const [x, y] of sheetSpots(plan, spec)) {
    ctx.drawImage(photo, px(x, dpi), px(y, dpi));
    ctx.strokeRect(px(x, dpi), px(y, dpi), photo.width, photo.height);
  }
  return { canvas, plan };
}

export const sheetFile = (look: Look, paper: { w: number; h: number }) => jpeg(drawSheet(look, paper, SHEET_DPI).canvas, SHEET_DPI);

/** Opens the print dialog with the sheet at its true size. */
export async function printSheet(look: Look, paper: { w: number; h: number }) {
  const { w, h } = planSheet(paper, look.spec);
  const url = URL.createObjectURL(await sheetFile(look, paper));
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.srcdoc = `<style>@page{size:${w}mm ${h}mm;margin:0}body{margin:0}img{display:block;width:${w}mm;height:${h}mm}</style><img src="${url}">`;
  document.body.append(frame);
  await new Promise((r) => (frame.onload = r));
  frame.contentWindow!.print();
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

// ---------------------------------------------------------------- the studio version, by Codex

const OPENAI_URL = `${import.meta.env.BASE_URL}api/openai`;
/** One thing for Codex to do; a wish is in the user's own words. */
export interface Task {
  id: string;
  label: string;
  wish?: string;
}
export const STUDIO: Task = { id: 'own', label: 'Dựng ảnh studio' };
export const TASKS: Task[] = [
  { id: 'shirt', label: 'Sơ mi trắng' },
  { id: 'suit', label: 'Vest, cà vạt' },
  { id: 'blazer', label: 'Vest nữ' },
  { id: 'aodai', label: 'Áo dài trắng' },
  { id: 'hair', label: 'Gọn tóc, lộ tai' },
];
export const WISH_LENGTH = 300;
const CANVAS = { w: 1024, h: 1536 };
/** More chest than an ID photo shows, so that the body fills every size. */
const ROOMY = { head: 0.42, top: 0.14 };
/** The result is put together larger than it was drawn, to keep the detail of the real face. */
const ENLARGE = 1.5;
/**
 * A face drawn further off than this, as a part of its width, is not the same face any more. The
 * same face measured twice differs by 0.01; squashed by a fifth it is at 0.034.
 */
const MOST_OFF = 0.025;

export class CodexError extends Error {
  constructor(public kind: 'login' | 'limit' | 'crowded' | 'failed' | 'backdrop' | 'face') {
    super(PROBLEMS[kind] ?? PROBLEMS.failed);
  }
}
const PROBLEMS: Record<string, string> = {
  login: 'OpenAI yêu cầu đăng nhập lại.',
  limit: 'Tài khoản OpenAI đã hết lượt tạo ảnh. Hãy thử lại sau.',
  crowded: 'OpenAI đang quá tải, vẫn giữ ảnh trước đó. Lát nữa hãy bấm "Làm lại".',
  failed: 'Codex không xử lý được ảnh này, vẫn giữ ảnh trước đó.',
  backdrop: 'Codex trả về phông không sạch, vẫn giữ ảnh trước đó. Hãy bấm "Làm lại".',
  face: 'Codex vẽ lệch khuôn mặt nên ảnh đó bị loại, vẫn giữ ảnh trước đó. Hãy bấm "Làm lại".',
};
const FLAWS: Record<string, string> = {
  glasses: 'Đang đeo kính',
  hat: 'Đang đội mũ hoặc khăn',
  ears_hidden: 'Tai bị che',
  brows_hidden: 'Tóc che lông mày hoặc mắt',
  shadows: 'Mặt có bóng đổ hoặc lóa sáng',
  blurry: 'Khuôn mặt bị mờ',
  expression: 'Nét mặt chưa nghiêm',
};

/** Whether Codex is there at all, and signed in. */
export const askCodex = (): Promise<{ installed: boolean; ready: boolean }> =>
  fetch(OPENAI_URL)
    .then((r) => {
      if (!r.ok || !(r.headers.get('Content-Type') ?? '').includes('json')) throw new Error();
      return r.json();
    })
    .catch(() => ({ installed: false, ready: false }));

/** Opens OpenAI's sign-in page and waits for the user to finish there. */
export const signIn = (signal: AbortSignal) => fetch(`${OPENAI_URL}/login`, { method: 'POST', signal }).then((r) => r.ok);

/** Landmarks that no expression moves much: eye corners, nose, temples, chin. */
const STEADY = [33, 133, 362, 263, 1, 168, 234, 454, 152, 10];
/** Eyes, brows, nose and mouth as well: what makes a face look like somebody. */
const TELLING = [...STEADY, 159, 145, 386, 374, 70, 105, 107, 336, 334, 300, 48, 278, 2, 61, 291, 0, 17, 172, 397];
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

const spots = ({ face, bitmap }: Pick<Source, 'face' | 'bitmap'>, which: number[]) => {
  const long = Math.max(bitmap.width, bitmap.height);
  return which.map((i): Point => [face.points[i][0] * long, face.points[i][1] * long]);
};

/** Green, unless the person wears green. */
function keyFor(sent: HTMLCanvasElement) {
  const { canvas, ctx } = newCanvas(64, 96);
  ctx.drawImage(sent, 0, 0, 64, 96);
  // The middle, below the head: the clothes.
  const { data } = ctx.getImageData(12, 56, 40, canvas.height - 56);
  let [green, blue] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 1] - Math.max(data[i], data[i + 2]) > 25) green++;
    if (data[i + 2] - Math.max(data[i], data[i + 1]) > 25) blue++;
  }
  return green > 60 && green > blue ? 'blue' : 'green';
}

/** Puts the real face over the drawn one, in the light of the drawn one. */
function giveFaceBack(drawn: ImageData, source: Source, to: readonly [number, number, number, number, number, number], oval: Point[]) {
  const { width: w, height: h } = drawn;
  const real = newCanvas(w, h);
  real.ctx.setTransform(...to);
  real.ctx.drawImage(source.bitmap, 0, 0);
  const xs = oval.map((p) => p[0]);
  const ys = oval.map((p) => p[1]);
  const size = Math.max(...xs) - Math.min(...xs);
  const [cx, cy] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];

  // Drawn small and enlarged, which makes the edge soft; kept a little inside the jaw and the hairline.
  const soft = size / 22;
  const small = newCanvas(Math.ceil(w / soft), Math.ceil(h / soft));
  small.ctx.beginPath();
  for (const [x, y] of oval) small.ctx.lineTo((cx + (x - cx) * 0.9) / soft, (cy + (y - cy) * 0.9) / soft);
  small.ctx.fill();
  const shape = newCanvas(w, h);
  shape.ctx.drawImage(small.canvas, 0, 0, small.canvas.width * soft, small.canvas.height * soft);

  const [x0, y0] = [Math.max(0, Math.floor(cx - size)), Math.max(0, Math.floor(cy - size))];
  const [bw, bh] = [Math.min(w - x0, Math.ceil(2 * size)), Math.min(h - y0, Math.ceil(2 * size))];
  const face = real.ctx.getImageData(x0, y0, bw, bh).data;
  const cover = shape.ctx.getImageData(x0, y0, bw, bh).data;

  // Light and colour differ slowly across the face: compared in large tiles, detail does not count.
  const tile = size / 6;
  const [cols, rows] = [Math.ceil(bw / tile) + 1, Math.ceil(bh / tile) + 1];
  const sums = new Float64Array(cols * rows * 6);
  for (let y = 0; y < bh; y += 2)
    for (let x = 0; x < bw; x += 2) {
      const i = (y * bw + x) * 4;
      if (!cover[i + 3]) continue;
      // Shared out between the four nearest tile corners.
      const [u, v] = [x / tile, y / tile];
      const [c, r] = [Math.floor(u), Math.floor(v)];
      const d = ((y + y0) * w + x + x0) * 4;
      for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const part = (dc ? u - c : 1 - u + c) * (dr ? v - r : 1 - v + r);
        const at = ((r + dr) * cols + c + dc) * 6;
        for (let k = 0; k < 3; k++) {
          sums[at + k] += part * drawn.data[d + k];
          sums[at + 3 + k] += part * face[i + k];
        }
      }
    }
  const gain = (c: number, r: number, k: number) => {
    const at = (r * cols + c) * 6;
    return sums[at + 3 + k] ? Math.max(0.5, Math.min(2, sums[at + k] / sums[at + 3 + k])) : 1;
  };
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const i = (y * bw + x) * 4;
      const part = cover[i + 3] / 255;
      if (!part) continue;
      const [u, v] = [x / tile, y / tile];
      const [c, r] = [Math.floor(u), Math.floor(v)];
      const [fu, fv] = [u - c, v - r];
      const d = ((y + y0) * w + x + x0) * 4;
      for (let k = 0; k < 3; k++) {
        const g = (gain(c, r, k) * (1 - fu) + gain(c + 1, r, k) * fu) * (1 - fv) + (gain(c, r + 1, k) * (1 - fu) + gain(c + 1, r + 1, k) * fu) * fv;
        drawn.data[d + k] += (face[i + k] * g - drawn.data[d + k]) * part;
      }
    }
}

/** A small picture of the result for the history. */
export function miniature({ bitmap, matte, head }: Source) {
  const { canvas, ctx } = newCanvas(96, 128);
  draw(ctx, matte ?? bitmap, head, ID_SPECS[0], '#cfd8dc');
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Codex draws the portrait anew as taken in a studio: hair, neck, shoulders, light, and whatever
 * else the task is, on a backdrop that comes off cleanly. It goes on from `from`, which may be an
 * earlier result. The face always comes from `real`, the photo itself, so that it does not wear off
 * from step to step and the papers still show the same person.
 */
export async function remake(from: Source, real: Source, task: Task, signal: AbortSignal): Promise<Source> {
  const sent = newCanvas(CANVAS.w, CANVAS.h);
  const lay = (under: string) => draw(sent.ctx, from.matte ?? from.bitmap, from.head, ROOMY, under);
  // A photo goes with its own background: there the true outline of the hair can be seen.
  lay('#d4d6d8');
  const key = keyFor(sent.canvas);
  if (from.matte) lay(key === 'green' ? '#00ff00' : '#0000ff');
  const query = new URLSearchParams({ task: task.id, key, ...(task.wish && { wish: task.wish }) });
  const response = await fetch(`${OPENAI_URL}/photo?${query}`, { method: 'POST', body: await toBlob(sent.canvas, 'image/png'), signal });
  const answer = (await response.json().catch(() => ({ error: 'failed' }))) as { error?: CodexError['kind']; image: string; flaws: string[] };
  if (!response.ok) throw new CodexError(answer.error ?? 'failed');

  const raw = await createImageBitmap(await (await fetch(`data:image/png;base64,${answer.image}`)).blob());
  const k = (CANVAS.h * ENLARGE) / raw.height;
  const big = newCanvas(raw.width * k, raw.height * k);
  big.ctx.drawImage(raw, 0, 0, big.canvas.width, big.canvas.height);
  const { width: w, height: h } = big.canvas;
  raw.close();
  const bitmap = await createImageBitmap(big.canvas);
  const whole = { bitmap, face: (await analyzeBitmap(bitmap, () => {})).faces[0] };
  if (!whole.face) throw new CodexError('face');
  const to = alignPoints(spots(real, STEADY), spots(whole, STEADY));
  const off = misfit(spots(real, TELLING), spots(whole, TELLING), to, whole.face.width * Math.max(w, h));
  const oval = spots(whole, OVAL);
  bitmap.close();
  if (off > MOST_OFF) throw new CodexError('face');

  const picture = big.ctx.getImageData(0, 0, w, h);
  if (!keyOut(picture.data, w, h, key)) throw new CodexError('backdrop');
  giveFaceBack(picture, real, to, oval);
  const matte = await createImageBitmap(picture);
  // The picture itself is solid: what is half covered gets its transparency from the matte, once.
  for (let i = 3; i < picture.data.length; i += 4) {
    if (!picture.data[i]) picture.data.set([212, 214, 216], i - 3);
    picture.data[i] = 255;
  }
  const made = await study(await createImageBitmap(picture), () => {}, matte);
  return { ...made, checks: [...real.checks, ...answer.flaws.flatMap((f) => (FLAWS[f] && !(task.id === 'hair' && f === 'ears_hidden') ? [{ ok: false, text: FLAWS[f] }] : []))] };
}
