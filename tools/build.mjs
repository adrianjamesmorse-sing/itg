#!/usr/bin/env node
// Builds the encrypted site in dist/ from the plaintext page in src/index.html.
//
//   node tools/build.mjs --init   create secrets/passwords.json with fresh random passwords
//   node tools/build.mjs          build dist/ from src/index.html + secrets/passwords.json
//
// How the encryption works
// - Each account section is encrypted with its own random 256-bit AES-GCM key.
// - Each password gets a "key slot": the list of account keys it may open, encrypted
//   with a key derived from the password (PBKDF2-SHA256, 600,000 iterations).
// - The browser derives the key from what is typed, and tries it against every slot.
//   Only the slot made for that password decrypts, so a vendor gets only their account
//   key(s); the Singulier password's slot holds every key.
// - Account names, content and the password-to-account mapping are all inside the
//   ciphertext. Nothing about an account is readable without a valid password.

import { readFile, writeFile, mkdir, cp, rm, access } from 'node:fs/promises';
import { webcrypto as crypto, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src', 'index.html');
const SECRETS = path.join(ROOT, 'secrets', 'passwords.json');
const WEB = path.join(ROOT, 'web');
const DIST = path.join(ROOT, 'dist');

const KDF_ITERATIONS = 600_000; // OWASP 2023 guidance for PBKDF2-HMAC-SHA256
const MIN_PASSWORD_LENGTH = 14;

const subtle = crypto.subtle;
const enc = new TextEncoder();
const b64 = (buf) => Buffer.from(buf).toString('base64');
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Parse the source page

function extractAccounts(html) {
  // Walk <section> open/close tags and capture each top-level section.acct.
  const re = /<section\b[^>]*>|<\/section>/g;
  const accounts = [];
  let depth = 0;
  let current = null;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    if (tag.startsWith('</')) {
      depth--;
      if (current && depth === current.depth) {
        current.end = m.index + tag.length;
        accounts.push(current);
        current = null;
      }
    } else {
      if (!current && /\bclass="acct\b/.test(tag)) {
        const id = (tag.match(/\bid="([^"]+)"/) || [])[1];
        const label = (tag.match(/\baria-label="([^"]+)"/) || [])[1];
        if (!id || !label) fail(`Account section without id/aria-label: ${tag}`);
        current = { id: id.replace(/^acct-/, ''), domId: id, label, start: m.index, depth };
      }
      depth++;
    }
  }
  if (!accounts.length) fail('No <section class="acct"> blocks found in src/index.html');
  return accounts.map((a) => ({
    ...a,
    // Normalise visibility: the app decides which account is shown.
    html: html
      .slice(a.start, a.end)
      .replace(/^<section class="acct on"/, '<section class="acct"')
      .replace(/^(<section\b[^>]*?)\s+hidden=""/, '$1'),
  }));
}

