// Making activation codes in the admin app (KVPhoto Admin, a build of its own: npm run apk:admin),
// for whoever holds the private key (license/private.jwk on the computer that made it). The key is
// kept in IndexedDB as a key that cannot be read back out, not even by this app; the codes made
// here are listed next to it.
import { DEVICE_BYTES, dateOfDay, dayOf, fromBase32, machineCode, signLicense } from './license';
import { LICENSE_KEY } from './licenseKey';

export interface Issued {
  /** When it was made, ISO time. */
  at: string;
  machine: string;
  name: string;
  /** YYYY-MM-DD, or null for no end. */
  lastDay: string | null;
  code: string;
}

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' } as const;

let opening: Promise<IDBDatabase> | null = null;
const database = () =>
  (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('kvp-admin', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));

async function kv<T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const request = job(db.transaction('kv', mode).objectStore('kv'));
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

export const isoDay = (day: number) => dateOfDay(day).toISOString().slice(0, 10);
export const today = () => isoDay(dayOf(Date.now()));

/** The private key, if this device holds one. */
export const adminKey = () => kv<CryptoKey | undefined>('readonly', (s) => s.get('key')).catch(() => undefined);

/** Takes the private key from the text of license/private.jwk: the key the app checks codes with. */
export async function keepAdminKey(text: string): Promise<void> {
  let jwk: JsonWebKey;
  try {
    jwk = JSON.parse(text);
  } catch {
    throw new Error('Đây không phải file khóa (license/private.jwk).');
  }
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d) throw new Error('File này không chứa khóa bí mật.');
  if (jwk.x !== LICENSE_KEY.x || jwk.y !== LICENSE_KEY.y) throw new Error('Khóa này không phải khóa của bản app này, mã tạo ra sẽ bị từ chối.');
  const { kty, crv, x, y, d } = jwk;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, CURVE, false, ['sign']);
  // Signing once makes sure the key works before it is kept.
  await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array(1));
  await kv('readwrite', (s) => s.put(key, 'key'));
}

/** Forgets the key and the list of codes made here. */
export async function dropAdminKey(): Promise<void> {
  await kv('readwrite', (s) => s.clear());
}

export const issuedList = () => kv<Issued[] | undefined>('readonly', (s) => s.get('issued')).then((l) => l ?? [], () => []);

/** The last day from a number of days (counting today) or a date; null for no end. */
export function lastDayOf(term: { days?: number; until?: string }): number | null {
  const now = dayOf(Date.now());
  if (term.days !== undefined) {
    if (!(term.days >= 1 && term.days <= 36500)) throw new Error('Số ngày phải từ 1 trở lên.');
    return now + Math.round(term.days) - 1;
  }
  if (term.until) {
    const at = Date.parse(`${term.until}T00:00:00Z`);
    if (Number.isNaN(at)) throw new Error('Ngày hết hạn không hợp lệ.');
    if (dayOf(at) < now) throw new Error('Ngày hết hạn đã qua.');
    return dayOf(at);
  }
  return null;
}

/** Makes a code for a machine with the key kept here, and adds it to the codes made. */
export async function issue({ machine, name, lastDay }: { machine: string; name: string; lastDay: number | null }): Promise<Issued> {
  const device = fromBase32(machine);
  if (!device || device.length !== DEVICE_BYTES) throw new Error('Mã máy không đúng dạng XXXX-XXXX-XXXX-XXXX.');
  const key = await adminKey();
  if (!key) throw new Error('Máy này chưa có khóa quản trị.');
  const clean = name.trim().slice(0, 60);
  const code = await signLicense({ device, lastDay, madeDay: dayOf(Date.now()), name: clean }, key);
  const entry: Issued = { at: new Date().toISOString(), machine: machineCode(device), name: clean, lastDay: lastDay === null ? null : isoDay(lastDay), code };
  const before = await issuedList();
  await kv('readwrite', (s) => s.put([entry, ...before], 'issued'));
  return entry;
}

/** The message to send the customer with a code. */
export const messageOf = (e: Issued, vn: (iso: string) => string) =>
  `Mã kích hoạt KVPhoto${e.name ? ` cho ${e.name}` : ''}\nMáy: ${e.machine}\nHạn dùng: ${e.lastDay ? `đến hết ${vn(e.lastDay)}` : 'không giới hạn'}\n\n${e.code}\n\nMở app, dán mã vào ô "Dán mã kích hoạt" rồi bấm Kích hoạt.`;
