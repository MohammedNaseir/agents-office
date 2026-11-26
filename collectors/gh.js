'use strict';
// Read-only GitHub access for the collectors. Every call is an explicit GET through `gh api`;
// OFFICE_GH_BIN points to another executable (tests use a fake). There is no way to pass another method from here, and agents never get this module or a token.
const { execFileSync } = require('child_process');

function get(endpoint, params = {}) {
  if (!/^[A-Za-z0-9_.\-\/]+$/.test(endpoint)) throw new Error(`bad endpoint: ${endpoint}`);
  const query = new URLSearchParams(params).toString();
  let out;
  try {
    out = execFileSync(process.env.OFFICE_GH_BIN || 'gh', ['api', '--method', 'GET', query ? `${endpoint}?${query}` : endpoint], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    });
  } catch (err) {
    // Said in the owner's words: these are the first things a new office runs into.
    if (err.code === 'ENOENT') throw new Error('GitHub CLI غير مثبّت على هذا الجهاز (الأمر gh غير موجود). ثبّته ثم شغّل: gh auth login');
    if (/gh auth login|not logged in|authentication/i.test(String(err.stderr || ''))) throw new Error('GitHub CLI غير مسجّل الدخول. شغّل: gh auth login');
    throw err;
  }
  return JSON.parse(out);
}

// Same, for endpoints that may legitimately be empty or missing (empty repo, Actions off).
function tryGet(endpoint, params, fallback) {
  try {
    return get(endpoint, params);
  } catch {
    return fallback;
  }
}

module.exports = { get, tryGet };
