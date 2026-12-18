// `npm run admin`: a page on this computer for making activation codes. Only this computer can
// open it, and the private key never leaves license/: the page asks, this signs.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dayOf } from '../src/license.ts';
import { isoDay, issue, keyState, lastDayOf, readIssued } from './licenseKit.mjs';

const FIRST_PORT = Number(process.env.ADMIN_PORT) || 4180;
const PAGE = new URL('./admin.html', import.meta.url);
const FONTS = new Set(['latin-400', 'latin-600', 'vietnamese-400', 'vietnamese-600']);

const send = (res, status, type, body) => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
  res.end(body);
};
const json = (res, status, value) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));

function serve(port) {
  const here = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const server = createServer(async (req, res) => {
    // Another site open in the browser must not be able to reach this one, by name or by request.
    if (!here.has(req.headers.host ?? '')) return send(res, 403, 'text/plain', 'Forbidden');
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', readFileSync(PAGE));
      if (req.method === 'GET' && url.pathname.startsWith('/font/')) {
        const name = url.pathname.slice(6).replace(/\.woff2$/, '');
        if (!FONTS.has(name)) return send(res, 404, 'text/plain', 'Not found');
        return send(res, 200, 'font/woff2', readFileSync(`node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-${name}-normal.woff2`));
      }
      if (req.method === 'GET' && url.pathname === '/api/state')
        return json(res, 200, { key: keyState(), issued: readIssued(), today: isoDay(dayOf(Date.now())) });
      if (req.method === 'POST' && url.pathname === '/api/issue') {
        const origin = req.headers.origin;
        if (origin && !here.has(origin.replace(/^http:\/\//, ''))) return json(res, 403, { error: 'Không được phép.' });
        if (!String(req.headers['content-type']).startsWith('application/json')) return json(res, 415, { error: 'Sai định dạng.' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) return json(res, 413, { error: 'Quá dài.' });
        }
        const { machine, name, days, until } = JSON.parse(body || '{}');
        try {
          return json(res, 200, await issue({ machine, name, lastDay: lastDayOf({ days, until }) }));
        } catch (e) {
          return json(res, 400, { error: e.message });
        }
      }
      send(res, 404, 'text/plain', 'Not found');
    } catch (e) {
      console.error(e);
      json(res, 500, { error: 'Có lỗi, xem cửa sổ dòng lệnh.' });
    }
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && port < FIRST_PORT + 20) serve(port + 1);
    else throw e;
  });
  server.listen(port, '127.0.0.1', () => {
    const address = `http://127.0.0.1:${port}/`;
    console.log(`Trang quản trị mã kích hoạt: ${address}\nChỉ mở được trên máy này. Nhấn Ctrl+C để tắt.`);
    if (!process.env.ADMIN_NO_OPEN) {
      const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', address]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [address]];
      spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
    }
  });
}

serve(FIRST_PORT);
