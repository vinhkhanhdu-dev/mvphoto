// Puts the web part of KVPhoto Admin (dist-admin, from vite.admin.config.ts) into the Android
// project's admin flavour, where the customer app's files are not, then builds its APK.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const MAIN = 'android/app/src/main/assets';
const ASSETS = 'android/app/src/admin/assets';
if (!existsSync('dist-admin/admin.html')) throw new Error('Chưa có dist-admin: chạy "npm run apk:admin".');
if (!existsSync(`${MAIN}/capacitor.plugins.json`)) throw new Error('Chưa có dự án Android đã đồng bộ: chạy "npm run apk" một lần trước.');

rmSync(`${ASSETS}/public`, { recursive: true, force: true });
mkdirSync(ASSETS, { recursive: true });
cpSync('dist-admin', `${ASSETS}/public`, { recursive: true });
renameSync(`${ASSETS}/public/admin.html`, `${ASSETS}/public/index.html`);
// The same native plugins are built into both apps; the settings name this one.
cpSync(`${MAIN}/capacitor.plugins.json`, `${ASSETS}/capacitor.plugins.json`);
const config = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
writeFileSync(`${ASSETS}/capacitor.config.json`, JSON.stringify({ ...config, appId: `${config.appId}.admin`, appName: 'KVPhoto Admin' }, null, 2));

const result = spawnSync(process.execPath, ['scripts/apk.mjs', 'admin'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
