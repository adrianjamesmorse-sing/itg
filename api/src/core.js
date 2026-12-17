// Login, sessions and per-account content for the ITG account maps.
// Plain Node (no dependencies) so it can be tested and run locally without Azure.
//
// Settings (Azure Static Web App → Environment variables):
//   ITG_PASSWORDS   JSON: {"<name>":{"password":"<password>","accounts":"all","exec":true},
//                          "<name>":{"password":"<password>","accounts":["<account id>"]}, ...}
//                   "exec":true adds the exec pages and the top navigation bar.
//                   "admin":true adds the Activity page (sign-in log). Give it to Singulier only.
//   SESSION_SECRET  any long random string; signs the session cookie
//   ACTIVITY_STORAGE, IPINFO_TOKEN, ACTIVITY_RETENTION_DAYS: see activity.js
//
// Content (content/ in the repo, copied into api/content/ at deploy time):
//   process-maps/index.html   account maps, split per account (required)
//   exec-summary/, status-update/, customer-archetypes/, opportunities/ (each index.html)
//                             exec pages, shown whole to exec users (optional)

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const activity = require('./activity');

const CONTENT_DIR = process.env.ITG_CONTENT_DIR || path.join(__dirname, '..', 'content');
const MAPS_FILE = path.join(CONTENT_DIR, 'process-maps', 'index.html');

// Navigation for exec users, in display order. `maps` marks the account maps view.
const PAGES = [
  { id: 'exec-summary', title: 'Exec summary' },
  { id: 'status-update', title: 'Status update' },
  { id: 'customer-archetypes', title: 'Customer archetypes' },
  { id: 'process-maps', title: 'Process maps', maps: true },
  { id: 'opportunities', title: 'Opportunities identified' },
];
const COOKIE = 'itg_session';
const SESSION_HOURS = 12;
const MIN_PASSWORD_LENGTH = 6;

// Rate limits (per server instance).
const PER_IP_FAILURES = 5; //   failed attempts per IP...
const PER_IP_WINDOW_MS = 15 * 60e3; // ...per 15 minutes
const GLOBAL_FAILURES = 60; //  failed attempts from everyone...
const GLOBAL_WINDOW_MS = 60e3; // ...per minute
const FAILURE_DELAY_MS = 600;

// ---------------------------------------------------------------------------
// Content: split the uploaded page into a shared shell and one block per account

function extractAccounts(html) {
  const re = /<section\b[^>]*>|<\/section>/g;
  const out = [];
  let depth = 0, cur = null, m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('</')) {
      depth--;
      if (cur && depth === cur.depth) {
        cur.html = html
          .slice(cur.start, m.index + m[0].length)
          .replace(/^<section class="acct on"/, '<section class="acct"')
          .replace(/^(<section\b[^>]*?)\s+hidden=""/, '$1');
        out.push(cur);
        cur = null;
      }
    } else {
      if (!cur && /\bclass="acct\b/.test(m[0])) {
        const domId = (m[0].match(/\bid="([^"]+)"/) || [])[1];
        const label = (m[0].match(/\baria-label="([^"]+)"/) || [])[1];
        if (domId && label) cur = { id: domId.replace(/^acct-/, ''), domId, label, start: m.index, depth };
      }
      depth++;
    }
  }
  return out.map(({ id, domId, label, html: h }) => ({ id, domId, label, html: h }));
}

