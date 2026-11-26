'use strict';
// Terminal language: the AUTO rule, the overrides, and the dictionary. node test/i18n-test.js
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { autoLang, decide, t, isYes, saveLang, dotenvLang } = require('../bin/i18n');
const messages = require('../bin/messages');

let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n    ${e.message}`); } };
const linux = () => 'Linux version 6.1.0 (builder) #1 SMP';
const wsl = () => 'Linux version 5.15.0-microsoft-standard-WSL2 (root@x) #1 SMP';
const auto = (env, o = {}) => autoLang({ env, readProc: o.proc || linux, isTTY: o.tty !== false });
const ARABIC = /[؀-ۿ]/;

test('AUTO: an ordinary terminal is Arabic', () => assert.strictEqual(auto({ TERM: 'xterm-256color' }), 'ar'));
test('AUTO: WSL by /proc/version is English', () => assert.strictEqual(auto({ TERM: 'xterm' }, { proc: wsl }), 'en'));
test('AUTO: WSL by WSL_DISTRO_NAME is English', () => assert.strictEqual(auto({ TERM: 'xterm', WSL_DISTRO_NAME: 'Ubuntu' }), 'en'));
test('AUTO: Windows Terminal (WT_SESSION) is English', () => assert.strictEqual(auto({ TERM: 'xterm', WT_SESSION: 'x' }), 'en'));
test('AUTO: TERM=linux is English', () => assert.strictEqual(auto({ TERM: 'linux' }), 'en'));
test('AUTO: TERM=dumb is English', () => assert.strictEqual(auto({ TERM: 'dumb' }), 'en'));
test('AUTO: TERM unset is English', () => assert.strictEqual(auto({}), 'en'));
test('AUTO: not a TTY is English', () => assert.strictEqual(auto({ TERM: 'xterm' }, { tty: false }), 'en'));
test('AUTO: no /proc (macOS) does not break', () => assert.strictEqual(autoLang({ env: { TERM: 'xterm' }, readProc: () => { throw new Error('ENOENT'); }, isTTY: true }), 'ar'));

test('OFFICE_LANG overrides everything', () => {
  assert.deepStrictEqual(decide({ env: { OFFICE_LANG: 'ar', WT_SESSION: 'x', TERM: 'dumb' }, readProc: wsl, isTTY: false, dotenv: 'en' }), { lang: 'ar', how: 'env' });
  assert.deepStrictEqual(decide({ env: { OFFICE_LANG: 'en', TERM: 'xterm' }, readProc: linux, isTTY: true, dotenv: 'ar' }), { lang: 'en', how: 'env' });
});
test('an invalid OFFICE_LANG is ignored', () => assert.strictEqual(decide({ env: { OFFICE_LANG: 'fr', TERM: 'xterm' }, readProc: linux, isTTY: true, dotenv: '' }).how, 'auto'));
test('the .env value is used before AUTO', () => {
  assert.deepStrictEqual(decide({ env: { TERM: 'xterm' }, readProc: wsl, isTTY: true, dotenv: 'ar' }), { lang: 'ar', how: 'file' });
  assert.deepStrictEqual(decide({ env: { TERM: 'xterm' }, readProc: linux, isTTY: false, dotenv: 'en' }), { lang: 'en', how: 'file' });
});
test('no value anywhere falls to AUTO', () => assert.deepStrictEqual(decide({ env: { TERM: 'xterm' }, readProc: linux, isTTY: true, dotenv: '' }), { lang: 'ar', how: 'auto' }));

test('.env is read and saved (create, update, auto removes)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-'));
  const file = path.join(dir, '.env');
  saveLang('auto', file); assert.ok(!fs.existsSync(file));
  saveLang('en', file); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'OFFICE_LANG=en\n'); assert.strictEqual(dotenvLang(file), 'en');
  fs.writeFileSync(file, '# note\nOFFICE_PORT=4800\nOFFICE_LANG=en\n');
  saveLang('ar', file); assert.strictEqual(fs.readFileSync(file, 'utf8'), '# note\nOFFICE_PORT=4800\nOFFICE_LANG=ar\n');
  saveLang('auto', file); assert.strictEqual(fs.readFileSync(file, 'utf8'), '# note\nOFFICE_PORT=4800\n');
  fs.rmSync(dir, { recursive: true });
});

test('t fills {placeholders} in both languages', () => {
  assert.strictEqual(t('o.isRunning', { addr: 'http://x' }, 'en'), 'The office is running: http://x');
  assert.ok(t('o.isRunning', { addr: 'http://x' }, 'ar').endsWith('http://x'));
  assert.strictEqual(t('no.such.key'), 'no.such.key');
});
test('yes answers in both alphabets', () => {
  for (const a of ['y', 'Y', 'yes', 'YES', 'نعم', 'ن']) assert.ok(isYes(a), a);
  for (const a of ['n', 'no', 'لا', '']) assert.ok(!isYes(a), a);
});

const ph = (text) => (text.match(/\{(\w+)\}/g) || []).sort().join(',');
test('every key has a non-empty ar and en, no Arabic in en, same placeholders', () => {
  const bad = [];
  for (const [key, m] of Object.entries(messages)) {
    if (typeof m.ar !== 'string' || !m.ar.trim() || typeof m.en !== 'string' || !m.en.trim()) bad.push(`${key}: empty`);
    else {
      if (ARABIC.test(m.en)) bad.push(`${key}: Arabic letters in en`);
      if (ph(m.ar) !== ph(m.en)) bad.push(`${key}: placeholders differ (${ph(m.ar)} / ${ph(m.en)})`);
    }
  }
  assert.deepStrictEqual(bad, []);
});

// Keys used in the code (t('key' ...), t(`prefix.${x}`) as a prefix) exist in the dictionary.
test('no key used in the code is missing from the dictionary', () => {
  const dir = path.join(__dirname, '..', 'bin');
  const files = [path.join(dir, 'office'), ...fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'messages.js' && f !== 'i18n.js').map((f) => path.join(dir, f))];
  const missing = [];
  let used = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/\bt\(\s*(['`])([^'`]+)\1/g)) {
      const key = m[2];
      used++;
      if (key.includes('${')) { const prefix = key.split('${')[0]; if (!Object.keys(messages).some((k) => k.startsWith(prefix))) missing.push(`${path.basename(f)}: ${key}`); }
      else if (!messages[key]) missing.push(`${path.basename(f)}: ${key}`);
    }
    for (const m of text.matchAll(/\bt\(\s*\(await[^)]*\)\s*\?\s*'([^']+)'\s*:\s*'([^']+)'/g)) for (const key of [m[1], m[2]]) if (!messages[key]) missing.push(`${path.basename(f)}: ${key}`);
    for (const m of text.matchAll(/\bt\([^'`)]*\?\s*'([\w.]+)'\s*:\s*'([\w.]+)'/g)) for (const key of [m[1], m[2]]) if (!messages[key]) missing.push(`${path.basename(f)}: ${key}`);
  }
  assert.ok(used > 150, `only ${used} calls found`);
  assert.deepStrictEqual(missing, []);
});
test('every key of the dictionary is used in the code', () => {
  const dir = path.join(__dirname, '..', 'bin');
  const all = [path.join(dir, 'office'), ...fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'messages.js' && f !== 'i18n.js').map((f) => path.join(dir, f))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const unused = Object.keys(messages).filter((k) => !all.includes(`'${k}'`) && !all.includes(`${k.split('.').slice(0, -1).join('.')}.\${`));
  assert.deepStrictEqual(unused, []);
});

process.exit(failed ? 1 : 0);
