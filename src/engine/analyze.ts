// Finds faces and separates skin, hair and background. Runs entirely in the browser;
// only the model files are fetched, the photo never leaves the machine.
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

export interface Analysis {
  faces: Face[];
  /** Typical face width in units of the long side; sets the retouching radius. */
  faceWidth: number;
  w: number;
  h: number;
  maskA: Uint8Array;
  maskB: Uint8Array;
  maskC: Uint8Array;
}

const MODELS = 'https://storage.googleapis.com/mediapipe-models';
const FACE_MODEL = `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`;
const SEGMENT_MODEL = `${MODELS}/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`;
const MASK_SIZE = 1024;
const NO_FACE_WIDTH = 0.2;

// Landmark index loops from the MediaPipe face mesh.
const EYES = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
];
const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
];
const UNDER_EYES = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 244, 233, 232, 231, 230, 229, 228, 31, 226],
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 464, 453, 452, 451, 450, 449, 448, 261, 446],
];
const LIPS = [
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
];
const MOUTH = [
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191,
];
const CHEEKS = [50, 280];
/** From the lash line up to just under the brow, where eye shadow goes. */
const LIDS = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133, 189, 221, 222, 223, 224, 225, 113],
  [263, 466, 388, 387, 386, 385, 384, 398, 362, 413, 441, 442, 443, 444, 445, 342],
];
/** Centre, then four points on the rim. */
const IRISES = [
  [468, 469, 470, 471, 472],
  [473, 474, 475, 476, 477],
];

type Models = { face: FaceLandmarker; segment: ImageSegmenter };
let models: Promise<Models> | null = null;

function loadModels(): Promise<Models> {
  models ??= (async () => {
    const files = await FilesetResolver.forVisionTasks(`${import.meta.env.BASE_URL}mediapipe`);
    const withFallback = async <T>(create: (delegate: 'GPU' | 'CPU') => Promise<T>) => {
      try {
        return await create('GPU');
      } catch {
        return create('CPU');
      }
    };
    const [face, segment] = await Promise.all([
      withFallback((delegate) =>
        FaceLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate },
          runningMode: 'IMAGE',
          numFaces: 8,
        }),
      ),
      withFallback((delegate) =>
        ImageSegmenter.createFromOptions(files, {
          baseOptions: { modelAssetPath: SEGMENT_MODEL, delegate },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }),
      ),
    ]);
    return { face, segment };
  })();
  models.catch(() => (models = null)); // let the next attempt retry the download
  return models;
}

function drawScaled(bitmap: ImageBitmap, max: number, box = [0, 0, 1, 1]) {
  const sw = (box[2] - box[0]) * bitmap.width;
  const sh = (box[3] - box[1]) * bitmap.height;
  const k = Math.min(1, max / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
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

export async function analyze(bitmap: ImageBitmap): Promise<Analysis> {
  const { face, segment } = await loadModels();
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

  const faces = detectFaces(face, bitmap, faceSkin);
  const widths = faces.map((f) => f.width).sort((a, b) => a - b);
  const faceWidth = widths.length ? widths[Math.floor(widths.length / 2)] : NO_FACE_WIDTH;

  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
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

  const eyes = paint(0.02, 0, (f) => EYES.forEach((loop) => polygon(f, loop)));
  const keepOut = paint(0.03, 0.02, (f) =>
    [...EYES, ...BROWS, LIPS].forEach((loop) => polygon(f, loop)),
  );
  const underEyes = paint(0.06, 0, (f) => UNDER_EYES.forEach((loop) => polygon(f, loop)));
  const mouth = paint(0.012, 0, (f) => polygon(f, MOUTH));
  const lips = paint(0.02, 0, (f) => polygon(f, LIPS));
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
  for (let i = 0; i < n; i++) {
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
    maskB[i * 4 + 2] = person.data[i] * 255;
    maskB[i * 4 + 3] = 255;
  }
  return { faces, faceWidth, w, h, maskA, maskB, maskC };
}
