// Activity log: who signed in, when, from where and on what device.
//
// Settings (Azure Static Web App → Environment variables):
//   ACTIVITY_STORAGE         connection string of an Azure Storage account (Table storage).
//                            Without it nothing is recorded and the Activity page says so.
//   IPINFO_TOKEN             optional. Token from ipinfo.io to turn IP addresses into places.
//                            The free "Lite" plan gives country and network; city and region
//                            need IPinfo's legacy free plan or a paid one. Without a token,
//                            only the IP address is stored.
//   ACTIVITY_RETENTION_DAYS  optional, default 365. Older entries are deleted.
//
// For local preview, ACTIVITY_FILE=<path> stores entries in a JSON-lines file instead.

'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const TABLE = 'itgactivity';
const MAX_ITEMS = 5000;
const GEO_TIMEOUT_MS = 1500;
const RETURN_THROTTLE_MS = 30 * 60e3; // one "returned" entry per person and IP per 30 minutes

const retentionDays = () => Math.max(1, Number(process.env.ACTIVITY_RETENTION_DAYS) || 365);

// ---------------------------------------------------------------------------
// Stores

const REV = 9999999999999;
const rowKey = (ts) => String(REV - ts).padStart(13, '0') + '-' + crypto.randomBytes(4).toString('hex');
const month = (ts) => new Date(ts).toISOString().slice(0, 7);

function tableStore(conn) {
  const { TableClient } = require('@azure/data-tables');
  const client = TableClient.fromConnectionString(conn, TABLE, { allowInsecureConnection: /UseDevelopmentStorage|127\.0\.0\.1|localhost/.test(conn) });
  let ready = null;
  const init = () => (ready ||= client.createTable().catch((e) => { ready = null; throw e; }));

  return {
    async add(entry) {
      await init();
      const { client: clientInfo, ...flat } = entry;
      await client.createEntity({
        partitionKey: month(entry.time),
        rowKey: rowKey(entry.time),
        ...flat,
        time: new Date(entry.time).toISOString(),
        client: JSON.stringify(clientInfo || {}),
      });
    },
    async list(fromTs) {
      await init();
      const out = [];
      const upper = String(REV - fromTs).padStart(13, '0') + '~';
      for (let m = new Date(); out.length < MAX_ITEMS; m.setUTCMonth(m.getUTCMonth() - 1)) {
        const pk = m.toISOString().slice(0, 7);
        if (pk < month(fromTs)) break;
        const q = client.listEntities({ queryOptions: { filter: `PartitionKey eq '${pk}' and RowKey lt '${upper}'` } });
        for await (const e of q) {
          out.push(fromEntity(e));
          if (out.length >= MAX_ITEMS) break;
        }
        m.setUTCDate(1);
      }
      return out;
    },
    async prune(cutoffTs) {
      await init();
      const cutoffKey = String(REV - cutoffTs).padStart(13, '0');
      const filter = `PartitionKey lt '${month(cutoffTs)}' or (PartitionKey eq '${month(cutoffTs)}' and RowKey gt '${cutoffKey}')`;
      let n = 0;
      for await (const e of client.listEntities({ queryOptions: { filter, select: ['PartitionKey', 'RowKey'] } })) {
        await client.deleteEntity(e.partitionKey, e.rowKey);
        if (++n >= 1000) break;
      }
      return n;
    },
  };
}

function fromEntity(e) {
  const { partitionKey, rowKey: rk, etag, timestamp, client: c, ...rest } = e;
  let clientInfo = {};
  try { clientInfo = JSON.parse(c || '{}'); } catch {}
  return { id: rk, ...rest, client: clientInfo };
}

function fileStore(file) {
  const read = () => {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch { return []; }
  };
  return {
    async add(entry) {
      fs.appendFileSync(file, JSON.stringify({ id: rowKey(entry.time), ...entry, time: new Date(entry.time).toISOString() }) + '\n');
    },
    async list(fromTs) {
      return read().filter((e) => Date.parse(e.time) >= fromTs).sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, MAX_ITEMS);
    },
    async prune(cutoffTs) {
      const all = read();
      const keep = all.filter((e) => Date.parse(e.time) >= cutoffTs);
      if (keep.length !== all.length) fs.writeFileSync(file, keep.map((e) => JSON.stringify(e) + '\n').join(''));
      return all.length - keep.length;
    },
  };
}

