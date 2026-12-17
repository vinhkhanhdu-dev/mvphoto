// Taking pictures with something other than this device's own camera. The Android app reaches a
// camera on a USB cable or the Wi-Fi and another phone with the app (android/…/tether); a page in
// a browser reaches only such a phone.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isNative } from './media';
import { webRemote } from './webRemote';

export interface Device {
  kind: 'usb' | 'wifi' | 'phone';
  address: string;
  name: string;
}

interface Look {
  /** A JPEG in base64, if there was a new picture of what the camera sees. */
  frame?: string;
  photos: { path: string; name: string }[];
  /** Why a photo asked for earlier did not come about. */
  problem?: string;
  view: boolean;
}

export interface Wishes {
  /** The phone in control, while there is one. */
  guest?: string;
  frame: boolean;
  shoot: boolean;
  flip: boolean;
  /** Too many wrong codes were tried. */
  locked: boolean;
}

interface TetherPlugin {
  prepare(): Promise<{ network: boolean }>;
  find(options: { known?: string[]; address?: string }): Promise<{ devices: Device[] }>;
  open(options: { kind: string; address: string; code?: string }): Promise<{ name: string; view: boolean }>;
  next(): Promise<Look>;
  shoot(): Promise<void>;
  flip(): Promise<void>;
  forget(options: { path: string }): Promise<void>;
  close(): Promise<void>;
  startHost(options: { code: string }): Promise<{ name: string; addresses: string[] }>;
  hostNext(): Promise<Wishes>;
  hostSend(options: { data?: string; name?: string; problem?: string }): Promise<void>;
  stopHost(): Promise<void>;
}

export const Tether = registerPlugin<TetherPlugin>('Tether');

export const deviceName = (d: Device) => d.name || (d.kind === 'usb' ? 'Máy ảnh qua cáp USB' : d.kind === 'wifi' ? 'Máy ảnh qua Wi-Fi' : 'Điện thoại khác');

/** Takes over a photo the Android side has put aside. */
async function takeOver(photo: { path: string; name: string }): Promise<File> {
  const response = await fetch(Capacitor.convertFileSrc(photo.path));
  if (!response.ok) throw new Error(`Photo not readable: ${response.status}`);
  const blob = await response.blob();
  void Tether.forget({ path: photo.path });
  const type = /\.jpe?g$/i.test(photo.name) ? 'image/jpeg' : '';
  return new File([blob], photo.name, { type });
}

/** What has come in since the last look. */
export interface View {
  /** Address of a new picture of what the camera sees; a blob: one is the caller's to let go of. */
  frame?: string;
  files: File[];
  problem?: string;
  view: boolean;
}

/** The far camera, the same from the app and from a browser. */
export interface Remote {
  open(which: { kind: string; address: string; code?: string }): Promise<{ name: string }>;
  next(): Promise<View>;
  shoot(): Promise<void>;
  flip(): Promise<void>;
  close(): Promise<void>;
}

const appRemote: Remote = {
  open: (which) => Tether.open(which),
  async next() {
    const { frame, photos, problem, view } = await Tether.next();
    const files: File[] = [];
    for (const photo of photos) files.push(await takeOver(photo));
    return { frame: frame && `data:image/jpeg;base64,${frame}`, files, problem, view };
  },
  shoot: () => Tether.shoot(),
  flip: () => Tether.flip(),
  close: () => Tether.close(),
};

export const remote = isNative ? appRemote : webRemote;

export const message = (e: unknown) => (e instanceof Error && e.message) || 'Có lỗi xảy ra.';
export const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

export const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Four digits for the other phone to enter, different every time. */
export const newCode = () => String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
