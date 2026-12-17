// Builds the APK; needs JAVA_HOME (JDK 21) and ANDROID_HOME. Works from any shell.
// With the release key in android/keys the result is signed for release, otherwise it is a debug build.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const release = existsSync('android/keys/keystore.properties');
const kind = release ? 'release' : 'debug';
const result = spawnSync(`"${resolve('android/gradlew.bat')}"`, [release ? 'assembleRelease' : 'assembleDebug', '--console=plain'], {
  cwd: 'android',
  stdio: 'inherit',
  shell: true,
});
if (result.status === 0) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const name = `EditPhoto-${version}${release ? '' : '-debug'}.apk`;
  copyFileSync(`android/app/build/outputs/apk/${kind}/app-${kind}.apk`, name);
  console.log(`\nAPK: ${name}`);
}
process.exit(result.status ?? 1);
