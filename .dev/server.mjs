// Local test server: serves the site the way the live site does
// (/leadership/login opens leadership/login.html, unknown pages get 404.html)
// and reloads open pages when a file changes. Phones on the same Wi-Fi can
// open it too. Run from the project folder:  node .dev/server.mjs
// The folder starts with a dot, so the live site never publishes it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2]) || 5500;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.pdf': 'application/pdf',
};
const RELOAD = '<script>new EventSource("/__reload").onmessage = () => location.reload();</script>';

// Open pages listen here and reload when anything in the project changes
const listeners = new Set();
let timer = null;
fs.watch(ROOT, { recursive: true }, (_, file) => {
  if (!file || file.startsWith('.git')) return;
  clearTimeout(timer);
  timer = setTimeout(() => listeners.forEach((res) => res.write('data: reload\n\n')), 150);
});

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function send(res, file, status = 200) {
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  let body = fs.readFileSync(file);
  if (type.startsWith('text/html')) body = body.toString().replace(/<\/body>/i, `${RELOAD}</body>`);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('\n');
    listeners.add(res);
    req.on('close', () => listeners.delete(res));
    return;
  }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/'; }
  const target = path.join(ROOT, rel);
  if (!target.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }

  if (isDir(target)) {
    if (!rel.endsWith('/')) { res.writeHead(301, { Location: `${rel}/${url.search}` }); res.end(); return; }
    if (isFile(path.join(target, 'index.html'))) return send(res, path.join(target, 'index.html'));
  } else if (isFile(target)) {
    return send(res, target);
  } else if (isFile(`${target}.html`)) {
    return send(res, `${target}.html`);
  }
  send(res, path.join(ROOT, '404.html'), 404);
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`Port ${PORT} is busy (Live Server?). Stop it, or pick another: node .dev/server.mjs 5501`);
  else console.error(err);
  process.exit(1);
}).listen(PORT, '0.0.0.0', () => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254'))
    .map((a) => a.address);
  console.log(`This computer: http://localhost:${PORT}/`);
  lan.forEach((ip) => console.log(`Phone (same Wi-Fi): http://${ip}:${PORT}/`));
});
