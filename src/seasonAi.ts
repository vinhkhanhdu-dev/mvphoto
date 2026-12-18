// The season drawn anew by OpenAI through Codex on the computer (see server/openai.ts): by the page
// opened there, or by the app on a phone paired with it (see aiLink.ts).
// The AI draws the scene; the people are put back from the photo itself, at its own size, so that
// faces and text are never redrawn. The result is a new photo; the original stays as it was.
import { drawOnComputer, type Computer } from './aiLink';
import { bestShift, edgeMap } from './engine/align';
import { SEASONS, type SeasonKind } from './engine/season';
import { getAnalysis, isNative, openBitmap } from './media';
import type { Photo } from './store';

const OPENAI_URL = `${import.meta.env.BASE_URL}api/openai`;
/** Larger photos are put together at this size on their long side; a phone has less memory for it. */
const MOST = isNative ? 4096 : 8192;
/** The sizes the image tool draws: wide, tall, square. */
const SIZES = [
  [1536, 1024],
  [1024, 1536],
  [1024, 1024],
] as const;
/** Width the photo and the drawing are compared at. */
const COMPARE = 256;
/** How far, at that width, the drawing may have moved and still be put right. */
const REACH = 6;
/** Below this likeness the drawing is taken not to lie on the photo, and people are not put back. */
const ALIKE = 0.3;

const PROBLEMS: Record<string, string> = {
  login: 'OpenAI yêu cầu đăng nhập lại (trên máy tính).',
  limit: 'Tài khoản OpenAI đã hết lượt tạo ảnh. Hãy thử lại sau.',
  crowded: 'OpenAI đang quá tải. Lát nữa hãy thử lại.',
  failed: 'Codex không vẽ được ảnh này. Hãy thử lại.',
};
export class SeasonAiError extends Error {
  constructor(public kind: string) {
    super(PROBLEMS[kind] ?? PROBLEMS.failed);
  }
}

export interface SeasonResult {
  file: File;
  /** kept: people put back from the photo. moved: the drawing did not line up, so it is as drawn. */
  people: 'kept' | 'moved' | 'none';
}

const canvasOf = (w: number, h: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })!] as const;
};
const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new SeasonAiError('failed'))), type, quality));

/** Part of a picture, small and grey. */
function greyOf(source: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, w: number, h: number) {
  const [, g] = canvasOf(w, h);
  g.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  const grey = new Float32Array(w * h);
  for (let i = 0; i < grey.length; i++) grey[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return grey;
}

/** The people of the photo as a mask, a little inside their outline, or null when there are none. */
function peopleMask(mask: Uint8Array, w: number, h: number) {
  const [canvas, g] = canvasOf(w, h);
  const image = g.createImageData(w, h);
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // The least of the place and its neighbours: the drawn scene shows a pixel past the edge
      // rather than the photo's old background.
      let v = 255;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) v = Math.min(v, mask[(Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, x + i))) * 4 + 2]);
      image.data[(y * w + x) * 4 + 3] = v;
      if (v > 128) count++;
    }
  }
  g.putImageData(image, 0, 0);
  return count > w * h * 0.005 ? canvas : null;
}

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** The PNG drawn in the season, as base64: by this page's own server, or by a computer the phone is paired with. */
async function drawn(png: Blob, kind: SeasonKind, signal: AbortSignal, computer?: Computer) {
  const answer = computer
    ? await drawOnComputer(computer, await toBase64(png), kind)
    : await fetch(`${OPENAI_URL}/season?kind=${kind}`, { method: 'POST', body: png, signal }).then(
        async (r) => ({ ok: r.ok, ...((await r.json().catch(() => ({}))) as { image?: string; error?: string }) }),
      );
  signal.throwIfAborted();
  if ('image' in answer && answer.image && (!('ok' in answer) || answer.ok)) return answer.image;
  throw new SeasonAiError(('error' in answer && answer.error) || 'failed');
}

