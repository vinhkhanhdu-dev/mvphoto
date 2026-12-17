// Talking to the camera: opening it, what it can do, and taking the picture.

export type Facing = 'user' | 'environment';

/** Longest side of a picture. Phones offer 50 MP and more, which the page has no memory for. */
const MAX_SIDE = 4096;
const TAKE_TIMEOUT = 5000;

export const openCamera = async (which: { facing: Facing; deviceId?: string }): Promise<MediaStream> => {
  // Browsers leave this out altogether on pages not served over https.
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'SecurityError');
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...(which.deviceId ? { deviceId: { exact: which.deviceId } } : { facingMode: { ideal: which.facing } }),
      width: { ideal: 1920 },
      height: { ideal: 1440 },
    },
  });
};

export const stopCamera = (stream: MediaStream | null) => stream?.getTracks().forEach((t) => t.stop());

export const listCameras = async () =>
  (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');

// The light is not in TypeScript's own description of a track.
export const hasTorch = (track: MediaStreamTrack) =>
  !!(track.getCapabilities?.() as { torch?: boolean } | undefined)?.torch;
export const setTorch = (track: MediaStreamTrack, on: boolean) =>
  track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });

export function cameraProblem(error: unknown, native: boolean): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
      return native
        ? 'EditPhoto chưa được phép dùng camera. Vào Cài đặt > Ứng dụng > EditPhoto > Quyền để bật, rồi thử lại.'
        : 'Trình duyệt đang chặn camera. Bấm biểu tượng bên trái thanh địa chỉ để cho phép, rồi thử lại.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Không tìm thấy camera trên máy này.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Camera đang được ứng dụng khác dùng. Đóng ứng dụng đó rồi thử lại.';
    case 'SecurityError':
      return 'Camera chỉ dùng được khi trang mở qua https.';
    default:
      return 'Không mở được camera.';
  }
}

/** A still at the sensor's own resolution, where the device gives one that matches the preview. */
async function takeStill(track: MediaStreamTrack, video: HTMLVideoElement): Promise<ImageBitmap | null> {
  if (!('ImageCapture' in window)) return null;
  let timer = 0;
  try {
    const capture = new ImageCapture(track);
    const { imageWidth: w, imageHeight: h } = await capture.getPhotoCapabilities();
    const k = w?.max && h?.max ? MAX_SIDE / Math.max(w.max, h.max) : 1;
    const settings = k < 1 ? { imageWidth: Math.round(w!.max! * k), imageHeight: Math.round(h!.max! * k) } : undefined;
    const blob = await Promise.race([
      capture.takePhoto(settings),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('takePhoto timed out')), TAKE_TIMEOUT);
      }),
    ]);
    const still = await createImageBitmap(blob);
    const sameWay = still.width > still.height === video.videoWidth > video.videoHeight;
    if (sameWay && still.width * still.height > video.videoWidth * video.videoHeight) return still;
    still.close();
  } catch (e) {
    console.warn(e); // the preview's own frame will do
  } finally {
    clearTimeout(timer);
  }
  return null;
}

/** Takes the picture as it was framed: same crop as the preview, and mirrored if that was. */
export async function takePicture(video: HTMLVideoElement, track: MediaStreamTrack, mirrored: boolean): Promise<File> {
  const still = await takeStill(track, video);
  const width = still?.width ?? video.videoWidth;
  const height = still?.height ?? video.videoHeight;
  if (!width || !height) throw new Error('The camera gave no picture.');
  // The sensor is often taller or wider than the video made from its middle.
  const aspect = video.videoWidth / video.videoHeight;
  const w = Math.min(width, height * aspect);
  const h = Math.min(height, width / aspect);
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  if (mirrored) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(still ?? video, (width - w) / 2, (height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
  still?.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  if (!blob) throw new Error('The picture could not be encoded.');
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return new File([blob], `Chup_${day}_${time}.jpg`, { type: 'image/jpeg' });
}