function parseContent(html) {
  const style = (html.match(/<style>\n?:root\{[\s\S]*?<\/style>/) || html.match(/<style>[\s\S]*?<\/style>/) || [''])[0]
    .replace(/^<style>|<\/style>$/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const header = (html.match(/<header class="top"[\s\S]*?<\/header>/) || [''])[0];
  const accounts = extractAccounts(html);
  if (!accounts.length) throw new Error('No <section class="acct"> blocks found in content/process-maps/index.html');
  return { style, header, accounts };
}

let cache = null;
function content() {
  const stat = fs.statSync(MAPS_FILE);
  if (!cache || cache.mtime !== stat.mtimeMs) {
    cache = { mtime: stat.mtimeMs, ...parseContent(fs.readFileSync(MAPS_FILE, 'utf8')) };
  }
  return cache;
}

// Exec pages are served whole from /api/page/<id> to signed-in exec users and shown
// in a frame. A missing file is not an error: the page shows as "not published yet".
const pageCache = new Map();
function page(id) {
  const file = path.join(CONTENT_DIR, id, 'index.html');
  let stat;
  try { stat = fs.statSync(file); } catch { pageCache.delete(id); return null; }
  const hit = pageCache.get(id);
  if (hit && hit.mtime === stat.mtimeMs) return hit.html;
  const html = fs.readFileSync(file, 'utf8');
  pageCache.set(id, { mtime: stat.mtimeMs, html });
  return html;
}

// ---------------------------------------------------------------------------
// Settings

const norm = (s) => String(s || '').normalize('NFC').trim().toUpperCase(); // passwords are not case-sensitive

function users() {
  const value = process.env.ITG_PASSWORDS;
  if (!value) throw new ConfigError('ITG_PASSWORDS is not set for this environment');
  let raw;
  try {
    raw = JSON.parse(value);
  } catch {
    throw new ConfigError('ITG_PASSWORDS is set but is not valid JSON (check for smart quotes or a missing brace)');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('ITG_PASSWORDS must be a JSON object of users');
  return Object.entries(raw).map(([name, u]) => {
    const pw = norm(u && u.password);
    if (pw.length < MIN_PASSWORD_LENGTH) throw new ConfigError(`Password for "${name}" is shorter than ${MIN_PASSWORD_LENGTH} characters`);
    return { name, password: pw, accounts: u.accounts, exec: u.exec === true, admin: u.admin === true };
  });
}

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (!s) throw new ConfigError('SESSION_SECRET is not set for this environment');
  if (s.length < 32) throw new ConfigError(`SESSION_SECRET is only ${s.length} characters; it needs at least 32`);
  return s;
}

// ---------------------------------------------------------------------------
// Sessions: signed cookie {u: user, t: password tag, e: expiry}.
// Changing a user's password (or the secret) ends their sessions.

const b64u = (b) => Buffer.from(b).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', secret()).update(data).digest();
const pwTag = (u) => b64u(hmac('pw:' + u.name + ':' + u.password).subarray(0, 12));

function makeToken(user) {
  const body = b64u(JSON.stringify({ u: user.name, t: pwTag(user), e: Date.now() + SESSION_HOURS * 3600e3 }));
  return body + '.' + b64u(hmac(body));
}

function readToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const want = hmac(body);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!p || p.e < Date.now()) return null;
  const user = users().find((u) => u.name === p.u);
  return user && pwTag(user) === p.t ? user : null;
}

