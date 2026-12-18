// Runs next to the page when it is opened on the computer (npm run dev, npm run preview). Makes the
// studio version of a portrait, or a photo in another season, with OpenAI through the Codex command, signed in with the user's own
// ChatGPT account, so the page never sees a key. Not part of the built site: elsewhere it is absent.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { homedir, hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const PATH = '/api/openai';
const LIMIT = 12 << 20;
const PHOTO_TIME = 5 * 60_000;
const LOGIN_TIME = 5 * 60_000;
const CODEX_HOME = process.env.CODEX_HOME ?? join(homedir(), '.codex');

const KEEP_CLOTHES = 'Keep the clothes the person is wearing, tidy.';
const KEEP_HAIR = 'Do not change the hairstyle, hairline, hair colour or ears.';
/** What can be done to a photo. The user's own wish comes on top as `wish`. */
const CHANGES: Record<string, string> = {
  own: `${KEEP_HAIR} ${KEEP_CLOTHES}`,
  shirt: `${KEEP_HAIR} Dress the person in a crisp plain white collared dress shirt, buttoned up.`,
  suit: `${KEEP_HAIR} Dress the person in a well-fitted black suit jacket, white dress shirt and a dark plain tie.`,
  blazer: `${KEEP_HAIR} Dress the person in a well-fitted black women's blazer over a plain white collared blouse, no tie.`,
  aodai: `${KEEP_HAIR} Dress the person in a traditional plain white Vietnamese ao dai with a high closed collar.`,
  hair: `Tidy the hair: smooth loose strands and lay the hair at the sides behind the ears so that both ears are fully visible. Same cut, colour and hairline; leave hair on the forehead as it is. ${KEEP_CLOTHES}`,
};
const WISH_LENGTH = 300;
const wished = (wish: string) =>
  `Make this one change the user asks for, as far as it concerns hair, clothes, neck, shoulders or light, and keep everything else as it is: ${JSON.stringify(wish)}.`;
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

/** Drawn once only: the page itself checks the face and the backdrop, and drawing is what takes the time. */
const prompt = (change: string, key: string) => `The attached portrait has to become an official ID photo. Be quick: no commands, no files, no planning, no checking of the result.

1. First write one short message that is only a JSON object with exactly these keys, each true or false, judged from the attached photo:
${Object.entries(FLAWS).map(([name, what]) => `- "${name}": ${what}`).join('\n')}

2. Then call your image generation tool exactly once, in edit mode on the attached photo, portrait 1024x1536, photorealistic, passing on all of these requirements:
- The same person, unmistakably. Do not beautify, slim, rejuvenate or change the face, skin marks, expression, eye direction or glasses.
- The head keeps exactly the position, size and angle it has in the photo. Do not zoom, crop or re-centre.
- Replace everything behind the person by a perfectly flat ${key}, the same colour in every pixel up to the edges: no gradient, no shadow, no floor, no other people or objects. Clean natural outline with fine hair strands kept, and no tint of that colour on the hair, skin or clothes.
- Soft even studio light from the front, neutral white balance, natural skin colour, no shadows on the face.
- ${change}
- Shoulders level and complete, facing the camera; the body fills the picture down to its bottom edge. Complete whatever the photo cuts off or something hides.
- No text, no border, no watermark.

3. Then answer only: done`;

/** What each season looks like, for turning a photo into it. */
const SEASONS: Record<string, string> = {
  spring: 'spring: trees in full cherry blossom, pink and white, fresh light-green leaves, a few petals drifting in the air, soft bright pastel light',
  summer: 'summer: lush deep-green trees and grass, a clear deep-blue sky with a few white clouds, strong warm sunlight',
  autumn: 'autumn: trees with red, orange and golden leaves, fallen leaves on the ground, a few leaves drifting in the air, low warm golden light',
  winter: 'winter: snow lying on the ground, the trees and the roofs, bare or snow-laden branches, light snowfall, a soft pale grey sky, cool light',
};

/** The photo in another season, the same shape as it was sent. */
const seasonPrompt = (look: string, size: string) => `Edit the attached photo. Be quick: no commands, no files, no planning, no checking of the result.

1. Call your image generation tool exactly once, in edit mode on the attached photo, ${size}, photorealistic, passing on all of these requirements:
- Turn the scene into ${look}.
- Every person stays exactly as they are: the same face, body, pose, hair, clothes and expression, the same size and in the same place. Do not beautify or change them; only the light on them may follow the season, softly.
- Keep the framing, the camera angle and every building, object and sign where it is. Do not zoom, crop, or add or remove people.
- Blurred margins around the photo, if any, are padding: continue the scene into them, and keep the photo inside them exactly where it is.
- No text, no border, no watermark.

2. Then answer only: done`;

