#!/usr/bin/env node
// Passwords for the Azure settings.
//
// Add one person or group without changing anyone else's password:
//   node tools/new-passwords.mjs --one "Exec team" --exec
//   node tools/new-passwords.mjs --one "Costa" --accounts costa
//   --admin also gives the Activity page (sign-in log). Singulier only.
// Prints one entry to paste into the existing ITG_PASSWORDS value.
//
// Rotate everything (every existing password stops working):
//   node tools/new-passwords.mjs
//
// Paste the output into: Azure portal → Static Web App → Settings → Environment variables.
import { randomInt, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parseContent } = createRequire(import.meta.url)('../api/src/core.js');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const pw = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

if (flag('--one')) {
  const name = value('--one');
  if (!name || name.startsWith('--')) {
    console.error('Give a name: node tools/new-passwords.mjs --one "Exec team" --exec');
    process.exit(1);
  }
  const ids = value('--accounts');
  const entry = { password: pw(), accounts: ids ? ids.split(',').map((s) => s.trim()) : 'all' };
  if (flag('--exec')) entry.exec = true;
  if (flag('--admin')) entry.admin = true;
  console.log('Add this inside the braces of ITG_PASSWORDS (mind the comma before it):\n');
  console.log(`,${JSON.stringify(name)}:${JSON.stringify(entry)}\n`);
  console.log(`Password to hand out: ${name}  ${entry.password}`);
  process.exit(0);
}

const { accounts } = parseContent(readFileSync(new URL('../content/process-maps/index.html', import.meta.url), 'utf8'));
const users = {
  Singulier: { password: pw(), accounts: 'all', exec: true, admin: true },
  'Exec team': { password: pw(), accounts: 'all', exec: true },
};
for (const a of accounts) users[a.label] = { password: pw(), accounts: [a.id] };

console.log('ITG_PASSWORDS\n' + JSON.stringify(users) + '\n');
console.log('SESSION_SECRET\n' + randomBytes(32).toString('base64url') + '\n');
console.log('Passwords to hand out:');
for (const [name, u] of Object.entries(users)) console.log(`  ${name.padEnd(12)} ${u.password}`);
