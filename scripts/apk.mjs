// Builds the APK; needs JAVA_HOME (JDK 21) and ANDROID_HOME. Works from any shell.
// With the release key in android/keys the result is signed for release, otherwise it is a debug build.
//   node scripts/apk.mjs          KVPhoto (npm run apk)
//   node scripts/apk.mjs admin    KVPhoto Admin (npm run apk:admin, which first puts its web part in place)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MODELS } from './models.mjs';

const role = process.argv[2] === 'admin' ? 'admin' : 'customer';

// KVPhoto finds people and faces without a connection only if the models are inside the app.
if (role === 'customer') {
  for (const { file, sha256 } of MODELS) {
    const path = `android/app/src/main/assets/public/mediapipe/models/${file}`;
    const ok = existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === sha256;
    if (!ok) {
      console.error(`${path} is missing or damaged. Connect to the internet and run npm run apk again.`);
      process.exit(1);
    }
  }
}
const Role = role[0].toUpperCase() + role.slice(1);
const release = existsSync('android/keys/keystore.properties');
const kind = release ? 'release' : 'debug';
const result = spawnSync(`"${resolve('android/gradlew.bat')}"`, [`assemble${Role}${release ? 'Release' : 'Debug'}`, '--console=plain'], {
  cwd: 'android',
  stdio: 'inherit',
  shell: true,
});
if (result.status === 0) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const name = `KVPhoto-${role === 'admin' ? 'Admin-' : ''}${version}${release ? '' : '-debug'}.apk`;
  copyFileSync(`android/app/build/outputs/apk/${role}/${kind}/app-${role}-${kind}.apk`, name);
  console.log(`\nAPK: ${name}`);
}
process.exit(result.status ?? 1);
