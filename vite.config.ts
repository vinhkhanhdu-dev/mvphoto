// Copied on every start: npm install scripts may be disabled on this machine.
import './scripts/copy-wasm.mjs';
import './scripts/models.mjs';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { openai } from './server/openai.ts';

// The RAW decoder uses shared memory, which browsers only allow on isolated pages.
// The production host must send the same two headers.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; repository?: string | { url?: string } };
// "github:owner/name", "owner/name" or a github.com address all name the same repository.
const repository = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? '');
const updateRepo = /(?:github\.com[/:]|^github:|^)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(repository)?.[1] ?? '';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __UPDATE_REPO__: JSON.stringify(updateRepo) },
  plugins: [react(), openai()],
  server: { port: 5173, headers },
  preview: { headers },
  worker: { format: 'es' },
  // Pre-bundling would break the paths to its worker and .wasm file.
  optimizeDeps: { exclude: ['libraw-wasm'] },
});
