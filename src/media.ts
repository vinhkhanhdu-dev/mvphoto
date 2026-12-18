// Decoding, caching, analysis scheduling and export.
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Zip, ZipPassThrough, zipSync } from 'fflate';
import type { Analysis } from './engine/analyze';
import { analyzePhoto } from './engine/analyzer';
import { DEFAULT_EDIT, needsAnalysis, type Edit, type Heal, type Look, type Point } from './engine/edit';
import { autoTone, colorStats, findHealSource, matchColors, strokeDabs } from './engine/math';
import { MAX_FACES, personOf, type Person } from './engine/regions';
import { measure } from './engine/scopes';
import { skyExtent } from './engine/sky';
import { addExport } from './library';
import { Renderer, type DeepImage } from './engine/renderer';
import { decodeRaw, isRaw, readRawInfo, toBitmap } from './raw';
import { useStore, type Photo } from './store';

/** A phone's screen shows no more than this, and every pixel is worked out again on each change. */
const PREVIEW_SIZE = Math.min(screen.width, screen.height) < 600 ? 1600 : 2560;
const THUMB_SIZE = 240;

/** Keeps the most recently used values; evicted ones are cleaned up. */
class Recent<T> {
  private map = new Map<string, Promise<T>>();
  constructor(
    private limit: number,
    private dispose: (value: T) => void = () => {},
  ) {}

  get(id: string, load: () => Promise<T>): Promise<T> {
    const value = this.map.get(id) ?? load();
    this.map.delete(id);
    this.map.set(id, value);
    value.catch(() => this.map.delete(id));
    for (const [old] of this.map) {
      if (this.map.size <= this.limit) break;
      this.delete(old);
    }
    return value;
  }
  delete(id: string) {
    this.map.get(id)?.then(this.dispose, () => {});
    this.map.delete(id);
  }
}

interface Preview {
  bitmap: ImageBitmap;
  /** What to render from: the bitmap, or for RAW files the same picture with more bits. */
  source: ImageBitmap | DeepImage;
}

const previews = new Recent<Preview>(6, (p) => p.bitmap.close());
const analyses = new Recent<Analysis>(24);
const backgrounds = new Map<string, ImageBitmap>();

async function scaledBitmap(source: Blob | ImageBitmap, max: number): Promise<ImageBitmap> {
  const full = source instanceof Blob ? await createImageBitmap(source) : source;
  const k = max / Math.max(full.width, full.height);
  if (k >= 1 && source instanceof Blob) return full;
  const options: ImageBitmapOptions = {
    resizeWidth: Math.max(1, Math.round(full.width * Math.min(1, k))),
    resizeHeight: Math.max(1, Math.round(full.height * Math.min(1, k))),
    resizeQuality: 'high',
  };
  const small = await createImageBitmap(full, options);
  if (source instanceof Blob) full.close();
  return small;
}

export const getPreview = (photo: Photo) =>
  previews.get(photo.id, async () => {
    if (isRaw(photo.file)) {
      const source = await decodeRaw(photo.file, PREVIEW_SIZE);
      return { source, bitmap: await toBitmap(source) };
    }
    const bitmap = await scaledBitmap(photo.file, PREVIEW_SIZE);
    return { source: bitmap, bitmap };
  });

export const getSmallPreview = async (photo: Photo, size: number) =>
  scaledBitmap((await getPreview(photo)).bitmap, size);

// The models are not re-entrant and block the page, so photos are analysed one at a time.
let queue: Promise<unknown> = Promise.resolve();

export function getAnalysis(photo: Photo): Promise<Analysis> {
  return analyses.get(photo.id, () => {
    const { setAnalysis } = useStore.getState();
    setAnalysis(photo.id, { state: 'running', faces: 0 });
    let told = 0;
    const tell = (progress: number) => {
      if (progress - told < 0.03 && progress < 1) return;
      told = progress;
      setAnalysis(photo.id, { state: 'running', faces: 0, progress });
    };
    const job = queue.then(async () => analyzePhoto((await getPreview(photo)).bitmap, tell));
    queue = job.catch(() => {});
    job.then(
      async (a) => {
        const people = a.faces.length > 1 ? a.faces.slice(0, MAX_FACES).map(personOf) : [];
        const bitmap = people.length ? await getPreview(photo).then((p) => p.bitmap, () => null) : null;
        setAnalysis(photo.id, {
          state: 'done',
          faces: a.faces.length,
          sky: skyExtent(a.maskD, a.w, a.h) > 0,
          people: people.map((p) => ({ ...p, face: bitmap ? facePicture(bitmap, p) : '' })),
        });
      },
      (e: unknown) => {
        console.error(e);
        setAnalysis(photo.id, { state: 'error', faces: 0, message: String(e) });
      },
    );
    return job;
  });
}

