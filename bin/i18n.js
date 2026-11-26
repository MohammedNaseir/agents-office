'use strict';
// Terminal language of the office: English or Arabic, chosen per run. Windows terminals (and WSL
// consoles) do not shape or reorder right-to-left text, so there the default is English.
// Order: the OFFICE_LANG variable, then OFFICE_LANG in .env (written by `office lang`), then AUTO.
const fs = require('fs');
const path = require('path');
const messages = require('./messages');

const ENV_FILE = path.join(__dirname, '..', '.env');
const valid = (v) => (v === 'ar' || v === 'en' ? v : '');

function dotenvLang(file = ENV_FILE) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*OFFICE_LANG\s*=\s*(.*?)\s*$/);
      if (m) return valid(m[1].replace(/^(['"])(.*)\1$/, '$2').toLowerCase());
    }
  } catch { /* no .env yet */ }
  return '';
}

// AUTO: English where Arabic is unlikely to display correctly, Arabic in an ordinary terminal.
function autoLang({ env = process.env, readProc = () => fs.readFileSync('/proc/version', 'utf8'), isTTY = Boolean(process.stdout.isTTY) } = {}) {
  let proc = '';
  try { proc = String(readProc()); } catch { /* no /proc: macOS */ }
  if (/microsoft/i.test(proc) || env.WSL_DISTRO_NAME) return 'en';
  if (env.WT_SESSION) return 'en';
  if (!env.TERM || env.TERM === 'linux' || env.TERM === 'dumb') return 'en';
  if (!isTTY) return 'en';
  return 'ar';
}

// { lang, how } with how = 'env' | 'file' | 'auto'
function decide(opts = {}) {
  const env = opts.env || process.env;
  const fromEnv = valid(env.OFFICE_LANG);
  if (fromEnv) return { lang: fromEnv, how: 'env' };
  const fromFile = opts.dotenv !== undefined ? valid(opts.dotenv) : dotenvLang(opts.file);
  if (fromFile) return { lang: fromFile, how: 'file' };
  return { lang: autoLang(opts), how: 'auto' };
}

let cached = null;
const current = () => (cached ||= decide());
const lang = () => current().lang;
const how = () => current().how;

// t('key', { name: value }): the text of the key in the current language, {name} filled in.
function t(key, vars = {}, language = lang()) {
  const m = messages[key];
  if (!m) return key;
  return m[language].replace(/\{(\w+)\}/g, (all, k) => (vars[k] !== undefined ? String(vars[k]) : all));
}

// Both alphabets are always accepted as answers.
const YES = ['y', 'yes', 'نعم', 'ن', 'اي', 'ايه', 'أي'];
const isYes = (answer) => YES.includes(String(answer).trim().toLowerCase());

// Saves the choice in .env: 'ar' or 'en' writes the OFFICE_LANG= line, 'auto' removes it.
function saveLang(value, file = ENV_FILE) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* created below */ }
  if (value === 'auto' && text === '') return;
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const rest = lines.filter((l) => !/^\s*OFFICE_LANG\s*=/.test(l));
  if (value !== 'auto') rest.push(`OFFICE_LANG=${value}`);
  fs.writeFileSync(file, rest.length ? `${rest.join('\n')}\n` : '', { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* not ours */ }
  cached = null;
}

module.exports = { lang, how, t, decide, autoLang, dotenvLang, isYes, saveLang, valid };
