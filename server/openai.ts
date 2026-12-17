// Runs next to the page when it is opened on the computer (npm run dev, npm run preview). Makes the
// studio version of a portrait with OpenAI through the Codex command, signed in with the user's own
// ChatGPT account, so the page never sees a key. Not part of the built site: elsewhere it is absent.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const PATH = '/api/openai';
const LIMIT = 12 << 20;
const PHOTO_TIME = 10 * 60_000;
const LOGIN_TIME = 5 * 60_000;
const CODEX_HOME = process.env.CODEX_HOME ?? join(homedir(), '.codex');

const OUTFITS: Record<string, string> = {
  own: '',
  shirt: 'a crisp plain white collared dress shirt, buttoned up',
  suit: 'a well-fitted black suit jacket, white dress shirt and a dark plain tie',
  blazer: "a well-fitted black women's blazer over a plain white collared blouse, no tie",
  aodai: 'a traditional plain white Vietnamese ao dai with a high closed collar',
};
const KEYS: Record<string, string> = { green: 'pure chroma-key green #00FF00', blue: 'pure chroma-key blue #0000FF' };
/** What Codex is asked to look for in the photo. The page has the words for each. */
const FLAWS = {
  glasses: 'wears glasses of any kind',
  hat: 'wears a hat, a cap or anything else on the head',
  ears_hidden: 'one or both ears are covered by hair or cannot be seen',
  brows_hidden: 'hair covers an eyebrow or an eye',
  shadows: 'a strong shadow or glare lies on the face',
  blurry: 'the face is out of focus, smeared or badly pixelated',
  expression: 'the expression is not neutral, for example a wide smile',
};

const prompt = (clothes: string, key: string) => `The attached image is a portrait that has to become an official ID photo. Work in these steps.

1. Look at the attached photo closely and judge each of these, true or false:
${Object.entries(FLAWS).map(([name, what]) => `- "${name}": ${what}`).join('\n')}

2. Use your image generation tool in edit mode on the attached photo, portrait 1024x1536, photorealistic, with these requirements:
- The same person, unmistakably. Do not beautify, slim, rejuvenate or change the face, skin marks, expression, eye direction, glasses, hairstyle, hairline, hair colour or ears.
- The head keeps exactly the position, size and angle it has in the photo. Do not zoom, crop or re-centre.
- Replace everything behind the person by a perfectly flat ${key}, the same colour in every pixel up to the edges: no gradient, no shadow, no floor, no other people or objects. Clean natural outline with fine hair strands kept, and no tint of that colour on the hair, skin or clothes.
- Soft even studio light from the front, neutral white balance, natural skin colour, no shadows on the face.
- ${clothes ? `Dress the person in ${clothes}.` : 'Keep the clothes the person is wearing, tidy.'} Shoulders level and complete, facing the camera; the body fills the picture down to its bottom edge. Complete whatever the photo cuts off or something hides.
- No text, no border, no watermark.

3. Compare the result with the attached photo. If the face looks like somebody else, the head moved or changed size, hair or ears were cut off, or the background is not flat, make it once more from the attached photo with that corrected. At most one repeat. The image made last is the one that gets used.

4. Write no files and run no commands. Your final answer is only the JSON object from step 1, with exactly those keys, about the attached photo as it was before your changes.`;

/** Only this very page may ask: not other machines, and not other sites open in the browser. */
const trusted = (req: IncomingMessage) =>
  /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '') &&
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '') &&
  req.headers['sec-fetch-site'] === 'same-origin';