const FACE_SIZE = 72;
/** A small picture of one face, to pick somebody by. */
function facePicture(bitmap: ImageBitmap, { at, width }: Person): string {
  const long = Math.max(bitmap.width, bitmap.height);
  const side = width * long * 1.6;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = FACE_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, at[0] * long - side / 2, at[1] * long - side * 0.55, side, side, 0, 0, FACE_SIZE, FACE_SIZE);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Analyses a picture that is not in the library. */
export function analyzeBitmap(bitmap: ImageBitmap, tell: (progress: number) => void): Promise<Analysis> {
  const job = queue.then(() => analyzePhoto(bitmap, tell));
  queue = job.catch(() => {});
  return job;
}

export const openBitmap = async (file: File, max: number) =>
  isRaw(file) ? toBitmap(await decodeRaw(file, max)) : scaledBitmap(file, max);

export function forget(id: string) {
  previews.delete(id);
  analyses.delete(id);
}

// ---------------------------------------------------------------- import

export async function importFiles(files: Iterable<File>) {
  const failed: string[] = [];
  const list = [...files];
  const { set } = useStore.getState();
  for (const [i, file] of list.entries()) {
    set({ busy: list.length > 1 ? `Đang mở ảnh ${i + 1}/${list.length}` : 'Đang mở ảnh' });
    try {
      const { image, width, height } = await readImage(file);
      const thumb = await thumbUrl(image, image.width, image.height);
      image.close();
      const photo: Photo = {
        id: crypto.randomUUID(),
        name: file.name,
        file,
        width,
        height,
        thumb,
        edit: DEFAULT_EDIT,
        past: [],
        future: [],
      };
      useStore.getState().addPhotos([photo]);
    } catch (e) {
      console.error(file.name, e);
      failed.push(file.name);
    }
  }
  set({ busy: null });
  if (failed.length) {
    set({
      notice:
        !crossOriginIsolated && failed.some((name) => isRaw({ name }))
          ? 'Trang này chưa bật chế độ cách ly nên không mở được RAW. Xem mục "Đưa lên hosting" trong README.'
          : `Không đọc được ${failed.join(', ')}. Hỗ trợ JPG, PNG, WebP, AVIF và RAW của các hãng máy ảnh; chưa hỗ trợ HEIC.`,
    });
  }
}

/** A picture good enough for the thumbnail, plus the size of the full photo. */
async function readImage(file: File) {
  if (isRaw(file)) return readRawInfo(file);
  const image = await createImageBitmap(file);
  return { image, width: image.width, height: image.height };
}

async function thumbUrl(source: CanvasImageSource, w: number, h: number): Promise<string> {
  const k = Math.min(1, THUMB_SIZE / Math.max(w, h));
  return URL.createObjectURL(await toBlob(drawTo(source, w * k, h * k), 'image/webp', 0.8));
}

function drawTo(source: CanvasImageSource, w: number, h: number, fill?: string) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d')!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Không mã hóa được ảnh.'))),
      type,
      quality,
    ),
  );

/** Call right after rendering, while the canvas still holds its pixels. */
export async function updateThumb(id: string, canvas: HTMLCanvasElement) {
  const thumb = await thumbUrl(canvas, canvas.width, canvas.height);
  useStore.getState().setThumb(id, thumb);
}

// ---------------------------------------------------------------- backgrounds and auto tone

export async function addBackgroundImage(file: File): Promise<string> {
  const id = crypto.randomUUID();
  backgrounds.set(id, await scaledBitmap(file, 4096));
  return id;
}
/** The picture chosen as the new sky; it is kept with the background pictures. */
export const getSkyImage = (edit: Edit) =>
  (edit.sky?.kind === 'image' && edit.sky.imageId && backgrounds.get(edit.sky.imageId)) || null;
export const getBackground = (edit: Edit) =>
  (edit.bg.mode === 'image' && edit.bg.imageId && backgrounds.get(edit.bg.imageId)) || null;

export async function autoToneFor(photo: Photo) {
  const { bitmap } = await getPreview(photo);
  const canvas = drawTo(bitmap, 256, (256 * bitmap.height) / bitmap.width);
  return autoTone(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data);
}

// ---------------------------------------------------------------- colour cloning

const LOOK_SIZE = 256;
const pixels = (bitmap: ImageBitmap) => {
  const k = LOOK_SIZE / Math.max(bitmap.width, bitmap.height);
  const canvas = drawTo(bitmap, bitmap.width * k, bitmap.height * k);
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
};