let store, storeKey;
function getStore() {
  const key = (process.env.ACTIVITY_STORAGE || '') + '|' + (process.env.ACTIVITY_FILE || '');
  if (key !== storeKey) {
    storeKey = key;
    store = process.env.ACTIVITY_STORAGE ? tableStore(process.env.ACTIVITY_STORAGE)
      : process.env.ACTIVITY_FILE ? fileStore(process.env.ACTIVITY_FILE)
      : null;
  }
  return store;
}

// ---------------------------------------------------------------------------
// IP → place (IPinfo). Cached per IP for a day.

const geoCache = new Map();
const isPrivate = (ip) => !ip || ip === 'unknown' || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd]|fe80:)/i.test(ip);

async function fetchJson(url, deadline) {
  const wait = deadline - Date.now();
  if (wait <= 50) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), wait);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}

async function locate(ip) {
  const token = process.env.IPINFO_TOKEN;
  if (!token || isPrivate(ip)) return {};
  const hit = geoCache.get(ip);
  if (hit && Date.now() - hit.at < 864e5) return hit.geo;

  let geo = {};
  const deadline = Date.now() + GEO_TIMEOUT_MS; // both lookups together never hold up a sign-in longer than this
  // Full API first (legacy free and paid plans include city and region)...
  const full = await fetchJson(`https://ipinfo.io/${encodeURIComponent(ip)}/json?token=${encodeURIComponent(token)}`, deadline);
  if (full && (full.country || full.city)) {
    geo = {
      city: full.city || '', region: full.region || '', countryCode: full.country || '',
      network: (full.org || '').replace(/^AS\d+\s*/, ''), asn: ((full.org || '').match(/^AS\d+/) || [''])[0],
      ipTimezone: full.timezone || '', hostname: full.hostname || '',
    };
    if (full.privacy) geo.privacy = Object.keys(full.privacy).filter((k) => full.privacy[k] === true && k !== 'service').join(', ');
  } else {
    // ...then the free Lite API (country and network only).
    const lite = await fetchJson(`https://api.ipinfo.io/lite/${encodeURIComponent(ip)}?token=${encodeURIComponent(token)}`, deadline);
    if (lite) geo = { country: lite.country || '', countryCode: lite.country_code || '', network: lite.as_name || '', asn: lite.asn || '' };
  }
  if (geo.countryCode && !geo.country) geo.country = countryName(geo.countryCode);
  if (geoCache.size > 5000) geoCache.clear();
  if (Object.keys(geo).length) geoCache.set(ip, { at: Date.now(), geo }); // retry next time if the lookup failed
  return geo;
}

function countryName(code) {
  try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code) || code; } catch { return code; }
}

// ---------------------------------------------------------------------------
// Browser and device

