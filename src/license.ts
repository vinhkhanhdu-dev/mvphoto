// Activation codes: who may use the app, on which device, until when. No imports, so that
// scripts/license.mjs can use this file as it is to make the codes.
//
// A code is "KVP1." and then, in base64url, the licence and an ECDSA P-256 signature of it:
//   version (1 byte) · device (10) · last day (2, 0: no end) · day made (2) · name length (1) · name
// Days are counted from 1 January 2024, UTC.

export const DEVICE_BYTES = 10;
const PREFIX = 'KVP1.';
const VERSION = 1;
const EPOCH = Date.UTC(2024, 0, 1);
const DAY = 86_400_000;
const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' } as const;
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export const dayOf = (ms: number) => Math.floor((ms - EPOCH) / DAY);
export const dateOfDay = (day: number) => new Date(EPOCH + day * DAY);

// Crockford's base32: no I, L, O or U, so a machine code read out loud is hard to get wrong.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function toBase32(bytes: Uint8Array): string {
  let [out, bits, value] = ['', 0, 0];
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const out: number[] = [];
  let [bits, value] = [0, 0];
  for (const c of clean) {
    const v = B32.indexOf(c);
    if (v < 0) return null;
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** A device's identity as people see and send it: XXXX-XXXX-XXXX-XXXX. */
export const machineCode = (device: Uint8Array) => toBase32(device).match(/.{1,4}/g)!.join('-');

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromBase64Url(text: string): Uint8Array | null {
  try {
    const plain = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(plain, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export interface License {
  device: Uint8Array;
  /** The last day it may be used on, or null for no end. */
  lastDay: number | null;
  madeDay: number;
  name: string;
}

function pack(l: License): Uint8Array {
  const name = new TextEncoder().encode(l.name.trim()).slice(0, 60);
  const out = new Uint8Array(1 + DEVICE_BYTES + 5 + name.length);
  const view = new DataView(out.buffer);
  out[0] = VERSION;
  out.set(l.device.slice(0, DEVICE_BYTES), 1);
  view.setUint16(1 + DEVICE_BYTES, l.lastDay ?? 0);
  view.setUint16(3 + DEVICE_BYTES, l.madeDay);
  out[5 + DEVICE_BYTES] = name.length;
  out.set(name, 6 + DEVICE_BYTES);
  return out;
}

function unpack(bytes: Uint8Array): License | null {
  if (bytes.length < 6 + DEVICE_BYTES || bytes[0] !== VERSION) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes[5 + DEVICE_BYTES];
  if (bytes.length !== 6 + DEVICE_BYTES + length) return null;
  const last = view.getUint16(1 + DEVICE_BYTES);
  return {
    device: bytes.slice(1, 1 + DEVICE_BYTES),
    lastDay: last || null,
    madeDay: view.getUint16(3 + DEVICE_BYTES),
    name: new TextDecoder().decode(bytes.slice(6 + DEVICE_BYTES)),
  };
}

/** Makes a code. Only the person holding the private key can. */
export async function signLicense(l: License, privateKey: CryptoKey): Promise<string> {
  const body = pack(l);
  const signature = new Uint8Array(await crypto.subtle.sign(SIGNATURE, privateKey, body as BufferSource));
  const all = new Uint8Array(body.length + signature.length);
  all.set(body);
  all.set(signature, body.length);
  return PREFIX + toBase64Url(all);
}

export const importPublicKey = (jwk: JsonWebKey) => crypto.subtle.importKey('jwk', jwk, CURVE, false, ['verify']);

export type Check =
  | { ok: true; license: License }
  | { ok: false; reason: 'format' | 'signature' | 'device' | 'expired'; license?: License };

/** Whether a code is genuine, for this device, and still in date on `today`. */
export async function checkLicense(code: string, device: Uint8Array, today: number, key: CryptoKey): Promise<Check> {
  const text = code.replace(/\s/g, '');
  if (!text.startsWith(PREFIX)) return { ok: false, reason: 'format' };
  const all = fromBase64Url(text.slice(PREFIX.length));
  if (!all || all.length < 64 + 6 + DEVICE_BYTES) return { ok: false, reason: 'format' };
  const [body, signature] = [all.slice(0, -64), all.slice(-64)];
  const license = unpack(body);
  if (!license) return { ok: false, reason: 'format' };
  if (!(await crypto.subtle.verify(SIGNATURE, key, signature as BufferSource, body as BufferSource))) return { ok: false, reason: 'signature' };
  if (license.device.some((b, i) => b !== device[i])) return { ok: false, reason: 'device', license };
  if (license.lastDay !== null && today > license.lastDay) return { ok: false, reason: 'expired', license };
  return { ok: true, license };
}
