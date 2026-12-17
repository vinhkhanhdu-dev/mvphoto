// Builds the debug APK; needs JAVA_HOME (JDK 21) and ANDROID_HOME. Works from any shell.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const result = spawnSync(`"${resolve('android/gradlew.bat')}"`, ['assembleDebug', '--console=plain'], {
  cwd: 'android',
  stdio: 'inherit',
  shell: true,
});
if (result.status === 0) console.log('\nAPK: android/app/build/outputs/apk/debug/app-debug.apk');
process.exit(result.status ?? 1);
