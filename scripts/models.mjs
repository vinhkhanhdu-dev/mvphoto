// Puts the two MediaPipe models into public/mediapipe/models, so that the app finds people and
// faces without a connection. Runs on every start of Vite, like copy-wasm.mjs; a file already in
// place with the right checksum is not downloaded again. Both are Apache 2.0 (docs/MODEL_EVALUATION.md).
// The same checksums are in src/engine/analyze.ts, which checks the files again before using them.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const ORIGIN = 'https://storage.googleapis.com/mediapipe-models';
export const MODELS = [
  {
    file: 'face_landmarker.task',
    url: `${ORIGIN}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
  {
    file: 'selfie_multiclass_256x256.tflite',
    url: `${ORIGIN}/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`,
    sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',
  },
];
const DIR = 'public/mediapipe/models';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

mkdirSync(DIR, { recursive: true });
// Apache 2.0 asks that whoever gets the files also gets the licence.
copyFileSync('node_modules/@mediapipe/tasks-vision/LICENSE', `${DIR}/LICENSE`);

for (const { file, url, sha256: want } of MODELS) {
  const path = `${DIR}/${file}`;
  if (existsSync(path) && sha256(readFileSync(path)) === want) continue;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const got = sha256(bytes);
    if (got !== want) throw new Error(`checksum ${got}, expected ${want}`);
    writeFileSync(path, bytes);
    console.log(`models: downloaded ${file}`);
  } catch (error) {
    // The browser version downloads them on first use instead; scripts/apk.mjs refuses to build without them.
    console.warn(`models: could not put ${file} in place: ${error instanceof Error ? error.message : error}`);
  }
}
