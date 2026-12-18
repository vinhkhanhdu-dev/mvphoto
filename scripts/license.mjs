// Activation codes for KVPhoto. The private key stays in license/ on this computer only.
// The same, with a screen, is `npm run admin`.
//
//   npm run license -- init                          make the key pair (once)
//   npm run license -- <machine code>                a code with no end date
//   npm run license -- <machine code> --days 365     valid for 365 days from today
//   npm run license -- <machine code> --until 2027-12-31 --name "Studio An"
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { PRIVATE, PUBLIC, issue, lastDayOf } from './licenseKit.mjs';

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const fail = (text) => {
  console.error(text);
  process.exit(1);
};

const args = process.argv.slice(2);
if (args[0] === 'init') {
  if (existsSync(PRIVATE)) fail(`Đã có khóa ở ${PRIVATE}. Tạo khóa mới sẽ làm mọi mã đã phát không dùng được nữa; muốn vậy thì tự xóa file đó trước.`);
  const pair = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  mkdirSync('license', { recursive: true });
  writeFileSync(PRIVATE, JSON.stringify({ kty, crv, x, y, d }, null, 2));
  writeFileSync(
    PUBLIC,
    `// Made by \`npm run license -- init\`. The app checks activation codes with this; the private\n` +
      `// half, which makes them, is in license/private.jwk on the computer that made it.\n` +
      `export const LICENSE_KEY: JsonWebKey = ${JSON.stringify({ kty, crv, x, y })};\n`,
  );
  console.log(`Đã tạo khóa.\n  Khóa bí mật: ${PRIVATE} (sao lưu nơi an toàn, không đưa lên GitHub)\n  Khóa công khai: ${PUBLIC}`);
  process.exit(0);
}

const [machine, ...rest] = args;
if (!machine) fail('Cách dùng: npm run license -- <mã máy> [--days N | --until YYYY-MM-DD] [--name "Tên khách"]');
const option = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
try {
  const entry = await issue({ machine, name: option('--name') ?? '', lastDay: lastDayOf({ days: option('--days'), until: option('--until') }) });
  console.log(`Máy: ${entry.machine}${entry.name ? `\nTên: ${entry.name}` : ''}`);
  console.log(`Hạn: ${entry.lastDay === null ? 'không giới hạn' : `hết ngày ${entry.lastDay}`}`);
  console.log(`\nMã kích hoạt:\n${entry.code}`);
} catch (e) {
  fail(e.message);
}
