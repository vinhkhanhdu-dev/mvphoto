// Activation codes for KVPhoto. The private key stays in license/ on this computer only.
//
//   npm run license -- init                          make the key pair (once)
//   npm run license -- <machine code>                a code with no end date
//   npm run license -- <machine code> --days 365     valid for 365 days from today
//   npm run license -- <machine code> --until 2027-12-31 --name "Studio An"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEVICE_BYTES, dateOfDay, dayOf, fromBase32, machineCode, signLicense } from '../src/license.ts';

const PRIVATE = 'license/private.jwk';
const PUBLIC = 'src/licenseKey.ts';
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

const [code, ...rest] = args;
if (!code) fail('Cách dùng: npm run license -- <mã máy> [--days N | --until YYYY-MM-DD] [--name "Tên khách"]');
const device = fromBase32(code);
if (!device || device.length !== DEVICE_BYTES) fail(`"${code}" không phải mã máy (dạng XXXX-XXXX-XXXX-XXXX).`);
if (!existsSync(PRIVATE)) fail(`Chưa có khóa ở ${PRIVATE}: chạy "npm run license -- init" trước, hoặc chép khóa đã sao lưu vào đó.`);

const option = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const today = dayOf(Date.now());
let lastDay = null;
if (option('--days')) {
  const days = Number(option('--days'));
  if (!(days >= 1)) fail('--days cần một số ngày từ 1 trở lên.');
  lastDay = today + Math.round(days) - 1;
} else if (option('--until')) {
  const until = Date.parse(`${option('--until')}T00:00:00Z`);
  if (Number.isNaN(until)) fail('--until cần ngày dạng YYYY-MM-DD.');
  lastDay = dayOf(until);
  if (lastDay < today) fail('Ngày hết hạn đã qua.');
}
const name = option('--name') ?? '';

const key = await crypto.subtle.importKey('jwk', JSON.parse(readFileSync(PRIVATE, 'utf8')), CURVE, false, ['sign']);
const activation = await signLicense({ device, lastDay, madeDay: today, name }, key);
console.log(`Máy: ${machineCode(device)}${name ? `\nTên: ${name}` : ''}`);
console.log(`Hạn: ${lastDay === null ? 'không giới hạn' : `hết ngày ${dateOfDay(lastDay).toISOString().slice(0, 10)}`}`);
console.log(`\nMã kích hoạt:\n${activation}`);
