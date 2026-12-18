// This device's identity and activation code, kept in localStorage, and whether the app may be used.
import { DEVICE_BYTES, checkLicense, dayOf, fromBase32, importPublicKey, toBase32, type Check } from './license';
import { LICENSE_KEY } from './licenseKey';

const DEVICE_KEY = 'kvp.device';
const CODE_KEY = 'kvp.license';
/** The latest day the app has seen: turning the clock back does not make a code young again. */
const SEEN_KEY = 'kvp.seen';

/** Made once per device (per browser on a computer) and kept; clearing the app's data makes a new one. */
export function deviceId(): Uint8Array {
  const kept = fromBase32(localStorage.getItem(DEVICE_KEY) ?? '');
  if (kept?.length === DEVICE_BYTES) return kept;
  const made = crypto.getRandomValues(new Uint8Array(DEVICE_BYTES));
  localStorage.setItem(DEVICE_KEY, toBase32(made));
  return made;
}

function today(): number {
  const day = Math.max(dayOf(Date.now()), Number(localStorage.getItem(SEEN_KEY)) || 0);
  localStorage.setItem(SEEN_KEY, String(day));
  return day;
}

let key: Promise<CryptoKey> | null = null;

/** Checks a code; with `keep`, a good one replaces the one kept. */
export async function check(code: string, keep = false): Promise<Check> {
  key ??= importPublicKey(LICENSE_KEY);
  const result = await checkLicense(code, deviceId(), today(), await key);
  if (keep && result.ok) localStorage.setItem(CODE_KEY, code.replace(/\s/g, ''));
  return result;
}

/** The kept code's state, or null when none was ever entered. */
export async function current(): Promise<Check | null> {
  const code = localStorage.getItem(CODE_KEY);
  return code ? check(code) : null;
}