/**
 * A copy of the photo in the other season, the size of the photo, as a file named after it.
 * Drawn by the computer this page runs on, or on a phone by the computer it is paired with.
 */
export async function seasonByAi(photo: Photo, kind: SeasonKind, signal: AbortSignal, computer?: Computer): Promise<SeasonResult> {
  const full = await openBitmap(photo.file, MOST);
  let picture: ImageBitmap | null = null;
  try {
    const [fw, fh] = [full.width, full.height];
    const [W, H] = fw / fh > 1.2 ? SIZES[0] : fh / fw > 1.2 ? SIZES[1] : SIZES[2];
    // The photo whole in the middle of the size the tool draws; the margins a blurred stretch of
    // it, which is cut off again, so the result has the photo's own shape.
    const k = Math.min(W / fw, H / fh);
    const [pw, ph] = [Math.round(fw * k), Math.round(fh * k)];
    const [px, py] = [Math.floor((W - pw) / 2), Math.floor((H - ph) / 2)];
    const [sent, sg] = canvasOf(W, H);
    const cover = Math.max(W / fw, H / fh);
    sg.filter = 'blur(24px)';
    sg.drawImage(full, (W - fw * cover) / 2, (H - fh * cover) / 2, fw * cover, fh * cover);
    sg.filter = 'none';
    sg.drawImage(full, px, py, pw, ph);

    const image = await drawn(await toBlob(sent, 'image/png'), kind, signal, computer);
    picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
    const crop = { x: (px * picture.width) / W, y: (py * picture.height) / H, w: (pw * picture.width) / W, h: (ph * picture.height) / H };

    // Does the drawn scene lie where the photo's does? Compared small, by their edges.
    const [cw, ch] = [COMPARE, Math.max(16, Math.round((COMPARE * fh) / fw))];
    const hit = bestShift(
      edgeMap(greyOf(full, 0, 0, fw, fh, cw, ch), cw, ch),
      edgeMap(greyOf(picture, crop.x, crop.y, crop.w, crop.h, cw, ch), cw, ch),
      cw,
      ch,
      REACH,
    );
    const lined = hit.score >= ALIKE;

    // The drawn scene at the photo's size, moved onto the photo; unmoved underneath to fill the edge.
    const [out, og] = canvasOf(fw, fh);
    og.imageSmoothingQuality = 'high';
    og.drawImage(picture, crop.x, crop.y, crop.w, crop.h, 0, 0, fw, fh);
    if (lined && (hit.dx || hit.dy)) og.drawImage(picture, crop.x, crop.y, crop.w, crop.h, (hit.dx * fw) / cw, (hit.dy * fh) / ch, fw, fh);

    let people: SeasonResult['people'] = 'none';
    const analysis = await getAnalysis(photo).catch(() => null);
    // Only with a face found: without one the person mask now and then takes a rock or a tree.
    const mask = analysis && analysis.faces.length > 0 ? peopleMask(analysis.maskB, analysis.w, analysis.h) : null;
    if (mask) people = lined ? 'kept' : 'moved';
    if (mask && lined) {
      // The people themselves, from the photo, with a soft edge.
      const [cut, cg] = canvasOf(fw, fh);
      cg.drawImage(full, 0, 0);
      cg.globalCompositeOperation = 'destination-in';
      cg.filter = `blur(${Math.max(1, Math.round(Math.max(fw, fh) * 0.002))}px)`;
      cg.imageSmoothingQuality = 'high';
      cg.drawImage(mask, 0, 0, fw, fh);
      og.drawImage(cut, 0, 0);
    }
    const base = photo.name.replace(/\.[^.]+$/, '');
    const name = `${base} - Mùa ${SEASONS[kind].label.toLowerCase()} AI.jpg`;
    return { file: new File([await toBlob(out, 'image/jpeg', 0.92)], name, { type: 'image/jpeg' }), people };
  } finally {
    full.close();
    picture?.close();
  }
}
