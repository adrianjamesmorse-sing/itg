#!/usr/bin/env node
// Local preview that behaves like Azure: serves public/ and runs api/ at /api/*.
//   ITG_PASSWORDS='{"<name>":{"password":"<password>","accounts":"all","exec":true}}' SESSION_SECRET=$(openssl rand -hex 32) node tools/dev-server.mjs
// Then open http://localhost:4280
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.ITG_CONTENT_DIR ||= path.join(ROOT, 'content');
const core = createRequire(import.meta.url)('../api/src/core.js');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const routes = { 'POST /api/login': core.login, 'GET /api/session': core.session, 'POST /api/logout': core.logout, 'GET /api/activity': core.activityView };
const PORT = Number(process.env.PORT || 4280);
// Same security headers as Azure, so the preview behaves the same (exec pages inherit the CSP).
const GLOBAL_HEADERS = JSON.parse(await readFile(path.join(ROOT, 'public', 'staticwebapp.config.json'), 'utf8')).globalHeaders || {};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const pageMatch = req.method === 'GET' && url.pathname.match(/^\/api\/page\/([a-z0-9-]+)$/);
  const handler = pageMatch ? core.pageView : routes[`${req.method} ${url.pathname}`];
  if (handler) {
    let body = '';
    for await (const chunk of req) body += chunk;
    const headers = { ...req.headers, 'x-forwarded-for': req.headers['x-forwarded-for'] || req.socket.remoteAddress };
    const r = await handler({ headers, body, params: pageMatch ? { id: pageMatch[1] } : {}, query: Object.fromEntries(url.searchParams) });
    res.writeHead(r.status, r.headers).end(r.body);
    return;
  }
  const file = path.join(ROOT, 'public', path.normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(path.join(ROOT, 'public'))) return res.writeHead(403).end();
  try {
    const data = await readFile(file);
    res.writeHead(200, { ...GLOBAL_HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, () => console.log(`Preview on http://localhost:${PORT}`));
