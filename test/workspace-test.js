#!/usr/bin/env node
'use strict';
// The shared workspace of the marketing and design team (SPEC §11), on a throw-away copy of the
// kit: role write rules, the owner's rights, path escapes, archive and restore, and an agent
// without "share" that keeps its own folder.
//   node test/workspace-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const KIT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'office-ws-'));
for (const d of ['bin', 'collectors', 'templates']) fs.cpSync(path.join(KIT, d), path.join(tmp, d), { recursive: true });
fs.copyFileSync(path.join(KIT, 'VERSION'), path.join(tmp, 'VERSION'));
fs.mkdirSync(path.join(tmp, 'config'));
const setup = require(path.join(tmp, 'bin', 'setup.js'));
const config = setup.buildConfig({
  owner: 'x', timezone: 'Asia/Riyadh', plan: 'economy', projects: [], team: true,
  brands: [{ id: 'acme', name: 'Acme', about: 'a', platforms: ['instagram'] }, { id: 'beta', name: 'Beta', about: 'b', platforms: [] }], people: {},
});
fs.writeFileSync(path.join(tmp, 'config', 'office.json'), JSON.stringify(config));
setup.ensureTeamFiles(config);
const lib = require(path.join(tmp, 'bin', 'lib.js'));
const base = path.join(tmp, 'workspace', '_teams', 'content');
let failed = 0;
const t = (name, fn) => { try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n    ${String(e.message).split('\n')[0]}`); } };
const ok = (id, rel, by = true) => assert.strictEqual(lib.writeWorkspaceFile(id, rel, `# ${rel}`, by), '', `${id} should write ${rel}`);
const no = (id, rel, by = true) => assert.notStrictEqual(lib.writeWorkspaceFile(id, rel, 'x', by), '', `${id} must not write ${rel}`);
const sees = (id, rel) => lib.listWorkspace(id).some((f) => f.path === rel);

t('setup made the folder: brand.md per brand, board.md, production.md', () => {
  for (const f of ['acme/brand.md', 'beta/brand.md', 'board.md', 'production.md']) assert.ok(fs.existsSync(path.join(base, f)), f);
  assert.match(fs.readFileSync(path.join(base, 'acme', 'brand.md'), 'utf8'), /ما لا نقوله أبداً/);
});
t('every role writes its own files', () => {
  ok('marketing', 'acme/plans/weekly-2026-11-23.md'); ok('marketing', 'acme/posts/2026-11-23-reel/brief.md'); ok('marketing', 'board.md'); ok('marketing', 'acme/ideas/a.md');
  ok('writer', 'acme/posts/2026-11-23-reel/copy.md'); ok('social', 'acme/calendar.md'); ok('analyst', 'acme/analysis/w1.md');
  ok('design', 'production.md'); ok('designer', 'acme/posts/2026-11-23-reel/design.md'); ok('editor', 'acme/posts/2026-11-23-reel/script.md');
});
t('and refuses what is not theirs', () => {
  no('writer', 'acme/brand.md'); no('writer', 'acme/posts/2026-11-23-reel/brief.md'); no('writer', 'board.md');
  no('social', 'acme/posts/2026-11-23-reel/copy.md'); no('designer', 'acme/posts/2026-11-23-reel/script.md'); no('editor', 'production.md');
  no('analyst', 'acme/calendar.md'); no('marketing', 'production.md'); no('design', 'board.md'); no('writer', 'Acme/posts/x/copy.md'); no('writer', 'acme/posts/x/copy.txt');
});
t('everyone in the team sees every file', () => {
  for (const id of ['writer', 'editor', 'design', 'marketing']) assert.ok(sees(id, 'acme/posts/2026-11-23-reel/brief.md') && sees(id, 'beta/brand.md'), id);
});
t('the owner on the page may edit any text file', () => {
  ok('writer', 'acme/brand.md', false); ok('editor', 'board.md', false); ok('writer', 'beta/notes/free.md', false);
  assert.match(fs.readFileSync(path.join(base, 'acme', 'brand.md'), 'utf8'), /^# acme\/brand\.md/);
});
t('path escapes are refused, for an agent and for the owner', () => {
  for (const by of [true, false]) for (const rel of ['../x.md', 'acme/../../x.md', '/etc/passwd.md', '/tmp/x.md', 'acme/posts/../../../x.md', '..', 'a/b/c/d/e/f.md']) no('marketing', rel, by);
  assert.ok(!fs.existsSync(path.join(tmp, 'workspace', '_teams', 'x.md')) && !fs.existsSync(path.join(tmp, 'workspace', 'x.md')));
});
t('a head archives another one\'s file; it leaves every listing and shows in the shared archive', () => {
  assert.strictEqual(lib.archiveWorkspaceFile('marketing', 'acme/posts/2026-11-23-reel/design.md', true), '');
  for (const id of ['designer', 'writer', 'marketing']) assert.ok(!sees(id, 'acme/posts/2026-11-23-reel/design.md'), id);
  const day = new Date().toISOString().slice(0, 10);
  assert.ok(fs.existsSync(path.join(base, 'archive', day, 'acme/posts/2026-11-23-reel/design.md')));
  const item = lib.listAllArchive().find((f) => f.path === 'acme/posts/2026-11-23-reel/design.md');
  assert.ok(item && item.where === 'التسويق والتصميم' && item.root === 'team:content');
  assert.ok(!lib.listWorkspace('writer').some((f) => f.path.startsWith('archive')));
});
t('a non-lead may not archive another one\'s file, but archives its own', () => {
  assert.notStrictEqual(lib.archiveWorkspaceFile('writer', 'acme/calendar.md', true), '');
  assert.strictEqual(lib.archiveWorkspaceFile('writer', 'acme/posts/2026-11-23-reel/copy.md', true), '');
  ok('writer', 'acme/posts/2026-11-23-reel/copy.md');
});
t('restore puts the file back, and keeps one whose place is taken', () => {
  const item = lib.listAllArchive().find((f) => f.path === 'acme/posts/2026-11-23-reel/design.md');
  assert.deepStrictEqual(lib.restoreArchive(item), { back: 1, kept: 0 });
  assert.ok(sees('writer', 'acme/posts/2026-11-23-reel/design.md'));
  assert.ok(!lib.listAllArchive().some((f) => f.path === 'acme/posts/2026-11-23-reel/design.md'));
  lib.archiveWorkspaceFile('marketing', 'acme/ideas/a.md', true); ok('marketing', 'acme/ideas/a.md');
  const again = lib.listAllArchive().find((f) => f.path === 'acme/ideas/a.md');
  assert.deepStrictEqual(lib.restoreArchive(again), { back: 0, kept: 1 });
});
t('an agent without share keeps its own folder and does not see the shared one', () => {
  ok('manager', 'plans/today.md');
  assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'manager', 'plans', 'today.md')));
  assert.deepStrictEqual(lib.listWorkspace('manager').map((f) => f.path), ['plans/today.md']);
  assert.strictEqual(lib.workspaceOf('manager').shared, false);
  assert.strictEqual(lib.workspaceOf('writer').shared, true);
  assert.ok(!sees('github', 'board.md'));

});
t('status: seven shared agents, the others not; departments exist', () => {
  const s = lib.buildStatus();
  assert.strictEqual(s.agents.length, 10);
  assert.deepStrictEqual(s.agents.filter((a) => a.shared).map((a) => a.id).sort(), ['analyst', 'design', 'designer', 'editor', 'marketing', 'social', 'writer']);
  assert.ok(s.departments.marketing && s.departments.design);
  assert.deepStrictEqual(s.agents.find((a) => a.id === 'manager').team.filter((x) => ['marketing', 'design'].includes(x)).sort(), ['design', 'marketing']);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `RESULT: ${failed} check(s) FAILED` : 'RESULT: all checks passed');
process.exit(failed ? 1 : 0);