function cookieValue(header) {
  const m = String(header || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? m[1] : null;
}

const setCookie = (v) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

// ---------------------------------------------------------------------------
// Password check: compare against every user in constant time

function findUser(password) {
  const given = crypto.createHash('sha256').update(norm(password)).digest();
  let match = null;
  for (const u of users()) {
    const want = crypto.createHash('sha256').update(u.password).digest();
    if (crypto.timingSafeEqual(given, want) && !match) match = u;
  }
  return match;
}

function payloadFor(user) {
  const c = content();
  const allowed = user.accounts === 'all' ? c.accounts : c.accounts.filter((a) => (user.accounts || []).includes(a.id));
  const out = {
    style: c.style,
    header: c.header,
    accounts: allowed.map(({ id, domId, label, html }) => ({ id, domId, label, html })),
  };
  if (user.admin) out.admin = true;
  if (user.exec) {
    out.pages = PAGES.map((p) => (p.maps ? { id: p.id, title: p.title, maps: true } : { id: p.id, title: p.title, ready: page(p.id) != null }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rate limiting

const ipFails = new Map();
let globalFails = [];

function prune(list, windowMs, now) {
  return list.filter((t) => now - t < windowMs);
}
function limited(ip, now = Date.now()) {
  globalFails = prune(globalFails, GLOBAL_WINDOW_MS, now);
  const mine = prune(ipFails.get(ip) || [], PER_IP_WINDOW_MS, now);
  ipFails.set(ip, mine);
  if (mine.length >= PER_IP_FAILURES) return Math.ceil((PER_IP_WINDOW_MS - (now - mine[0])) / 60e3);
  if (globalFails.length >= GLOBAL_FAILURES) return 1;
  return 0;
}
function recordFailure(ip, now = Date.now()) {
  globalFails.push(now);
  ipFails.set(ip, [...(ipFails.get(ip) || []), now]);
  if (ipFails.size > 10000) ipFails.clear();
}

const clientIp = (h) =>
  String(h['x-forwarded-for'] || h['x-client-ip'] || '').split(',')[0].trim().replace(/:\d+$/, '') || 'unknown';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Setup problems are reported by name (never with values) so they can be fixed from the browser.
class ConfigError extends Error {}
function serverError(e) {
  console.error(e);
  return json(500, e instanceof ConfigError ? { error: 'config', detail: e.message } : { error: 'server' });
}

const json = (status, body, extraHeaders = {}) => ({
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders },
  body: JSON.stringify(body),
});

// ---------------------------------------------------------------------------
// Handlers. `headers` is a plain lower-case object; return {status, headers, body}.

async function login({ headers, body }) {
  try {
    const ip = clientIp(headers);
    const wait = limited(ip);
    if (wait) {
      await activity.record('blocked', { ip, headers });
      return json(429, { error: 'too-many', minutes: wait });
    }
    let password = '';
    try { password = JSON.parse(body || '{}').password || ''; } catch {}
    const user = findUser(password);
    if (!user) {
      recordFailure(ip);
      await Promise.all([sleep(FAILURE_DELAY_MS), activity.record('failed', { ip, headers })]);
      return json(401, { error: 'bad-password' });
    }
    const payload = payloadFor(user);
    await activity.record('sign-in', { user, ip, headers });
    return json(200, payload, { 'Set-Cookie': setCookie(makeToken(user)) });
  } catch (e) {
    return serverError(e);
  }
}

async function session({ headers }) {
  try {
    const user = readToken(cookieValue(headers.cookie));
    if (!user) return json(401, { error: 'signed-out' }, { 'Set-Cookie': clearCookie() });
    const payload = payloadFor(user);
    await activity.record('returned', { user, ip: clientIp(headers), headers });
    return json(200, payload);
  } catch (e) {
    return serverError(e);
  }
}

// ---------------------------------------------------------------------------
// Exec pages. Each runs with its own scripts, in a sandbox: the browser gives it a
// throwaway origin, so it cannot read the session cookie, call the API or touch the
// site around it. It can only send the frame helper's messages (height, scroll).

const PAGE_CSP = [
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads',
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https:",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

// Added to every exec page: tells the site the page's height (so the frame fits and
// the window scrolls), scrolls the window for in-page links and scrollTo(), and opens
// other links in a new tab.
const FRAME_HELPER = `<script>/* added by the ITG site */(function(){
if(window.parent===window)return;
var P=window.parent,last=0;
function send(t,v){P.postMessage({itgPage:t,value:v},'*');}
function fit(){var d=document.documentElement,b=document.body,h=Math.ceil(Math.max(d.getBoundingClientRect().height,b?b.scrollHeight:0));if(h!==last){last=h;send('height',h);}}
if(window.ResizeObserver)new ResizeObserver(fit).observe(document.documentElement);else setInterval(fit,500);
window.addEventListener('load',fit);fit();
window.scrollTo=window.scroll=function(x,y){if(x&&typeof x==='object')y=x.top;send('scroll',Number(y)||0);};
window.addEventListener('click',function(e){
if(e.defaultPrevented)return;
var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;
var h=a.getAttribute('href')||'';
if(h.charAt(0)==='#'){var t=h.length>1&&document.getElementById(decodeURIComponent(h.slice(1)));if(t){e.preventDefault();send('scroll',t.getBoundingClientRect().top+window.pageYOffset);}return;}
if(!a.target){a.target='_blank';a.rel='noopener';}
});
})();</script>`;

function withHelper(html) {
  const i = html.toLowerCase().lastIndexOf('</body>');
  return i < 0 ? html + FRAME_HELPER : html.slice(0, i) + FRAME_HELPER + html.slice(i);
}

async function pageView({ headers, params }) {
  try {
    const user = readToken(cookieValue(headers.cookie));
    const def = PAGES.find((p) => !p.maps && p.id === (params && params.id));
    if (!user || !user.exec) return text(401, 'Signed out. Reload the site and sign in.');
    if (!def) return text(404, 'No such page.');
    const html = page(def.id);
    if (html == null) return text(404, 'Not published yet.');
    return {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': PAGE_CSP,
        'X-Frame-Options': 'SAMEORIGIN',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      },
      body: withHelper(html),
    };
  } catch (e) {
    console.error(e);
    return text(500, 'Something went wrong.');
  }
}

const text = (status, body) => ({
  status,
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  body,
});

async function logout({ headers }) {
  try {
    const user = readToken(cookieValue(headers.cookie));
    if (user) await activity.record('sign-out', { user, ip: clientIp(headers), headers });
  } catch (e) {
    console.error(e);
  }
  return json(200, { ok: true }, { 'Set-Cookie': clearCookie() });
}

// Activity log, for admin users only.
async function activityView({ headers, query }) {
  try {
    const user = readToken(cookieValue(headers.cookie));
    if (!user) return json(401, { error: 'signed-out' });
    if (!user.admin) return json(403, { error: 'forbidden' });
    const result = await activity.list(query && query.days);
    const all = users();
    result.users = all.filter((u) => !u.admin).map((u) => u.name);
    result.admins = all.filter((u) => u.admin).map((u) => u.name);
    return json(200, result);
  } catch (e) {
    return serverError(e);
  }
}

module.exports = { login, session, logout, pageView, activityView, parseContent, _test: { ipFails, reset: () => { ipFails.clear(); globalFails = []; } } };
