// Making activation codes, shared by `npm run license` and `npm run admin`. Reads the private key
// in license/ and keeps a list of the codes made in license/issued.json, next to it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DEVICE_BYTES, dateOfDay, dayOf, fromBase32, machineCode, signLicense } from '../src/license.ts';

export const PRIVATE = 'license/private.jwk';
export const PUBLIC = 'src/licenseKey.ts';
// Elsewhere only for trying things out, so that tests do not fill the real list.
const ISSUED = process.env.LICENSE_ISSUED || 'license/issued.json';
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };

export const isoDay = (day) => dateOfDay(day).toISOString().slice(0, 10);

/** Whether there is a private key, and whether it belongs to the public key the app checks with. */
export function keyState() {
  if (!existsSync(PRIVATE)) return { ready: false, matches: false };
  const { x, y } = JSON.parse(readFileSync(PRIVATE, 'utf8'));
  const app = existsSync(PUBLIC) ? readFileSync(PUBLIC, 'utf8') : '';
  return { ready: true, matches: app.includes(`"x":"${x}"`) && app.includes(`"y":"${y}"`) };
}

/**
 * The last day a code is good for, from `days` (counting today) or `until` (YYYY-MM-DD);
 * null for no end. Throws with a message for people when the input makes no sense.
 */
export function lastDayOf({ days, until } = {}) {
  const today = dayOf(Date.now());
  if (days !== undefined && days !== null && days !== '') {
    const n = Number(days);
    if (!(n >= 1 && n <= 36500)) throw new Error('Số ngày phải từ 1 trở lên.');
    return today + Math.round(n) - 1;
  }
  if (until) {
    const at = Date.parse(`${until}T00:00:00Z`);
    if (Number.isNaN(at)) throw new Error('Ngày hết hạn cần dạng YYYY-MM-DD.');
    if (dayOf(at) < today) throw new Error('Ngày hết hạn đã qua.');
    return dayOf(at);
  }
  return null;
}

export function readIssued() {
  try {
    return JSON.parse(readFileSync(ISSUED, 'utf8'));
  } catch {
    return [];
  }
}

/** Makes a code for a machine and adds it to the list. Throws with a message for people. */
export async function issue({ machine, name = '', lastDay = null }) {
  const device = fromBase32(String(machine ?? ''));
  if (!device || device.length !== DEVICE_BYTES) throw new Error('Mã máy không đúng dạng XXXX-XXXX-XXXX-XXXX.');
  if (!existsSync(PRIVATE)) throw new Error(`Chưa có khóa bí mật ở ${PRIVATE}. Chạy "npm run license -- init", hoặc chép khóa đã sao lưu vào đó.`);
  const key = await crypto.subtle.importKey('jwk', JSON.parse(readFileSync(PRIVATE, 'utf8')), CURVE, false, ['sign']);
  const clean = String(name).trim().slice(0, 60);
  const code = await signLicense({ device, lastDay, madeDay: dayOf(Date.now()), name: clean }, key);
  const entry = { at: new Date().toISOString(), machine: machineCode(device), name: clean, lastDay: lastDay === null ? null : isoDay(lastDay), code };
  writeFileSync(ISSUED, JSON.stringify([entry, ...readIssued()], null, 2));
  return entry;
}
