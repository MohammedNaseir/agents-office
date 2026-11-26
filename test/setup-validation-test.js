'use strict';
// A bad answers file is refused with a clear message, a non-zero exit and nothing written.
// Runs `office setup --answers` in a throw-away copy of the kit (never in this checkout).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const kit = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-validation-'));
for (const d of ['bin', 'collectors', 'templates', 'config', 'web']) if (fs.existsSync(path.join(kit, d))) fs.cpSync(path.join(kit, d), path.join(tmp, d), { recursive: true });
fs.copyFileSync(path.join(kit, 'VERSION'), path.join(tmp, 'VERSION'));
fs.rmSync(path.join(tmp, 'config', 'office.json'), { force: true });

const good = { owner: 'Test Owner', timezone: 'UTC', plan: 'economy', password: 'correct horse battery staple', programming: false, team: false };
const cases = [
  ['unknown plan', { ...good, plan: 'Content & Social Media Management' }, ['economy', 'standard']],
  ['unknown engine', { ...good, engine: 'gpt' }, ['claude', 'codex', 'gemini']],
  ['placeholder repo', { ...good, programming: true, github: { user: 'x' }, projects: [{ name: 'P', repos: ['GITHUB_USERNAME/REPO_NAME'] }] }, ['"repos": []']],
  ['placeholder repo YOUR_', { ...good, programming: true, github: { user: 'x' }, projects: [{ name: 'P', repos: ['YOUR_ORG/app'] }] }, ['"repos": []']],
  ['missing owner', { ...good, owner: undefined }, ['owner']],
  ['placeholder owner', { ...good, owner: 'YOUR_NAME' }, ['YOUR_NAME']],
  ['not JSON', '{ "owner": "x",\n "plan": "economy" "timezone": "UTC" }', ['not valid JSON', 'commas']],
];
let failed = 0;
for (const lang of ['en', 'ar']) {
  for (const [name, body, words] of cases) {
    const file = path.join(tmp, 'answers.json');
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
    const r = spawnSync('node', [path.join(tmp, 'bin', 'office'), 'setup', '--answers', file], { encoding: 'utf8', env: { ...process.env, OFFICE_LANG: lang } });
    const out = `${r.stdout}${r.stderr}`;
    try {
      assert.notStrictEqual(r.status, 0, 'exit code is 0');
      assert.ok(!/\n\s+at .*\.js:\d+/.test(out), 'a stack trace was printed');
      assert.ok(!fs.existsSync(path.join(tmp, 'config', 'office.json')), 'config/office.json was written');
      if (lang === 'en') for (const w of words) assert.ok(out.includes(w), `message lacks "${w}": ${out}`);
      else assert.ok(/[؀-ۿ]/.test(out), 'Arabic message expected');
      console.log(`PASS ${lang}: ${name}`);
    } catch (e) { failed++; console.log(`FAIL ${lang}: ${name}: ${e.message}`); }
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