function extractShell(html) {
  const style = (html.match(/<style>\n:root\{[\s\S]*?<\/style>/) || [])[0];
  if (!style) fail('Could not find the page <style> block in src/index.html');
  const header = (html.match(/<header class="top"[\s\S]*?<\/header>/) || [])[0];
  if (!header) fail('Could not find <header class="top"> in src/index.html');
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || 'ITG';
  return {
    // CSS comments can name accounts ("Costa artwork"), so strip them.
    style: style.replace(/\/\*[\s\S]*?\*\//g, ''),
    header,
    title,
  };
}

// ---------------------------------------------------------------------------
// Passwords

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no i, l, o, 0, 1
function newPassword() {
  // 4 groups of 5 from a 31-char alphabet ≈ 99 bits of entropy. Easy to read out.
  return Array.from({ length: 4 }, () =>
    Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''),
  ).join('-');
}

async function init() {
  try {
    await access(SECRETS);
    fail(`${path.relative(ROOT, SECRETS)} already exists. Delete it first if you really want new passwords.`);
  } catch {}
  const accounts = extractAccounts(await readFile(SRC, 'utf8'));
  const users = [
    { name: 'Singulier', password: newPassword(), accounts: 'all' },
    ...accounts.map((a) => ({ name: a.label, password: newPassword(), accounts: [a.id] })),
  ];
  await mkdir(path.dirname(SECRETS), { recursive: true });
  await writeFile(SECRETS, JSON.stringify({ users }, null, 2) + '\n', { mode: 0o600 });
  console.log(`Created ${path.relative(ROOT, SECRETS)} (git-ignored). Passwords:\n`);
  for (const u of users) console.log(`  ${u.name.padEnd(14)} ${u.password}`);
  console.log('\nShare each one over a separate channel from the link. Then run: node tools/build.mjs');
}

async function loadUsers(accountIds) {
  let raw;
  try {
    raw = JSON.parse(await readFile(SECRETS, 'utf8'));
  } catch (e) {
    fail(`Cannot read ${path.relative(ROOT, SECRETS)} (${e.code || e.message}). Run: node tools/build.mjs --init`);
  }
  const users = raw.users || [];
  if (!users.length) fail('No users in secrets/passwords.json');
  const seen = new Set();
  for (const u of users) {
    const pw = (u.password || '').normalize('NFC');
    if (pw.length < MIN_PASSWORD_LENGTH)
      fail(`Password for "${u.name}" is shorter than ${MIN_PASSWORD_LENGTH} characters. The encrypted file is public, so short passwords can be guessed offline.`);
    if (seen.has(pw)) fail(`Two users share the same password ("${u.name}")`);
    seen.add(pw);
    if (u.accounts === 'all') u.accounts = [...accountIds];
    if (!Array.isArray(u.accounts) || !u.accounts.length) fail(`"${u.name}" has no accounts`);
    for (const id of u.accounts)
      if (!accountIds.includes(id)) fail(`"${u.name}" lists unknown account "${id}". Known: ${accountIds.join(', ')}`);
    u.password = pw;
  }
  return users;
}

// ---------------------------------------------------------------------------
// Crypto

async function aesEncrypt(key, plaintext) {
  const iv = rand(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
  return { iv: b64(iv), ct: b64(ct) };
}

async function passwordKey(password, salt) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Build

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

async function build() {
  const source = await readFile(SRC, 'utf8');
  const accounts = extractAccounts(source);
  const shell = extractShell(source);
  const users = await loadUsers(accounts.map((a) => a.id));

  // One random key per account.
  const keys = {};
  const vaultAccounts = [];
  for (const a of shuffle([...accounts])) {
    const raw = rand(32);
    const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    keys[a.id] = b64(raw);
    vaultAccounts.push(await aesEncrypt(key, JSON.stringify({ id: a.id, domId: a.domId, label: a.label, html: a.html })));
  }
  // Order of accounts as they appear in the source (for the picker), stored in the slots.
  const order = accounts.map((a) => a.id);

  // One key slot per password. A single site-wide salt means the browser runs PBKDF2 once.
  const salt = rand(16);
  const slots = [];
  for (const u of users) {
    const kek = await passwordKey(u.password, salt);
    const grant = order.filter((id) => u.accounts.includes(id)).map((id) => ({ id, key: keys[id] }));
    slots.push(await aesEncrypt(kek, JSON.stringify({ v: 1, accounts: grant })));
  }

  const buildId = b64(rand(9));
  const vault = {
    v: 1,
    build: buildId,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: KDF_ITERATIONS, salt: b64(salt) },
    slots: shuffle(slots),
    // Account blobs are matched to keys by trial decryption, so no ids are stored in clear.
    accounts: vaultAccounts.map(({ iv, ct }) => ({ iv, ct })),
  };

  const template = await readFile(path.join(WEB, 'index.template.html'), 'utf8');
  const page = template
    .replace('{{TITLE}}', () => esc(shell.title))
    .replace('{{PAGE_STYLE}}', () => shell.style)
    .replace('{{HEADER}}', () => shell.header)
    .replace('{{VAULT}}', () => JSON.stringify(vault).replace(/</g, '\\u003c'));

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });
  for (const f of ['app.js', 'app.css', 'staticwebapp.config.json', 'fonts', 'assets'])
    await cp(path.join(WEB, f), path.join(DIST, f), { recursive: true });
  await writeFile(path.join(DIST, 'index.html'), page);

  // Safety net: no account label or snippet of content may appear in clear.
  const out = page + (await readFile(path.join(DIST, 'app.js'), 'utf8'));
  for (const a of accounts) {
    if (out.includes(a.label)) fail(`Leak check failed: "${a.label}" appears in clear in dist/. Not publishing.`);
    const probe = a.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (probe && out.includes(probe)) fail(`Leak check failed: content of "${a.label}" appears in clear.`);
  }
  for (const u of users)
    if (out.includes(u.password)) fail(`Leak check failed: a password appears in dist/.`);

  console.log(`Built dist/ (build ${buildId})`);
  console.log(`  ${accounts.length} accounts: ${accounts.map((a) => a.label).join(', ')}`);
  for (const u of users) console.log(`  ${u.name.padEnd(14)} → ${u.accounts.length === accounts.length ? 'all accounts' : u.accounts.join(', ')}`);
}

if (process.argv.includes('--init')) await init();
else await build();
