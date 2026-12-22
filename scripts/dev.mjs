// Local server: static files + the Netlify function. No dependencies. Reads .env if present.
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import { existsSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), pub = path.join(root, 'public'), PORT = process.env.PORT || 8888;
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const API = { '/api/ai': (await import('../netlify/functions/ai.mjs')).default, '/api/room': (await import('../netlify/functions/room.mjs')).default };
const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.webm': 'video/webm', '.mp4': 'video/mp4' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (API[url.pathname]) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await API[url.pathname](new Request(url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(await r.text());
  }
  const file = path.join(pub, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(pub + path.sep)) { res.writeHead(403); return res.end(); }
  try { const d = await readFile(file); res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(d); }
  catch { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, () => console.log('Nightjar on http://localhost:' + PORT));
