// Finds faces and separates skin, hair and background. Runs entirely in the browser;
// the models come with the app (or are fetched once), and the photo never leaves the machine.
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import {
  blobBoxes,
  clamp,
  guidedFilter,
  resizePlane,
  softBlur,
  type Face,
  type Plane,
} from './math';
import type { Point } from './edit';
import { findSky } from './sky';
import { BROWS, CHEEKS, EYES, IRISES, LIDS, LIPS, LIP_REACH, MOUTH, OVAL, UNDER_EYES } from './landmarks';

export interface Analysis {
  faces: Face[];
  /** Typical face width in units of the long side; sets the retouching radius. */
  faceWidth: number;
  w: number;
  h: number;
  maskA: Uint8Array;
  maskB: Uint8Array;
  maskC: Uint8Array;
  /** Red: the sky. */
  maskD: Uint8Array;
}

// Inside the app (scripts/models.mjs puts them there); from Google only if they are missing,
// as in a browser version served without them. The checksums are those in scripts/models.mjs.
interface Model {
  file: string;
  url: string;
  sha256: string;
}
const MODELS = 'https://storage.googleapis.com/mediapipe-models';
const FACE_MODEL: Model = {
  file: 'face_landmarker.task',
  url: `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
};
const SEGMENT_MODEL: Model = {
  file: 'selfie_multiclass_256x256.tflite',
  url: `${MODELS}/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`,
  sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',
};
const MASK_SIZE = 1024;
const NO_FACE_WIDTH = 0.2;

/** Works in a worker too, which has no document. */
const newCanvas = (w: number, h: number) => {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
};

/** How far the one-off download of the models has come, 0..1. */
export type OnProgress = (done: number) => void;
// Used until the server has said how large each file is.
const FACE_BYTES = 3.8e6;
const SEGMENT_BYTES = 16.4e6;

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
/** Whether these are the very bytes of the model; a server answering a missing file with a page is not. */
const isModel = async (bytes: Uint8Array, model: Model) =>
  hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)) === model.sha256;

/** The model as it comes with the app, or null if it does not. */
async function bundledModel(base: string, model: Model): Promise<Uint8Array | null> {
  try {
    const response = await fetch(`${base}/models/${model.file}`);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return (await isModel(bytes, model)) ? bytes : null;
  } catch {
    return null;
  }
}

/** The model inside the app; otherwise fetched once and kept, so that later visits work without a connection. */
async function fetchModel(base: string, model: Model, onBytes: (got: number) => void): Promise<Uint8Array> {
  const inside = await bundledModel(base, model);
  if (inside) {
    onBytes(inside.length);
    return inside;
  }
  const { url } = model;
  const store = await globalThis.caches?.open('editphoto-models').catch(() => undefined);
  const kept = await store?.match(url).catch(() => undefined);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  const parts: Uint8Array[] = [];
  let got = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes((got += value.length));
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  if (!(await isModel(bytes, model))) throw new Error(`${url}: không đúng tệp mô hình`);
  await store?.put(url, new Response(bytes)).catch(() => {}); // no room: download again next time
  return bytes;
}

type Models = { face: FaceLandmarker; segment: ImageSegmenter };
let models: Promise<Models> | null = null;

function loadModels(base: string, onProgress: OnProgress): Promise<Models> {
  models ??= (async () => {
    const got = { face: 0, segment: 0 };
    const tell = () => onProgress(Math.min(1, (got.face + got.segment) / (FACE_BYTES + SEGMENT_BYTES)));
    const [files, faceModel, segmentModel] = await Promise.all([
      // A module worker can only load the module build of the runtime.
      FilesetResolver.forVisionTasks(base, typeof document === 'undefined'),
      fetchModel(base, FACE_MODEL, (n) => ((got.face = n), tell())),
      fetchModel(base, SEGMENT_MODEL, (n) => ((got.segment = n), tell())),
    ]);
    onProgress(1);
    const withFallback = async <T>(create: (delegate: 'GPU' | 'CPU') => Promise<T>) => {
      try {
        return await create('GPU');
      } catch {
        return create('CPU');
      }
    };
    // One after the other: while starting, they share a global.
    const face = await withFallback((delegate) =>
      FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: faceModel.slice(), delegate },
        runningMode: 'IMAGE',
        numFaces: 8,
      }),
    );
    const segment = await withFallback((delegate) =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: segmentModel.slice(), delegate },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
    );
    return { face, segment };
  })();
  models.catch(() => (models = null)); // let the next attempt retry the download
  return models;
}

function drawScaled(bitmap: ImageBitmap, max: number, box = [0, 0, 1, 1]) {
  const sw = (box[2] - box[0]) * bitmap.width;
  const sh = (box[3] - box[1]) * bitmap.height;
  const k = Math.min(1, max / Math.max(sw, sh));
  const canvas = newCanvas(Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    bitmap,
    box[0] * bitmap.width,
    box[1] * bitmap.height,
    sw,
    sh,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return { canvas, ctx };
}

function detectFaces(face: FaceLandmarker, bitmap: ImageBitmap, faceSkin: Plane): Face[] {
  const long = Math.max(bitmap.width, bitmap.height);
  const found: Face[] = [];
  const detect = (box: number[]) => {
    const { canvas } = drawScaled(bitmap, MASK_SIZE, box);
    for (const landmarks of face.detect(canvas).faceLandmarks) {
      const points = landmarks.map(
        (l): Point => [
          ((box[0] + l.x * (box[2] - box[0])) * bitmap.width) / long,
          ((box[1] + l.y * (box[3] - box[1])) * bitmap.height) / long,
        ],
      );
      const width = Math.hypot(points[454][0] - points[234][0], points[454][1] - points[234][1]);
      const nose = points[1];
      const known = found.some(
        (f) => Math.hypot(f.points[1][0] - nose[0], f.points[1][1] - nose[1]) < f.width / 2,
      );
      if (!known && width > 0) found.push({ points, width });
    }
  };

  detect([0, 0, 1, 1]);
  // The detector misses small faces, so look closer wherever there is face skin without one.
  const coarse = resizePlane(faceSkin, 256, 256);
  for (const [x0, y0, x1, y1] of blobBoxes(coarse, 0.5, 20).slice(0, 12)) {
    const covered = found.some(({ points }) => {
      const x = (points[1][0] * long) / bitmap.width;
      const y = (points[1][1] * long) / bitmap.height;
      return x > x0 && x < x1 && y > y0 && y < y1;
    });
    if (covered) continue;
    const half = Math.max((x1 - x0) * bitmap.width, (y1 - y0) * bitmap.height) * 1.1;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    detect([
      clamp(cx - half / bitmap.width),
      clamp(cy - half / bitmap.height),
      clamp(cx + half / bitmap.width),
      clamp(cy + half / bitmap.height),
    ]);
  }
  return found;
}

/** `base` is the address of the folder with MediaPipe's runtime. */
export async function analyze(bitmap: ImageBitmap, base: string, onProgress: OnProgress): Promise<Analysis> {
  const { face, segment } = await loadModels(base, onProgress);
  const { canvas, ctx } = drawScaled(bitmap, MASK_SIZE);
  const { width: w, height: h } = canvas;
  const n = w * h;

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const guide: Plane = { w, h, data: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    guide.data[i] = (0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2]) / 255;
  }

  // Classes: background, hair, body skin, face skin, clothes, accessories.
  const result = segment.segment(canvas);
  const classes = (result.confidenceMasks ?? []).map(
    (m): Plane => ({ w: m.width, h: m.height, data: m.getAsFloat32Array().slice() }),
  );
  result.close();
  if (classes.length < 6) throw new Error('Mô hình tách nền trả về kết quả không hợp lệ.');
  const [background, hair, body, faceSkin] = classes.map((c) => resizePlane(c, w, h));

  const radius = Math.max(w, h) * 0.008;
  const person = guidedFilter(
    guide,
    { w, h, data: background.data.map((v) => 1 - v) },
    radius,
    4e-4,
  );
  const skin = guidedFilter(
    guide,
    { w, h, data: body.data.map((v, i) => clamp(v + faceSkin.data[i])) },
    radius,
    2e-3,
  );

  // From left to right, the order people are listed in.
  const faces = detectFaces(face, bitmap, faceSkin).sort((p, q) => p.points[1][0] - q.points[1][0]);
  const widths = faces.map((f) => f.width).sort((a, b) => a - b);
  const faceWidth = widths.length ? widths[Math.floor(widths.length / 2)] : NO_FACE_WIDTH;

  const layer = newCanvas(w, h);
  const pen = layer.getContext('2d', { willReadFrequently: true })!;
  const long = Math.max(w, h);
  /** Draws a shape for every face, softened relative to the face size. */
  const paint = (soft: number, grow: number, shape: (f: Face) => void): Plane => {
    pen.fillStyle = '#000';
    pen.fillRect(0, 0, w, h);
    pen.fillStyle = pen.strokeStyle = '#fff';
    pen.lineJoin = 'round';
    for (const f of faces) {
      pen.lineWidth = Math.max(0.01, 2 * grow * f.width * long);
      shape(f);
    }
    const pixels = pen.getImageData(0, 0, w, h).data;
    const data = new Float32Array(n);
    for (let i = 0; i < n; i++) data[i] = pixels[i * 4] / 255;
    return softBlur({ w, h, data }, soft * faceWidth * long);
  };
  const polygon = (f: Face, loop: number[]) => {
    pen.beginPath();
    loop.forEach((i) => pen.lineTo(f.points[i][0] * long, f.points[i][1] * long));
    pen.closePath();
    pen.fill();
    if (pen.lineWidth > 0.5) pen.stroke();
  };

  // The segmentation sometimes takes part of a forehead for background; a face never is.
  const ovals = paint(0.03, 0, (f) => {
    const [nose, top] = [f.points[1], f.points[10]];
    const up = [top[0] - nose[0], top[1] - nose[1]];
    const tall = up[0] ** 2 + up[1] ** 2;
    // The face mesh stops short of the hairline, so its top is drawn out to there.
    const points = f.points.map(([x, y]): Point => {
      const k = 0.4 * clamp(((x - nose[0]) * up[0] + (y - nose[1]) * up[1]) / tall) ** 2;
      return [x + up[0] * k, y + up[1] * k];
    });
    polygon({ ...f, points }, OVAL);
  });
  const eyes = paint(0.02, 0, (f) => EYES.forEach((loop) => polygon(f, loop)));
  const keepOut = paint(0.03, 0.02, (f) =>
    [...EYES, ...BROWS, LIPS].forEach((loop) => polygon(f, loop)),
  );
  const underEyes = paint(0.06, 0, (f) => UNDER_EYES.forEach((loop) => polygon(f, loop)));
  const mouth = paint(0.012, 0, (f) => polygon(f, MOUTH));
  const lips = paint(0.02, 0, (f) => polygon(f, LIPS));
  // Where on the lips a pixel is: 0 at the seam, 1 on the outline, up to LIP_REACH past it.
  // Both loops run the same way round, so the rings between them are a blend of the two.
  const depth = new Float32Array(n).fill(1);
  {
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, w, h);
    pen.lineWidth = 0.01;
    for (let step = 26; step >= 0; step--) {
      const t = (step / 26) * LIP_REACH;
      const ink = Math.round((step / 26) * 255);
      pen.fillStyle = pen.strokeStyle = `rgb(${ink} ${ink} ${ink})`;
      for (const { points } of faces) {
        pen.beginPath();
        LIPS.forEach((outer, i) => {
          const [a, b] = [points[MOUTH[i]], points[outer]];
          pen.lineTo((a[0] + (b[0] - a[0]) * t) * long, (a[1] + (b[1] - a[1]) * t) * long);
        });
        pen.closePath();
        pen.fill();
      }
    }
    const pixels = pen.getImageData(0, 0, w, h).data;
    for (let i = 0; i < n; i++) depth[i] = pixels[i * 4] / 255;
  }
  const lipDepth = softBlur({ w, h, data: depth }, 0.008 * faceWidth * long);
  const cheeks = paint(0.16, 0, (f) =>
    CHEEKS.forEach((i) => {
      pen.beginPath();
      pen.arc(f.points[i][0] * long, f.points[i][1] * long, 0.13 * f.width * long, 0, 7);
      pen.fill();
    }),
  );

  const brows = paint(0.012, 0, (f) => BROWS.forEach((loop) => polygon(f, loop)));
  const lids = paint(0.03, 0, (f) => LIDS.forEach((loop) => polygon(f, loop)));
  // A ring: the pupil stays dark, as it does behind a real coloured lens.
  const iris = paint(0.005, 0, (f) => {
    for (const [centre, ...rim] of IRISES) {
      if (!f.points[centre]) continue; // model without iris landmarks
      const [x, y] = f.points[centre];
      const r =
        rim.reduce((sum, i) => sum + Math.hypot(f.points[i][0] - x, f.points[i][1] - y), 0) /
        rim.length;
      for (const [k, ink] of [[1.02, '#fff'], [0.4, '#000']] as const) {
        pen.fillStyle = ink;
        pen.beginPath();
        pen.arc(x * long, y * long, r * k * long, 0, 7);
        pen.fill();
      }
    }
  });
  const hairStrands = guidedFilter(guide, hair, radius, 1e-3);

  const maskA = new Uint8Array(n * 4);
  const maskB = new Uint8Array(n * 4);
  const maskC = new Uint8Array(n * 4);
  const maskD = new Uint8Array(n * 4);
  const sky = findSky(rgba, guide, person);
  for (let i = 0; i < n; i++) {
    maskD[i * 4] = sky.data[i] * 255;
    maskC[i * 4] = iris.data[i] * eyes.data[i] * 255;
    maskC[i * 4 + 1] = lids.data[i] * (1 - eyes.data[i]) * 255;
    maskC[i * 4 + 2] = brows.data[i] * 255;
    maskC[i * 4 + 3] = clamp(hairStrands.data[i]) * 255;
    const clear = 1 - keepOut.data[i];
    maskA[i * 4] = skin.data[i] * clear * 255;
    maskA[i * 4 + 1] = underEyes.data[i] * clear * 255;
    maskA[i * 4 + 2] = mouth.data[i] * 255;
    maskA[i * 4 + 3] = eyes.data[i] * 255;
    maskB[i * 4] = lips.data[i] * (1 - mouth.data[i]) * 255;
    maskB[i * 4 + 1] = cheeks.data[i] * 255;
    maskB[i * 4 + 2] = Math.max(person.data[i], ovals.data[i]) * 255;
    maskB[i * 4 + 3] = lipDepth.data[i] * 255;
  }
  return { faces, faceWidth, w, h, maskA, maskB, maskC, maskD };
}
