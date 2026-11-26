#!/usr/bin/env node
'use strict';
// Scheduler time test, no real waiting: the clock is injected and the "agent run" is a tiny
// node process. Works on a throw-away copy of the kit, never on this checkout's state.
//   node test/scheduler-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const KIT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'office-sched-'));
for (const d of ['bin', 'collectors', 'templates']) fs.cpSync(path.join(KIT, d), path.join(tmp, d), { recursive: true });
fs.copyFileSync(path.join(KIT, 'VERSION'), path.join(tmp, 'VERSION'));
fs.mkdirSync(path.join(tmp, 'config'));
const config = {
  owner: { name: 'x' }, timezone: 'Asia/Riyadh', github: {}, projects: [],
  agents: [
    { id: 'daily', person: 'a', name: 'a', schedule: { daily: ['08:00'] }, default_model: 'haiku' },
    { id: 'hourly', person: 'b', name: 'b', schedule: { every_hours: 3 }, default_model: 'haiku' },
    { id: 'monitor', person: 'm', name: 'm', schedule: { every_hours: 1 }, no_model: true },
    { id: 'manual', person: 'c', name: 'c', schedule: { on_demand: true }, default_model: 'haiku' },
  ],
};
const writeConfig = (c) => fs.writeFileSync(path.join(tmp, 'config', 'office.json'), JSON.stringify(c));
writeConfig(config);
const { createScheduler } = require(path.join(tmp, 'bin', 'scheduler.js'));
const runsFile = path.join(tmp, 'runs.txt');
const runs = () => (fs.existsSync(runsFile) ? fs.readFileSync(runsFile, 'utf8').split('\n').filter(Boolean) : []);
const count = (what) => runs().filter((l) => l === what).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = {}; // agent id -> ms the fake run lasts
const command = (id, orders) => [process.execPath, ['-e', `require('fs').appendFileSync(${JSON.stringify(runsFile)}, ${JSON.stringify(`${id}${orders ? '.orders' : ''}\n`)}); setTimeout(() => {}, ${hold[id] || 100})`]];

fs.mkdirSync(path.join(tmp, 'state', 'requests'), { recursive: true });
let clock = new Date('2026-03-10T05:30:00Z'); // 08:30 in Riyadh (UTC+3)
const at = (iso) => { clock = new Date(iso); };
const mk = () => createScheduler({ now: () => clock, command, quiet: true });
const idle = async (s) => { while (s.running.size) await sleep(30); await sleep(30); };
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
};

