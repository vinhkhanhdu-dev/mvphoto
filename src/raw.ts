// Camera RAW decoding with LibRaw, in a worker.
import LibRaw, { type LibRawSettings } from 'libraw-wasm';
import type { DeepImage } from './engine/renderer';

const EXTENSIONS =
  '3fr arw cr2 cr3 crw dcr dng erf fff iiq kdc mef mos mrw nef nrw orf pef raf raw rw2 rwl sr2 srf srw x3f'.split(' ');

export const RAW_ACCEPT = EXTENSIONS.map((e) => `.${e}`).join();
export const isRaw = ({ name }: { name: string }) =>
  EXTENSIONS.includes(name.split('.').pop()!.toLowerCase());

// Each decode needs several hundred MB, so they run one after another.
let queue: Promise<unknown> = Promise.resolve();

function withDecoder<T>(
  file: File,
  settings: LibRawSettings,
  job: (raw: LibRaw) => Promise<T>,
): Promise<T> {
  const run = queue.then(async () => {
    if (!crossOriginIsolated) throw new Error('RAW cần trang được cách ly (COOP/COEP).');
    const raw = new LibRaw();
    try {
      await raw.open(new Uint8Array(await file.arrayBuffer()), settings);
      return await job(raw);
    } finally {
      raw.dispose(); // also returns the decoder's memory
    }
  });
  queue = run.catch(() => {});
  return run;
}

async function readMetadata(raw: LibRaw) {
  const meta = await raw.metadata();
  if (!meta?.width) throw new Error('Không đọc được thông tin file RAW.');
  return meta;
}

/** Maps 16-bit integers to the bit patterns of half floats in 0..1. */
let halfTable: Uint16Array | null = null;
function getHalfTable() {
  if (halfTable) return halfTable;
  halfTable = new Uint16Array(65536);
  for (let i = 1; i < 65536; i++) {
    const v = i / 65535;
    const exponent = Math.max(-14, Math.floor(Math.log2(v)));
    const mantissa = Math.round((v / 2 ** exponent) * 1024);
    // Adding (not or-ing) lets a mantissa that rounds up carry into the exponent.
    halfTable[i] = ((exponent + 14) << 10) + mantissa;
  }
  return halfTable;
}

/** Bilinear reduction; only used for factors below two, where it does not alias. */
function shrink(data: Uint16Array, w: number, h: number, max: number) {
  const k = max / Math.max(w, h);
  if (k >= 1) return { data, width: w, height: h };
  const width = Math.round(w * k);
  const height = Math.round(h * k);
  const out = new Uint16Array(width * height * 3);
  for (let y = 0, o = 0; y < height; y++) {
    const fy = ((y + 0.5) * h) / height - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const top = y0 * w * 3;
    const bottom = Math.min(h - 1, y0 + 1) * w * 3;
    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) * w) / width - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const a = x0 * 3;
      const b = Math.min(w - 1, x0 + 1) * 3;
      for (let c = 0; c < 3; c++) {
        const t = data[top + a + c] * (1 - tx) + data[top + b + c] * tx;
        const u = data[bottom + a + c] * (1 - tx) + data[bottom + b + c] * tx;
        out[o++] = t * (1 - ty) + u * ty + 0.5;
      }
    }
  }
  return { data: out, width, height };
}

/** Develops the RAW file at up to `max` pixels on the long side. */
export async function decodeRaw(file: File, max: number): Promise<DeepImage> {
  const probe = await withDecoder(file, {}, readMetadata);
  // Half size skips demosaicing, which makes previews several times faster.
  const halfSize = Math.max(probe.width, probe.height) / 2 >= max;
  return withDecoder(file, { useCameraWb: true, outputBps: 16, halfSize }, async (raw) => {
    const image = await raw.imageData();
    if (!image || image.colors !== 3 || !(image.data instanceof Uint16Array)) {
      throw new Error('Máy ảnh hoặc kiểu nén RAW này chưa được hỗ trợ.');
    }
    const { data, width, height } = shrink(image.data, image.width, image.height, max);
    const table = getHalfTable();
    for (let i = 0; i < data.length; i++) data[i] = table[data[i]];
    return { width, height, half: data };
  });
}

/** An 8-bit copy, for face detection and thumbnails. */
export function toBitmap({ width, height, half }: DeepImage): Promise<ImageBitmap> {
  const bytes = new Uint8Array(0x3c01); // half float bit patterns from 0 to 1.0
  for (let i = 0; i < bytes.length; i++) {
    const e = i >> 10;
    const m = i & 1023;
    bytes[i] = Math.round(255 * (e ? 2 ** (e - 15) * (1 + m / 1024) : (2 ** -14 * m) / 1024));
  }
  const image = new ImageData(width, height);
  for (let i = 0, o = 0; i < half.length; o++) {
    image.data[o++] = bytes[half[i++]];
    image.data[o++] = bytes[half[i++]];
    image.data[o++] = bytes[half[i++]];
    image.data[o] = 255;
  }
  return createImageBitmap(image);
}

/** Size and a small picture, from the JPEG the camera embedded when there is one. */
export async function readRawInfo(file: File) {
  const { meta, thumb } = await withDecoder(file, {}, async (raw) => ({
    meta: await readMetadata(raw),
    thumb: await raw.thumbnailData().catch(() => undefined),
  }));
  const { width, height, flip } = meta; // already turned the right way up
  const embedded =
    thumb?.format === 'jpeg'
      ? await createImageBitmap(new Blob([thumb.data as Uint8Array<ArrayBuffer>])).catch(() => null)
      : null;
  if (!embedded) return { image: await toBitmap(await decodeRaw(file, 1024)), width, height };

  // The browser follows the JPEG's own orientation tag; some cameras leave it out.
  if (embedded.width > embedded.height === width > height) return { image: embedded, width, height };
  const canvas = new OffscreenCanvas(embedded.height, embedded.width);
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(flip === 5 ? -Math.PI / 2 : Math.PI / 2);
  ctx.drawImage(embedded, -embedded.width / 2, -embedded.height / 2);
  embedded.close();
  return { image: canvas.transferToImageBitmap(), width, height };
}
