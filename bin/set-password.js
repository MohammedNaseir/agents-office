#!/usr/bin/env node
'use strict';
// Sets the office page password from the server (it can also be changed on the page itself:
// الإدارة › كلمة السر). Only a salted scrypt hash is stored, in state/auth.json; no restart needed.
//   node bin/set-password.js            asks for the password (not echoed)
//   node bin/set-password.js --generate makes a random one and writes it once to
//                                       INITIAL_PASSWORD.txt (mode 600): read it, then delete it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { P } = require('./lib');
const { t } = require('./i18n');

function store(password, initial) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  // A new secret signs out every open session.
  fs.writeFileSync(P.auth, JSON.stringify({ hash: `${salt.toString('hex')}:${hash.toString('hex')}`, secret: crypto.randomBytes(32).toString('hex'), initial }), { mode: 0o600 });
  fs.chmodSync(P.auth, 0o600);
}

module.exports = { store };

if (require.main === module) {
  if (process.argv.includes('--generate')) {
    const password = crypto.randomBytes(15).toString('base64url');
    store(password, true);
    const file = path.join(P.root, 'INITIAL_PASSWORD.txt');
    fs.writeFileSync(file, `${password}\n`, { mode: 0o600 });
    console.log(t('pw.written', { file }));
  } else {
    const PROMPT = t('pw.ask');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => { if (text.includes('\n') || text.startsWith(PROMPT)) rl.output.write(text.replace(/[^\n]*$/, (t) => (t.startsWith(PROMPT) ? t : ''))); };
    rl.question(PROMPT, (password) => {
      rl.close();
      process.stdout.write('\n');
      if (password.length < 12) {
        console.error(t('pw.short'));
        process.exit(1);
      }
      store(password, false);
      console.log(t('pw.saved'));
    });
  }
}