(async () => {
  let s = mk();
  await step('first start records current slots without running (no_model runs at once)', async () => {
    s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), 0); assert.strictEqual(count('hourly'), 0);
    assert.strictEqual(count('monitor'), 1);
    const mem = JSON.parse(fs.readFileSync(s.scheduleFile, 'utf8'));
    assert.strictEqual(mem.daily, '2026-03-10T08:00'); assert.strictEqual(mem.hourly, '2026-03-10T06:00');
    assert.ok(!('manual' in mem));
  });
  await step('a due slot runs exactly once however often it is checked', async () => {
    at('2026-03-11T05:01:00Z'); // 08:01 next day
    hold.daily = 400;
    for (let i = 0; i < 5; i++) s.checkSchedule();
    await sleep(100); s.checkSchedule(); // still running: not started again
    await idle(s); s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), 1);
    assert.ok(count('hourly') <= 1);
  });
  await step('a restart does not repeat the slot', async () => {
    s = mk(); at('2026-03-11T05:05:00Z');
    s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), 1);
  });
  await step('a slot missed less than 6 hours ago runs once after a restart', async () => {
    s = mk(); at('2026-03-12T07:00:00Z'); // 10:00, slot 08:00 was 2 h ago
    s.checkSchedule(); s.checkSchedule(); await idle(s); s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), 2);
  });
  await step('a slot missed more than 6 hours ago is skipped', async () => {
    s = mk(); at('2026-03-13T12:00:00Z'); // 15:00
    s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), 2);
    assert.strictEqual(JSON.parse(fs.readFileSync(s.scheduleFile, 'utf8')).daily, '2026-03-13T08:00');
  });
  await step('a lock file with the child pid exists while it runs and is removed after', async () => {
    hold.manual = 400;
    fs.writeFileSync(path.join(tmp, 'state', 'requests', 'manual'), '');
    s.checkRequests();
    const lock = path.join(tmp, 'state', 'locks', 'manual.lock');
    assert.ok(fs.existsSync(lock)); const pid = +fs.readFileSync(lock, 'utf8');
    assert.strictEqual(pid, s.running.get('manual').child.pid);
    await idle(s);
    assert.ok(!fs.existsSync(lock)); assert.strictEqual(count('manual'), 1);
  });
  await step('two request files for a busy agent are kept, then both are served in turn', async () => {
    hold.manual = 500;
    const req = (n) => path.join(tmp, 'state', 'requests', n);
    fs.writeFileSync(req('manual'), ''); s.checkRequests();
    assert.ok(s.running.has('manual'));
    fs.writeFileSync(req('manual'), ''); fs.writeFileSync(req('manual.orders'), '');
    s.checkRequests(); s.checkRequests();
    assert.ok(fs.existsSync(req('manual')) && fs.existsSync(req('manual.orders')), 'files lost while busy');
    const t0 = Date.now();
    while ((fs.existsSync(req('manual')) || fs.existsSync(req('manual.orders')) || s.running.size) && Date.now() - t0 < 8000) { s.checkRequests(); await sleep(50); }
    await idle(s);
    assert.strictEqual(count('manual'), 3); assert.strictEqual(count('manual.orders'), 1); // 1 earlier + 2 now
  });
  await step('at most 2 runs at once; a waiting request is not lost', async () => {
    const before = runs().length;
    for (const id of ['daily', 'hourly', 'manual']) { hold[id] = 500; fs.writeFileSync(path.join(tmp, 'state', 'requests', id), ''); }
    s.checkRequests();
    assert.strictEqual(s.running.size, 2);
    assert.strictEqual(fs.readdirSync(path.join(tmp, 'state', 'requests')).length, 1);
    const t0 = Date.now();
    while ((fs.readdirSync(path.join(tmp, 'state', 'requests')).length || s.running.size) && Date.now() - t0 < 8000) { s.checkRequests(); await sleep(50); }
    await idle(s);
    assert.strictEqual(runs().length - before, 3);
  });
  await step('an unknown request file is discarded; disabled agents do not run on schedule', async () => {
    fs.writeFileSync(path.join(tmp, 'state', 'requests', 'ghost'), ''); s.checkRequests();
    assert.ok(!fs.existsSync(path.join(tmp, 'state', 'requests', 'ghost')));
    writeConfig({ ...config, agents: config.agents.map((a) => (a.id === 'daily' ? { ...a, enabled: false } : a)) });
    const before = count('daily'); at('2026-03-14T05:10:00Z'); s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), before);
  });
  await step('over the daily budget: agents that call Claude skip their slot, the monitor and run-now still run', async () => {
    writeConfig({ ...config, daily_budget_usd: 1 });
    at('2026-03-15T05:05:00Z'); // 08:05: daily and hourly are due
    fs.appendFileSync(path.join(tmp, 'state', 'usage.jsonl'), `${JSON.stringify({ at: '2026-03-15T03:00:00Z', agent: 'hourly', cost_usd: 1.2 })}\n`);
    const d = count('daily'), h = count('hourly'), m = count('monitor');
    s.checkSchedule(); await idle(s); s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), d); assert.strictEqual(count('hourly'), h);
    assert.strictEqual(count('monitor'), m + 1);
    fs.writeFileSync(path.join(tmp, 'state', 'requests', 'daily'), ''); s.checkRequests(); await idle(s);
    assert.strictEqual(count('daily'), d + 1); // what the owner asks for himself is not capped
    at('2026-03-16T05:05:00Z'); s.checkSchedule(); await idle(s); // a new day: spending starts from zero
    assert.strictEqual(count('daily'), d + 2);
    writeConfig(config);
  });
  await step('over the daily runs cap: agents that call a model skip their slot, the monitor and run-now still run; a new day starts again', async () => {
    writeConfig({ ...config, daily_runs: 2 });
    at('2026-03-17T05:05:00Z'); // 08:05: daily and hourly are due
    const usage = path.join(tmp, 'state', 'usage.jsonl');
    fs.appendFileSync(usage, `${JSON.stringify({ at: '2026-03-17T02:00:00Z', agent: 'x', cost_usd: 0 })}\n${JSON.stringify({ at: '2026-03-17T03:00:00Z', agent: 'x', engine: 'codex', cost_usd: 0, priced: false })}\n`);
    fs.appendFileSync(usage, `${JSON.stringify({ at: '2026-03-16T10:00:00Z', agent: 'x', cost_usd: 0 })}\n`); // yesterday: not counted
    const d = count('daily'), h = count('hourly'), m = count('monitor');
    s.checkSchedule(); await idle(s); s.checkSchedule(); await idle(s);
    assert.strictEqual(count('daily'), d); assert.strictEqual(count('hourly'), h);
    assert.strictEqual(count('monitor'), m + 1);
    fs.writeFileSync(path.join(tmp, 'state', 'requests', 'daily'), ''); s.checkRequests(); await idle(s);
    assert.strictEqual(count('daily'), d + 1); // what the owner asks for himself is not capped
    writeConfig({ ...config, daily_runs: 3 }); // one more run is allowed: the slot (already skipped) is not repeated, the next one runs
    at('2026-03-18T05:05:00Z'); s.checkSchedule(); await idle(s); // a new day: the count starts from zero
    assert.strictEqual(count('daily'), d + 2);
    writeConfig(config);
  });
  await step('shutdown removes the pid file', async () => {
    s.begin(); assert.ok(fs.existsSync(path.join(tmp, 'state', 'run', 'scheduler.pid')));
    await s.shutdown(); assert.ok(!fs.existsSync(path.join(tmp, 'state', 'run', 'scheduler.pid')));
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