/** The nearest size the image tool draws, from the width and height in the PNG's header. */
function drawnSize(png: Buffer) {
  const ratio = png.readUInt32BE(16) / png.readUInt32BE(20);
  return ratio > 1.2 ? 'landscape 1536x1024' : ratio < 1 / 1.2 ? 'portrait 1024x1536' : 'square 1024x1024';
}

/** Only this very page may ask: not other machines, and not other sites open in the browser. */
const trusted = (req: IncomingMessage) =>
  /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '') &&
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '') &&
  req.headers['sec-fetch-site'] === 'same-origin';

/** Needs the shell, as on Windows the command is a script. The arguments are fixed words, never input. */
function codex(args: string[], options: { cwd?: string; input?: string; signal?: AbortSignal; hear?: (output: string, thread?: string) => void } = {}) {
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    if (options.signal?.aborted) return resolve({ code: -1, output: '' });
    const child = spawn(['codex', ...args].join(' '), { cwd: options.cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
    let output = '';
    let thread: string | undefined;
    const hear = (data: Buffer) => {
      output += data;
      thread ??= output.match(/"thread_id":\s*"([0-9a-f-]{36})"/)?.[1];
      output = output.slice(-20_000);
      options.hear?.(output, thread);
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
      resolve({ code, output });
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
  const length = Number(req.headers['content-length'] ?? 0);
  if (length > LIMIT) return null;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > LIMIT) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const reason = (output: string) =>
  /sign in again|not logged in|refresh token|401 unauthorized/i.test(output) ? 'login' : /usage limit|rate limit|quota|\b429\b/i.test(output) ? 'limit' : 'failed';

/** The judgement is the first thing Codex says. */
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
    const report = JSON.parse(said.join('\n').match(/\{[^{}]*\}/)![0]) as Record<string, unknown>;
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

/** The light model is as good at passing the photo on, and quicker; the other is Codex's own choice. */
const MODELS = [['-m', 'gpt-6-luna'], []];
/** Codex waits in silence for minutes when OpenAI is crowded. It normally says something within 10 s. */
const SILENCE = 40_000;

/** The newest picture in the folder, if it is written to its end. */
async function newest(folder: string) {
  const names = (await readdir(folder).catch(() => [])).filter((f) => f.endsWith('.png'));
  const times = await Promise.all(names.map(async (f) => (await stat(join(folder, f))).mtimeMs));
  if (!names.length) return null;
  const png = await readFile(join(folder, names[times.indexOf(Math.max(...times))]));
  return png.subarray(-12).includes('IEND') ? png : null;
}

async function attempt(folder: string, model: string[], input: string, signal: AbortSignal) {
  const enough = new AbortController();
  const began = Date.now();
  let heard = { output: '', thread: undefined as string | undefined };
  let image: Buffer | null = null;
  let crowded = false;
  // Codex keeps a copy of what it draws in a folder of its own.
  const kept = () => heard.thread && join(CODEX_HOME, 'generated_images', heard.thread);
  // The picture is taken as soon as it is there.
  const timer = setInterval(async () => {
    const from = kept();
    if (from) image ??= await newest(from).catch(() => null);
    crowded ||= !image && (/at capacity/i.test(heard.output) || (Date.now() - began > SILENCE && !heard.output.includes('agent_message')));
    if (image || crowded) enough.abort();
  }, 400);
  try {
    const { output } = await codex(
      ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', ...model, '-i', 'in.png', '-s', 'read-only', '-'],
      { cwd: folder, input, signal: AbortSignal.any([signal, enough.signal]), hear: (output, thread) => (heard = { output, thread }) },
    );
    const from = kept();
    if (from) image ??= await newest(from);
    return { image, output, crowded };
  } finally {
    clearInterval(timer);
    const from = kept();
    if (from) await remove(from);
  }
}

/** The photo does not stay behind. A process that is just ending may still hold the folder. */
const remove = (folder: string) => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(console.warn);

/** Codex's picture for the prompt, and what it said; or why there is none. */
async function draw(image: Buffer, input: string, signal: AbortSignal): Promise<{ made: Buffer; output: string } | { error: string }> {
  const folder = await mkdtemp(join(tmpdir(), 'editphoto-'));
  try {
    await writeFile(join(folder, 'in.png'), image);
    let error = 'failed';
    for (const model of MODELS) {
      const { image: made, output, crowded } = await attempt(folder, model, input, signal);
      if (made) return { made, output };
      if (signal.aborted) break;
      error = crowded ? 'crowded' : reason(output);
      console.error('[openai]', error, output.slice(-1500));
      if (error === 'login') refused = await signedInAt();
      if (error === 'login' || error === 'limit') break;
    }
    return { error };
  } finally {
    await remove(folder);
  }
}

/** This many photos at a time; the others wait. */
const AT_ONCE = 3;
let working = 0;
const waiting: (() => void)[] = [];

/** Runs `job` when there is room for it. */
async function inTurn<T>(job: () => Promise<T>) {
  if (working >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  working++;
  try {
    return await job();
  } finally {
    working--;
    waiting.shift()?.();
  }
}

const isPng = (image: Buffer | null): image is Buffer => !!image && image.length >= 24 && image.readUInt32BE(0) === 0x89504e47;

/** The photo in another season, drawn in turn. */
const inSeason = (image: Buffer, kind: string, stop: AbortSignal) =>
  inTurn(async () => {
    if (stop.aborted) return { error: 'failed' };
    const result = await draw(image, seasonPrompt(SEASONS[kind], drawnSize(image)), AbortSignal.any([stop, AbortSignal.timeout(PHOTO_TIME)]));
    return 'error' in result ? result : { image: result.made.toString('base64') };
  });

// ---------------------------------------------------------------- phones on the Wi-Fi

// The app on a phone has no Codex of its own. When the user says so on this computer, it may ask
// this one, over the Wi-Fi, on a port of its own that serves nothing else: the page and its code
// stay on this computer only. Who knocks proves to know the code shown here, without sending it.
const SHARE_PORT = 47822;
const SHARE_MARK = 'KVPhotoAI1';
/** Wrong proofs before the sharing ends by itself, so that the code cannot be guessed. */
const WRONG = 8;
/** Unused this long, the sharing ends by itself. */
const IDLE = 3 * 3600_000;

interface Share {
  server: HttpServer;
  code: string;
  nonces: Set<string>;
  tokens: Set<string>;
  phones: string[];
  wrong: number;
  drawn: number;
  busy: number;
  used: number;
}
let share: Share | null = null;
/** Why the last sharing ended without being asked to, for the page to say. */
let ended: 'locked' | 'idle' | 'port' | null = null;

const addresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a!.address);

const shareState = () =>
  share
    ? { on: true, code: share.code, port: SHARE_PORT, addresses: addresses(), phones: share.phones, drawn: share.drawn, busy: share.busy }
    : { on: false, ended };

function stopSharing(why: typeof ended = null) {
  ended = why;
  share?.server.close();
  share?.server.closeAllConnections();
  share = null;
}

function startSharing() {
  return new Promise<void>((resolve) => {
    stopSharing();
    const server = createServer((req, res) => {
      lan(req, res).catch((e) => {
        console.error('[openai] phone', e);
        if (!res.headersSent) reply(res, 500, { error: 'failed' });
      });
    });
    const now: Share = { server, code: String(randomInt(100000, 1000000)), nonces: new Set(), tokens: new Set(), phones: [], wrong: 0, drawn: 0, busy: 0, used: Date.now() };
    server.requestTimeout = PHOTO_TIME + 60_000;
    server.once('error', (e) => {
      console.error('[openai] phone sharing', e);
      if (share === now) stopSharing('port');
      resolve();
    });
    server.listen(SHARE_PORT, '0.0.0.0', () => {
      share = now;
      ended = null;
      resolve();
    });
  });
}

setInterval(() => share && share.busy === 0 && Date.now() - share.used > IDLE && stopSharing('idle'), 60_000).unref();

const proofOf = (code: string, nonce: string) => createHmac('sha256', code).update(Buffer.from(nonce, 'hex')).digest();

/** What a phone asks of this computer. */
async function lan(req: IncomingMessage, res: ServerResponse) {
  const now = share;
  if (!now) return reply(res, 410, { error: 'unpaired' });
  const { pathname, searchParams } = new URL(req.url!, 'http://phone');
  if (req.method === 'GET' && pathname === '/hello') {
    const nonce = randomBytes(16).toString('hex');
    now.nonces.add(nonce);
    if (now.nonces.size > 32) now.nonces.delete(now.nonces.values().next().value!);
    return reply(res, 200, { mark: SHARE_MARK, nonce, name: hostname() });
  }
  if (req.method === 'POST' && pathname === '/enter') {
    const nonce = searchParams.get('nonce') ?? '';
    const proof = Buffer.from(searchParams.get('proof') ?? '', 'hex');
    if (!now.nonces.delete(nonce)) return reply(res, 400, { error: 'failed' });
    if (proof.length !== 32 || !timingSafeEqual(proof, proofOf(now.code, nonce))) {
      // Ended once the answer is out, so that this phone too is told the code was wrong.
      if (++now.wrong >= WRONG) res.once('finish', () => share === now && stopSharing('locked'));
      return reply(res, 403, { error: 'code' });
    }
    const token = randomBytes(16).toString('hex');
    now.tokens.add(token);
    const phone = (searchParams.get('name') ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Điện thoại';
    now.phones = [...now.phones.filter((p) => p !== phone), phone].slice(-5);
    now.used = Date.now();
    return reply(res, 200, { token, name: hostname() });
  }
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (!now.tokens.has(token)) return reply(res, 401, { error: 'unpaired' });
  now.used = Date.now();
  if (req.method === 'GET' && pathname === '/status') return reply(res, 200, await status());
  const kind = searchParams.get('kind') ?? '';
  if (req.method !== 'POST' || pathname !== '/season' || !Object.hasOwn(SEASONS, kind)) return reply(res, 404, { error: 'failed' });
  const body = await read(req);
  let image: Buffer | null = null;
  try {
    image = body && Buffer.from((JSON.parse(body.toString('utf8')) as { image?: string }).image ?? '', 'base64');
  } catch {
    image = null;
  }
  if (!isPng(image)) return reply(res, 400, { error: 'failed' });
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  now.busy++;
  try {
    const result = await inSeason(image, kind, stop.signal);
    if ('image' in result) now.drawn++;
    reply(res, 'image' in result ? 200 : 502, result);
  } finally {
    now.busy--;
    now.used = Date.now();
  }
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (!trusted(req)) return reply(res, 403, { error: 'failed' });
  const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
  if (req.method === 'GET' && pathname === '/') return reply(res, 200, await status());
  if (req.method === 'GET' && pathname === '/share') return reply(res, 200, shareState());
  if (req.method !== 'POST') return reply(res, 404, { error: 'failed' });
  if (pathname === '/share') {
    if (searchParams.get('on') === '1') await startSharing();
    else stopSharing();
    return reply(res, 200, shareState());
  }

  const stop = new AbortController();
  // The page was closed, or the user gave up.
  res.on('close', () => stop.abort());
  if (pathname === '/login') {
    // Opens OpenAI's own page in the browser and waits until the user is through with it.
    const { code } = await codex(['login'], { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(LOGIN_TIME)]) });
    if (code === 0) refused = -1;
    return reply(res, code === 0 ? 200 : 502, code === 0 ? { ready: true } : { error: 'login' });
  }
  const [task, key, kind] = [searchParams.get('task') ?? '', searchParams.get('key') ?? '', searchParams.get('kind') ?? ''];
  const wish = (searchParams.get('wish') ?? '').trim();
  const photo = pathname === '/photo' && (task === 'wish' ? wish && wish.length <= WISH_LENGTH : Object.hasOwn(CHANGES, task)) && Object.hasOwn(KEYS, key);
  const season = pathname === '/season' && Object.hasOwn(SEASONS, kind);
  if (!photo && !season) return reply(res, 400, { error: 'failed' });
  const image = await read(req);
  if (!isPng(image)) return reply(res, 400, { error: 'failed' });
  if (season) {
    const result = await inSeason(image, kind, stop.signal);
    return reply(res, 'image' in result ? 200 : 502, result);
  }
  await inTurn(async () => {
    if (stop.signal.aborted) return;
    const result = await draw(image, prompt(task === 'wish' ? wished(wish) : CHANGES[task], KEYS[key]), AbortSignal.any([stop.signal, AbortSignal.timeout(PHOTO_TIME)]));
    if ('error' in result) reply(res, 502, result);
    else reply(res, 200, { image: result.made.toString('base64'), flaws: flaws(result.output) });
  });
}

type Server = { middlewares: { use: (path: string, f: (req: IncomingMessage, res: ServerResponse) => void) => void }; httpServer?: { once: (event: 'close', f: () => void) => void } | null };
// Returns nothing: Vite would run what comes back once more.
const install = ({ middlewares, httpServer }: Server): void => {
  // The sharing ends with the server, and a restart of it (an edit of this file) starts without.
  httpServer?.once('close', () => stopSharing());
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
