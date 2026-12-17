// Serves the MediaPipe runtime from our own origin, at the version npm installed.
import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('public/mediapipe', { recursive: true });
cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe', { recursive: true });
