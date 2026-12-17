// A phone with the app as the camera of this page: plain HTTP over the Wi-Fi, see WebHost.java.
import type { Remote, View } from './tether';

const PORT = 47821;
const MARK = 'EditPhoto1';
const FRAME = '5';
const PHOTO = '6';
const PROBLEM = '7';
/** The phone answers within 3 seconds even when it has nothing to show. */
const PATIENCE_MS = 12_000;
const TRIES = 3;

const fail = (code: string, text: string) => Object.assign(new Error(text), { code });
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

let base = '';
let token = '';
let got = '';

function call(url: string, options: RequestInit = {}) {
  const host = new URL(url).hostname;
  // Pages served over https may call a plain http address only if they say that it is a local one.
  const space = /^127\./.test(host) ? 'loopback' : /^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(host) ? 'local' : undefined;
  return fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE_MS), ...options, ...(space && { targetAddressSpace: space }) } as RequestInit);
}

/** Whether the browser has been told not to let this page onto the local network. */
async function forbidden() {
  for (const name of ['local-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state === 'denied';
    } catch {
      // Not known by this name here.
    }
  }
  return false;
}

async function unreachable() {
  if (await forbidden())
    return fail('FAILED', 'Trình duyệt đang chặn trang này vào mạng nội bộ. Bấm biểu tượng bên trái thanh địa chỉ, cho phép "Mạng cục bộ", rồi thử lại.');
  return fail(
    'FAILED',
    'Không thấy điện thoại ở địa chỉ này. Kiểm tra lại IP, và hai máy phải chung Wi-Fi. Nếu trình duyệt hỏi quyền vào mạng nội bộ, hãy cho phép. Nên dùng Chrome hoặc Edge.',
  );
}

const browserName = () => {
  const agent = navigator.userAgent;
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : 'Trình duyệt';
  return `${browser} trên ${/Windows/.test(agent) ? 'Windows' : /Mac/.test(agent) ? 'Mac' : 'máy tính'}`;
};

async function order(what: 'shoot' | 'flip') {
  const response = await call(`${base}/${what}?token=${token}`, { method: 'POST' }).catch(() => null);
  if (!response?.ok) throw fail('LOST', 'Mất kết nối với điện thoại.');
}

const leave = () => {
  // Outlives the page, so that the phone is free again at once.
  if (token) void call(`${base}/leave?token=${token}&got=${got}`, { method: 'POST', keepalive: true }).catch(() => {});
  token = '';
};

export const webRemote: Remote = {
  async open({ address, code = '' }) {
    if (!crypto.subtle) throw fail('FAILED', 'Kết nối điện thoại chỉ dùng được khi trang mở qua https hoặc localhost.');
    leave();
    const at = `http://${address}:${PORT}`;
    let hello: string;
    try {
      // The browser may be asking for permission meanwhile, which takes as long as it takes.
      hello = await (await call(`${at}/hello`, { signal: AbortSignal.timeout(60_000) })).text();
    } catch (e) {
      console.warn(e);
      throw await unreachable();
    }
    if (!hello.startsWith(MARK)) throw await unreachable();
    const nonce = hello.slice(MARK.length, MARK.length + 32);
    const name = hello.slice(MARK.length + 32);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const raw = Uint8Array.from(nonce.match(/../g)!, (b) => parseInt(b, 16));
    const proof = hex(await crypto.subtle.sign('HMAC', key, raw));
    const answer = await call(`${at}/enter?nonce=${nonce}&proof=${proof}&name=${encodeURIComponent(browserName())}`, { method: 'POST' }).catch(() => null);
    if (answer?.status === 403) throw fail('REFUSED', 'Mã không đúng. Xem lại mã trên điện thoại, mã có thể vừa đổi.');
    if (answer?.status === 409) throw fail('REFUSED', 'Điện thoại này đang được máy khác điều khiển.');
    if (!answer?.ok) throw await unreachable();
    base = at;
    token = await answer.text();
    got = '';
    return { name };
  },

  async next(): Promise<View> {
    const result: View = { files: [], view: true };
    for (let failed = 0; ; ) {
      if (!token) throw fail('CANCELLED', 'Đã ngắt kết nối.');
      try {
        const response = await call(`${base}/next?token=${token}&got=${got}`, { signal: AbortSignal.timeout(60_000) });
        if (response.status === 410) break;
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const kind = response.headers.get('X-Kind');
        // Whatever breaks off halfway is asked for again: only what has arrived is confirmed.
        const contents = await response.blob();
        if (kind === FRAME) result.frame = URL.createObjectURL(contents);
        if (kind === PROBLEM) result.problem = await contents.text();
        if (kind === PHOTO) {
          got = response.headers.get('X-Id') ?? '';
          result.files.push(new File([contents], response.headers.get('X-Name') || 'Anh.jpg', { type: 'image/jpeg' }));
        }
        return result;
      } catch (e) {
        console.warn(e);
        if (++failed === TRIES) break;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    if (!token) throw fail('CANCELLED', 'Đã ngắt kết nối.');
    throw fail('LOST', 'Mất kết nối với điện thoại. Máy kia có thể đã tắt màn hình hoặc rời Wi-Fi.');
  },

  shoot: () => order('shoot'),
  flip: () => order('flip'),
  close: async () => leave(),
};

window.addEventListener('pagehide', leave);