/** Needs the shell, as on Windows the command is a script. The arguments are fixed words, never input. */
function codex(args: string[], options: { cwd?: string; input?: string; signal?: AbortSignal } = {}) {
  return new Promise<{ code: number | null; output: string; thread?: string }>((resolve) => {
    if (options.signal?.aborted) return resolve({ code: -1, output: '' });
    const child = spawn(['codex', ...args].join(' '), { cwd: options.cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
    let output = '';
    let thread: string | undefined;
    const hear = (data: Buffer) => {
      output += data;
      thread ??= output.match(/"thread_id":\s*"([0-9a-f-]{36})"/)?.[1];
      output = output.slice(-20_000);
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    const stop = () => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      else if (child.pid) process.kill(-child.pid);
    };
    options.signal?.addEventListener('abort', stop);
    const end = (code: number | null) => {
      options.signal?.removeEventListener('abort', stop);
      resolve({ code, output, thread });
    };
    child.on('error', () => end(-1));
    child.on('close', end);
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '');
  });
}

const reply = (res: ServerResponse, status: number, body: object) => {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function read(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > LIMIT) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const reason = (output: string) =>
  /sign in again|not logged in|refresh token|401 unauthorized/i.test(output) ? 'login' : /usage limit|rate limit|quota|429/i.test(output) ? 'limit' : 'failed';

/** The judgement is in the last thing Codex said. */
function flaws(output: string) {
  const said = output.split('\n').flatMap((l): string[] => {
    try {
      const { item } = JSON.parse(l) as { item?: { type?: string; text?: string } };
      return item?.type === 'agent_message' && item.text ? [item.text] : [];
    } catch {
      return [];
    }
  });
  try {
    const report = JSON.parse(said.at(-1)!.match(/\{[\s\S]*\}/)![0]) as Record<string, unknown>;
    return Object.keys(FLAWS).filter((name) => report[name] === true);
  } catch {
    console.warn('[openai] no judgement in the answer');
    return [];
  }
}

const signedInAt = () => stat(join(CODEX_HOME, 'auth.json')).then((s) => s.mtimeMs, () => 0);
/** The sign-in that OpenAI turned down. Codex itself still takes it for a good one. */
let refused = -1;

async function status() {
  if ((await codex(['login', 'status'])).code === 0) return { installed: true, ready: (await signedInAt()) !== refused };
  return { installed: (await codex(['--version'])).code === 0, ready: false };
}

async function makePhoto(image: Buffer, outfit: string, key: string, signal: AbortSignal) {
  const folder = await mkdtemp(join(tmpdir(), 'editphoto-'));
  let kept = '';
  try {
    await writeFile(join(folder, 'in.png'), image);
    const { output, thread } = await codex(
      ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-i', 'in.png', '-s', 'read-only', '-'],
      { cwd: folder, input: prompt(OUTFITS[outfit], KEYS[key]), signal },
    );
    // Codex keeps a copy of what it draws in a folder of its own.
    if (thread) kept = join(CODEX_HOME, 'generated_images', thread);
    const drawn = kept && !signal.aborted ? (await readdir(kept).catch(() => [])).filter((f) => f.endsWith('.png')) : [];
    const times = await Promise.all(drawn.map(async (f) => (await stat(join(kept, f))).mtimeMs));
    const made = drawn.length ? await readFile(join(kept, drawn[times.indexOf(Math.max(...times))])) : null;
    if (!made) {
      const error = reason(output);
      if (error === 'login') refused = await signedInAt();
      if (!signal.aborted) console.error('[openai]', output.slice(-1500));
      return { error };
    }
    return { image: made.toString('base64'), flaws: flaws(output) };
  } finally {
    // The photo does not stay behind. A process that is just ending may still hold the folder.
    for (const f of [folder, kept]) if (f) await rm(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(console.warn);
  }
}

/** One photo at a time. */
let line: Promise<unknown> = Promise.resolve();

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (!trusted(req)) return reply(res, 403, { error: 'failed' });
  const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
  if (req.method === 'GET' && pathname === '/') return reply(res, 200, await status());
  if (req.method !== 'POST') return reply(res, 404, { error: 'failed' });

  const stop = new AbortController();
  // The page was closed, or the user gave up.
  res.on('close', () => stop.abort());
  if (pathname === '/login') {
    // Opens OpenAI's own page in the browser and waits until the user is through with it.
    const { code } = await codex(['login'], { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(LOGIN_TIME)]) });
    if (code === 0) refused = -1;
    return reply(res, code === 0 ? 200 : 502, code === 0 ? { ready: true } : { error: 'login' });
  }
  const [outfit, key] = [searchParams.get('outfit') ?? '', searchParams.get('key') ?? ''];
  if (pathname !== '/photo' || !Object.hasOwn(OUTFITS, outfit) || !Object.hasOwn(KEYS, key)) return reply(res, 400, { error: 'failed' });
  const image = await read(req);
  if (!image || image.length < 8 || image.readUInt32BE(0) !== 0x89504e47) return reply(res, 400, { error: 'failed' });
  const turn = line.then(async () => {
    if (stop.signal.aborted) return;
    const result = await makePhoto(image, outfit, key, AbortSignal.any([stop.signal, AbortSignal.timeout(PHOTO_TIME)]));
    reply(res, 'error' in result ? 502 : 200, result);
  });
  line = turn.catch(() => {});
  await turn;
}

type Server = { middlewares: { use: (path: string, f: (req: IncomingMessage, res: ServerResponse) => void) => void } };
// Returns nothing: Vite would run what comes back once more.
const install = ({ middlewares }: Server): void => {
  middlewares.use(PATH, (req, res) => {
    handle(req, res).catch((e) => {
      console.error('[openai]', e);
      if (!res.headersSent) reply(res, 500, { error: 'failed' });
    });
  });
};

export const openai = (): Plugin => ({
  name: 'editphoto-openai',
  configureServer: install as Plugin['configureServer'],
  configurePreviewServer: install as Plugin['configurePreviewServer'],
});