/** Works out how to give `photo` the colours of the reference picture in `file`. */
export async function cloneLook(photo: Photo, file: File): Promise<Look> {
  let reference: ImageBitmap;
  if (isRaw(file)) reference = await toBitmap(await decodeRaw(file, LOOK_SIZE * 2));
  else reference = await scaledBitmap(file, LOOK_SIZE * 2);
  const ref = pixels(reference);
  reference.close();
  const own = pixels((await getPreview(photo)).bitmap);
  return {
    name: file.name,
    ...matchColors(colorStats(own.data), colorStats(ref.data)),
    swatches: measure({ data: new Uint8Array(ref.data.buffer), w: ref.width, h: ref.height }).colors.map((c) => c.hex),
  };
}

// ---------------------------------------------------------------- healing brush

/** Plans a brush stroke: picks the skin each part is covered with. Units of the long side. */
export async function planHeal(photo: Photo, path: Point[], r: number): Promise<Heal | null> {
  const { bitmap } = await getPreview(photo);
  const long = Math.max(bitmap.width, bitmap.height);
  // Search in a small copy where the brush is about ten pixels wide: fast, and free of noise.
  const k = Math.min(1, 10 / (r * long));
  const reach = r * long * 7;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const centres = strokeDabs(path, r);
  const dabs: Heal['dabs'] = [];
  for (const [x, y] of centres) {
    const left = Math.max(0, x * long - reach);
    const top = Math.max(0, y * long - reach);
    const w = Math.min(bitmap.width, x * long + reach) - left;
    const h = Math.min(bitmap.height, y * long + reach) - top;
    if (w <= 0 || h <= 0) continue;
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, left, top, w, h, 0, 0, canvas.width, canvas.height);
    const local = ([px, py]: Point): Point => [(px * long - left) * k, (py * long - top) * k];
    // Going over a spot again means the last result was not good: try other skin.
    const rejected = photo.edit.heals.flatMap((old) =>
      old.dabs
        .filter((d) => Math.hypot(d.x - x, d.y - y) < Math.max(r, old.r))
        .map((d): Point => [d.sx, d.sy]),
    );
    const source = findHealSource(
      ctx.getImageData(0, 0, canvas.width, canvas.height),
      ...local([x, y]),
      r * long * k,
      [...centres, ...rejected].map(local),
    );
    if (source) dabs.push({ x, y, sx: (source[0] / k + left) / long, sy: (source[1] / k + top) / long });
  }
  return dabs.length ? { r, dabs } : null;
}

// ---------------------------------------------------------------- off-screen rendering

let worker: Renderer | null = null;
let workerQueue: Promise<unknown> = Promise.resolve();

/** One shared off-screen renderer; jobs run one after another. */
function offscreen<T>(job: (r: Renderer) => Promise<T>): Promise<T> {
  const run = workerQueue.then(async () => {
    worker ??= new Renderer(document.createElement('canvas'));
    try {
      return await job(worker);
    } catch (e) {
      worker.destroy(); // a lost context cannot be reused
      worker = null;
      throw e;
    } finally {
      worker?.release();
    }
  });
  workerQueue = run.catch(() => {});
  return run;
}

async function renderPhoto(r: Renderer, photo: Photo, source: ImageBitmap | DeepImage) {
  r.setSource(source);
  if (needsAnalysis(photo.edit)) r.setAnalysis(await getAnalysis(photo));
  r.setBackground(getBackground(photo.edit));
  r.setSkyImage(getSkyImage(photo.edit));
  r.render(photo.edit);
}

export const renderCutout = (bitmap: ImageBitmap, analysis: Analysis, edit: Edit) =>
  offscreen(async (r) => {
    r.setSource(bitmap);
    r.setAnalysis(analysis);
    r.setBackground(null);
    r.setSkyImage(null);
    r.render(edit);
    return createImageBitmap(r.canvas as HTMLCanvasElement);
  });

export async function refreshThumbs(ids: string[]) {
  for (const id of ids) {
    const photo = useStore.getState().photos.find((p) => p.id === id);
    if (!photo) continue;
    await offscreen(async (r) => {
      const bitmap = await getSmallPreview(photo, THUMB_SIZE * 2);
      await renderPhoto(r, photo, bitmap);
      bitmap.close();
      await updateThumb(id, r.canvas as HTMLCanvasElement);
    }).catch(console.error);
  }
}

// ---------------------------------------------------------------- export

export interface ExportOptions {
  format: 'jpeg' | 'png' | 'webp';
  quality: number;
  /** Longest side in pixels; 0 keeps the original size. */
  maxSize: number;
  suffix: string;
}

