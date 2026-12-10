#!/usr/bin/env node
// Prints fresh values for the two Azure settings. Run once, or when rotating passwords:
//   node tools/new-passwords.mjs
// Paste the output into: Azure portal → Static Web App → Settings → Environment variables.
import { randomInt, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parseContent } = createRequire(import.meta.url)('../api/src/core.js');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const pw = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const { accounts } = parseContent(readFileSync(new URL('../content/index.html', import.meta.url), 'utf8'));
const users = { Singulier: { password: pw(), accounts: 'all' } };
for (const a of accounts) users[a.label] = { password: pw(), accounts: [a.id] };

console.log('ITG_PASSWORDS\n' + JSON.stringify(users) + '\n');
console.log('SESSION_SECRET\n' + randomBytes(32).toString('base64url') + '\n');
console.log('Passwords to hand out:');
for (const [name, u] of Object.entries(users)) console.log(`  ${name.padEnd(12)} ${u.password}`);