function describeAgent(ua, hints, c) {
  ua = ua || '';
  let browser = '', os = '';
  const v = (re) => (ua.match(re) || [])[1] || '';
  if (/Edg(e|A|iOS)?\//.test(ua)) browser = 'Edge ' + v(/Edg(?:e|A|iOS)?\/(\d+)/);
  else if (/OPR\//.test(ua)) browser = 'Opera ' + v(/OPR\/(\d+)/);
  else if (/SamsungBrowser\//.test(ua)) browser = 'Samsung Internet ' + v(/SamsungBrowser\/(\d+)/);
  else if (/CriOS\//.test(ua)) browser = 'Chrome ' + v(/CriOS\/(\d+)/);
  else if (/FxiOS\//.test(ua)) browser = 'Firefox ' + v(/FxiOS\/(\d+)/);
  else if (/Firefox\//.test(ua)) browser = 'Firefox ' + v(/Firefox\/(\d+)/);
  else if (/Chrome\//.test(ua)) browser = 'Chrome ' + v(/Chrome\/(\d+)/);
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = 'Safari ' + v(/Version\/(\d+(?:\.\d+)?)/);

  if (/iPhone/.test(ua)) os = 'iOS ' + v(/OS (\d+[_\d]*)/).replace(/_/g, '.');
  else if (/iPad/.test(ua)) os = 'iPadOS ' + v(/OS (\d+[_\d]*)/).replace(/_/g, '.');
  else if (/Android/.test(ua)) os = 'Android ' + v(/Android (\d+(?:\.\d+)?)/);
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
  else if (/Windows NT/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  // Client hints are more precise where the browser offers them (Chrome, Edge).
  const platform = c.platform || (hints['sec-ch-ua-platform'] || '').replace(/"/g, '');
  if (platform === 'Windows' && c.platformVersion) os = parseInt(c.platformVersion, 10) >= 13 ? 'Windows 11' : 'Windows 10';
  else if (platform === 'macOS' && c.platformVersion) os = 'macOS ' + c.platformVersion.split('.').slice(0, 2).join('.');

  const mobile = c.mobile === true || hints['sec-ch-ua-mobile'] === '?1' || /Mobi|iPhone/.test(ua);
  const tablet = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobi/.test(ua)) || (os === 'macOS' && c.touchPoints > 1);
  const device = (tablet ? 'Tablet' : mobile ? 'Phone' : 'Computer') + (c.model ? ' · ' + c.model : '');
  return { browser: browser.trim() || 'Unknown browser', os: os.trim() || 'Unknown OS', device };
}

// What the page sends about the browser (see public/app.js). Only these keys are kept.
const CLIENT_KEYS = {
  tz: 'string', langs: 'string', screen: 'string', viewport: 'string', dpr: 'number', colourDepth: 'number',
  platform: 'string', platformVersion: 'string', model: 'string', mobile: 'boolean', touchPoints: 'number',
  cores: 'number', memoryGb: 'number', connection: 'string', colourScheme: 'string', cookies: 'boolean',
  doNotTrack: 'boolean', referrer: 'string',
};
function cleanClient(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, t] of Object.entries(CLIENT_KEYS)) {
    const val = raw[k];
    if (typeof val !== t) continue;
    if (t === 'string') { const s = val.slice(0, 120).trim(); if (s) out[k] = s; }
    else if (t === 'number') { if (isFinite(val)) out[k] = Math.round(val * 100) / 100; }
    else out[k] = val;
  }
  return out;
}
function clientFromHeader(value) {
  if (!value || value.length > 4000) return {};
  try { return cleanClient(JSON.parse(Buffer.from(value, 'base64').toString('utf8'))); } catch { return {}; }
}

// ---------------------------------------------------------------------------
// Recording

const lastReturn = new Map();

// event: 'sign-in' | 'returned' | 'sign-out' | 'failed' | 'blocked'
async function record(event, { user, ip, headers }) {
  const s = getStore();
  if (!s) return;
  try {
    const now = Date.now();
    if (event === 'returned') {
      const key = (user && user.name) + '|' + ip;
      if (now - (lastReturn.get(key) || 0) < RETURN_THROTTLE_MS) return;
      lastReturn.set(key, now);
      if (lastReturn.size > 10000) lastReturn.clear();
    }
    const c = clientFromHeader(headers['x-itg-client']);
    const agent = describeAgent(headers['user-agent'], headers, c);
    const geo = await locate(ip);
    await s.add({
      time: now,
      event,
      user: user ? user.name : '',
      admin: !!(user && user.admin),
      ip,
      ...geo,
      ...agent,
      userAgent: String(headers['user-agent'] || '').slice(0, 400),
      acceptLanguage: String(headers['accept-language'] || '').slice(0, 120),
      client: c,
    });
  } catch (e) {
    console.error('Activity log failed:', e && e.message);
  }
}

// ---------------------------------------------------------------------------
// Reading (admins only; checked by the caller)

let lastPrune = 0;
async function list(days) {
  const s = getStore();
  if (!s) return { configured: false };
  const keep = retentionDays();
  const now = Date.now();
  if (now - lastPrune > 12 * 3600e3) {
    lastPrune = now;
    try { await s.prune(now - keep * 864e5); } catch (e) { console.error('Activity prune failed:', e && e.message); }
  }
  const span = Math.min(Math.max(1, Number(days) || keep), keep);
  const items = await s.list(now - span * 864e5);
  return { configured: true, geo: !!process.env.IPINFO_TOKEN, retentionDays: keep, days: span, truncated: items.length >= MAX_ITEMS, items };
}

module.exports = { record, list, describeAgent, cleanClient, _test: { locate, isPrivate, reset: () => { lastReturn.clear(); geoCache.clear(); lastPrune = 0; } } };
