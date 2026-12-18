// The app on a phone draws a season with the AI of a computer on the same Wi-Fi that has KVPhoto
// open and lets it (see "phones on the Wi-Fi" in server/openai.ts). The phone proves to know the
// code shown on the computer without sending it, and is given a token for later.
import { CapacitorHttp, type HttpResponse } from '@capacitor/core';

const PORT = 47822;
const MARK = 'KVPhotoAI1';
const KEY = 'editphoto.ai.computer';
/** Drawing takes about a minute; the computer says nothing meanwhile. */
const DRAW_TIME = 7 * 60_000;

export interface Computer {
  address: string;
  name: string;
  token: string;
}

export class LinkError extends Error {
  constructor(
    public kind: 'unreachable' | 'code' | 'unpaired' | 'failed',
    text: string,
  ) {
    super(text);
  }
}

export const UNREACHABLE =
  'Không gọi được máy tính. Kiểm tra máy tính còn mở KVPhoto và đang bật "Cho điện thoại dùng", hai máy chung Wi-Fi, và địa chỉ đúng.';

export function savedComputer(): Computer | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Computer | null;
    return saved?.address && saved.token ? saved : null;
  } catch {
    return null;
  }
}

export const forgetComputer = () => localStorage.removeItem(KEY);

/** What the user typed, as a host: "192.168.1.5", with or without the port. */
export function cleanAddress(typed: string) {
  const host = typed.trim().replace(/^https?:\/\//i, '').replace(/[/:].*$/, '');
  return /^[\w.-]+$/.test(host) ? host : '';
}

const at = (address: string) => `http://${address}:${PORT}`;

async function ask(options: Parameters<typeof CapacitorHttp.request>[0]): Promise<HttpResponse> {
  try {
    return await CapacitorHttp.request({ connectTimeout: 8000, readTimeout: 20_000, ...options });
  } catch (e) {
    console.warn(e);
    throw new LinkError('unreachable', UNREACHABLE);
  }
}

const json = (r: HttpResponse): Record<string, unknown> => {
  if (typeof r.data !== 'string') return (r.data ?? {}) as Record<string, unknown>;
  try {
    return JSON.parse(r.data) as Record<string, unknown>;
  } catch {
    return {};
  }
};
const text = (v: unknown) => (typeof v === 'string' ? v : '');

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Pairs with the computer at this address, which shows this code. */
export async function connect(address: string, code: string, phone: string): Promise<Computer> {
  const hello = json(await ask({ url: `${at(address)}/hello` }));
  const nonce = text(hello.nonce);
  if (hello.mark !== MARK || !/^[0-9a-f]{32}$/.test(nonce)) throw new LinkError('unreachable', UNREACHABLE);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const proof = hex(await crypto.subtle.sign('HMAC', key, Uint8Array.from(nonce.match(/../g)!, (b) => parseInt(b, 16))));
  const answer = await ask({ url: `${at(address)}/enter`, method: 'POST', params: { nonce, proof, name: phone } });
  if (answer.status === 403) throw new LinkError('code', 'Mã không đúng. Xem lại mã trên máy tính; mã đổi mỗi lần bật chia sẻ.');
  if (answer.status === 410) throw new LinkError('unpaired', 'Máy tính đã dừng chia sẻ. Bật lại "Cho điện thoại dùng" trên máy tính.');
  const given = json(answer);
  const token = text(given.token);
  if (answer.status !== 200 || !token) throw new LinkError('failed', 'Máy tính không nhận kết nối. Hãy thử lại.');
  const computer = { address, name: text(given.name) || address, token };
  localStorage.setItem(KEY, JSON.stringify(computer));
  return computer;
}

const unpaired = () => {
  forgetComputer();
  return new LinkError('unpaired', 'Máy tính đã dừng chia sẻ hoặc đã đổi mã. Hãy kết nối lại.');
};

/** Whether the computer is there, and its Codex signed in. */
export async function computerReady(computer: Computer) {
  const r = await ask({ url: `${at(computer.address)}/status`, headers: { Authorization: `Bearer ${computer.token}` } });
  if (r.status === 401 || r.status === 410) throw unpaired();
  return json(r).ready === true;
}

/** The PNG sent (as base64), drawn in the season by the computer's AI; or why not. */
export async function drawOnComputer(computer: Computer, png: string, kind: string): Promise<{ image: string } | { error: string }> {
  const r = await ask({
    url: `${at(computer.address)}/season`,
    method: 'POST',
    params: { kind },
    headers: { Authorization: `Bearer ${computer.token}`, 'Content-Type': 'application/json' },
    data: { image: png },
    readTimeout: DRAW_TIME,
  });
  if (r.status === 401 || r.status === 410) throw unpaired();
  const answer = json(r);
  const image = text(answer.image);
  return r.status === 200 && image ? { image } : { error: text(answer.error) || 'failed' };
}
