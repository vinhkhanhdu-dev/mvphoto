// The page's side of face analysis: hands photos to the worker, or does the work here where
// the worker cannot (an old WebView, for one).
import type { Analysis, OnProgress } from './analyze';
import type { Job, Reply } from './analyze.worker';

const base = new URL(`${import.meta.env.BASE_URL}mediapipe`, document.baseURI).href;
let worker: Worker | null = null;
let workerFails = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined';
let lastId = 0;

async function inWorker(bitmap: ImageBitmap, onProgress: OnProgress): Promise<Analysis> {
  const copy = await createImageBitmap(bitmap); // sending one away leaves nothing to draw
  const host = (worker ??= new Worker(new URL('./analyze.worker.ts', import.meta.url), { type: 'module' }));
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    const done = () => {
      host.removeEventListener('message', hear);
      host.removeEventListener('error', fail);
    };
    const hear = ({ data }: MessageEvent<Reply>) => {
      if (data.id !== id) return;
      if ('progress' in data) return onProgress(data.progress);
      done();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.analysis);
    };
    const fail = (e: ErrorEvent) => {
      done();
      reject(new Error(e.message || 'The worker did not start.'));
    };
    host.addEventListener('message', hear);
    host.addEventListener('error', fail);
    const job: Job = { id, bitmap: copy, base };
    host.postMessage(job, [copy]);
  });
}

export async function analyzePhoto(bitmap: ImageBitmap, onProgress: OnProgress): Promise<Analysis> {
  if (!workerFails) {
    try {
      return await inWorker(bitmap, onProgress);
    } catch (e) {
      console.warn(e);
    }
  }
  const { analyze } = await import('./analyze');
  const analysis = await analyze(bitmap, base, onProgress);
  // It works here and not there, so stop trying there.
  if (!workerFails) {
    workerFails = true;
    worker?.terminate();
    worker = null;
  }
  return analysis;
}