export function exportPhoto(photo: Photo, options: ExportOptions): Promise<Blob> {
  return offscreen(async (r) => {
    const source = isRaw(photo.file)
      ? await decodeRaw(photo.file, r.maxSize)
      : await scaledBitmap(photo.file, r.maxSize);
    await renderPhoto(r, photo, source);
    if ('close' in source) source.close();
    const { width, height } = r.canvas;
    const k = options.maxSize ? Math.min(1, options.maxSize / Math.max(width, height)) : 1;
    const flat = drawTo(
      r.canvas as HTMLCanvasElement,
      width * k,
      height * k,
      options.format === 'jpeg' ? '#fff' : undefined,
    );
    return toBlob(flat, `image/${options.format}`, options.quality / 100);
  });
}

/** True inside the Android app, where there is no downloads bar: photos go to the gallery. */
export const isNative = Capacitor.isNativePlatform();
const ALBUM = 'Pictures/KVPhoto';

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Saves into the phone's Pictures folder, or the app's own cache if that is refused. */
async function saveNative(blob: Blob, name: string): Promise<string> {
  const data = await toBase64(blob);
  try {
    const file = await Filesystem.writeFile({
      path: `${ALBUM}/${name}`,
      data,
      directory: Directory.ExternalStorage,
      recursive: true,
    });
    return file.uri;
  } catch (e) {
    console.warn(e);
    return (await Filesystem.writeFile({ path: name, data, directory: Directory.Cache })).uri;
  }
}

/** Notes an exported photo in the history, with a small picture of it. */
async function logExport(blob: Blob, name: string, uri: string | null) {
  try {
    const image = await createImageBitmap(blob);
    const k = 200 / Math.max(image.width, image.height);
    const thumb = await toBlob(drawTo(image, image.width * k, image.height * k), 'image/webp', 0.8);
    await addExport({ name, bytes: blob.size, width: image.width, height: image.height, thumb, uri });
    image.close();
  } catch (e) {
    console.warn(e); // the photo itself was exported; only its history entry is missing
  }
}

/** Opens the phone's share sheet for files saved earlier. */
export const shareFiles = (files: string[]) =>
  Share.share({ files, dialogTitle: 'Gửi ảnh tới' }).catch(() => {}); // closing the sheet is not a failure

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Saves finished files: to the gallery and on to other apps on a phone, else as downloads. */
export async function saveBlobs(items: { name: string; blob: Blob }[], zipName: string) {
  const files: string[] = [];
  for (const { name, blob } of items) {
    const uri = isNative ? await saveNative(blob, name) : null;
    if (uri) files.push(uri);
    await logExport(blob, name, uri);
  }
  if (isNative) return shareFiles(files);
  if (items.length === 1) return download(items[0].blob, items[0].name);
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const { name, blob } of items) entries[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  download(new Blob([zipSync(entries) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), zipName);
}

/** Exports one photo as a file, several as a ZIP. Returns the names that failed. */
export async function exportPhotos(
  photos: Photo[],
  options: ExportOptions,
  onProgress: (done: number) => void,
  signal: AbortSignal,
): Promise<string[]> {
  const failed: string[] = [];
  const used = new Set<string>();
  const extension = options.format === 'jpeg' ? 'jpg' : options.format;
  const parts: Blob[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
  });
  let saved = 0;
  const files: string[] = [];

  for (const [i, photo] of photos.entries()) {
    if (signal.aborted) return failed;
    try {
      const blob = await exportPhoto(photo, options);
      if (signal.aborted) return failed;
      const base = photo.name.replace(/\.[^.]+$/, '') + options.suffix;
      let name = `${base}.${extension}`;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n}).${extension}`;
      used.add(name.toLowerCase());
      if (isNative) {
        files.push(await saveNative(blob, name));
      } else if (photos.length === 1) {
        download(blob, name);
      } else {
        const entry = new ZipPassThrough(name);
        zip.add(entry);
        entry.push(new Uint8Array(await blob.arrayBuffer()), true);
      }
      await logExport(blob, name, isNative ? files[files.length - 1] : null);
      saved++;
    } catch (e) {
      console.error(photo.name, e);
      failed.push(photo.name);
    }
    onProgress(i + 1);
  }
  if (files.length) {
    // Straight on to wherever the photos are going: CapCut, Facebook, Zalo…
    await shareFiles(files);
  } else if (photos.length > 1 && saved) {
    zip.end();
    download(new Blob(parts, { type: 'application/zip' }), `KVPhoto-${saved}-anh.zip`);
  }
  return failed;
}
