#!/usr/bin/env node
'use strict';
// The engines (Claude, Codex, Gemini) on a throw-away copy of the kit, with the fakes in test/:
// no network, no tokens. The point that matters most: an office whose config has no engine fields
// runs through the Claude adapter with exactly the command the runner used before engines existed.
//   node test/engines-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');

const KIT = path.resolve(__dirname, '..');
const mkKit = (name) => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), `office-eng-${name}-`));
  for (const d of ['bin', 'collectors', 'templates']) fs.cpSync(path.join(KIT, d), path.join(dir, d), { recursive: true });
  fs.copyFileSync(path.join(KIT, 'VERSION'), path.join(dir, 'VERSION'));
  fs.mkdirSync(path.join(dir, 'config')); fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
  return dir;
};
const tmp = mkKit('a');
const fakes = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'office-eng-fakes-'));

// A wrapper per fake that records how it was called (argv, directory, the names of the environment
// variables it got) and then runs the fake. The gemini wrapper reads its variant from a file.
const logOf = (n) => path.join(fakes, `${n}.log`);
const geminiEnv = path.join(fakes, 'gemini.env');
fs.writeFileSync(geminiEnv, '');
for (const n of ['claude', 'codex', 'gemini']) {
  fs.writeFileSync(path.join(fakes, n), `#!/bin/sh
case "$1" in --version|auth|login) exec node ${JSON.stringify(path.join(__dirname, `fake-${n}`))} "$@";; esac
{ printf 'ARGV'; for a in "$@"; do printf '\\037%s' "$a"; done; printf '\\nCWD %s\\nENV' "$(pwd)"; env | cut -d= -f1 | sort | tr '\\n' ' '; printf '\\n'; } >> ${JSON.stringify(logOf(n))}
. ${JSON.stringify(geminiEnv)}
export FAKE_GEMINI_BAD_FIRST FAKE_GEMINI_ALWAYS_BAD FAKE_GEMINI_FENCE FAKE_GEMINI_STATE
exec node ${JSON.stringify(path.join(__dirname, `fake-${n}`))} "$@"
`, { mode: 0o755 });
}
const BIN = { OFFICE_CLAUDE_BIN: path.join(fakes, 'claude'), OFFICE_CODEX_BIN: path.join(fakes, 'codex'), OFFICE_GEMINI_BIN: path.join(fakes, 'gemini') };
Object.assign(process.env, BIN);
const calls = (n) => (fs.existsSync(logOf(n)) ? fs.readFileSync(logOf(n), 'utf8').split('\nARGV').map((b, i) => (i ? `ARGV${b}` : b)).filter((b) => b.startsWith('ARGV')).map((b) => {
  const [argv, cwd, env] = b.trim().split('\n');
  return { argv: argv.slice(4).split('\x1f').slice(1), cwd: cwd.slice(4), env: env.slice(3).trim().split(' ').filter(Boolean) };
}) : []);

const baseConfig = () => ({
  owner: { name: 'x' }, timezone: 'Asia/Riyadh', github: {}, projects: [],
  agents: [
    { id: 'helper', person: 'h', name: 'h', schedule: { on_demand: true }, default_model: 'haiku', tools: [], lead: 'other' },
    { id: 'other', person: 'o', name: 'o', schedule: { on_demand: true }, default_model: 'sonnet', tools: [] },
    { id: 'third', person: 't', name: 't', schedule: { on_demand: true }, default_model: '', tools: [], engine: 'claude' },
    { id: 'monitor', person: 'm', name: 'm', schedule: { every_hours: 1 }, no_model: true },
  ],
});
const writeConfig = (dir, c) => fs.writeFileSync(path.join(dir, 'config', 'office.json'), JSON.stringify(c));
const writeSettings = (dir, s) => fs.writeFileSync(path.join(dir, 'state', 'settings.json'), JSON.stringify(s));
for (const id of ['helper', 'other', 'third']) { fs.mkdirSync(path.join(tmp, 'agents', id), { recursive: true }); fs.writeFileSync(path.join(tmp, 'agents', id, 'instructions.md'), `You are ${id}.`); }
const fixture = path.join(tmp, 'sample.txt'); fs.writeFileSync(fixture, 'a sample input');
const ORDER = 'أمر منك [o1] "say hello"';

// The runner's real schema, read from its source.
const src = fs.readFileSync(path.join(KIT, 'bin', 'run-agent.js'), 'utf8');
const SCHEMA = new Function(`return ${src.match(/const OUTPUT_SCHEMA = (\{[\s\S]*?\n\});/)[1]}`)();

// A run of the real runner (a trial on a sample input) in a kit copy; returns the usage rows added.
const usageFile = (dir) => path.join(dir, 'state', 'usage.jsonl');
const rows = (dir) => (fs.existsSync(usageFile(dir)) ? fs.readFileSync(usageFile(dir), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
function trial(dir, agent) {
  const before = rows(dir).length;
  const r = spawnSync(process.execPath, [path.join(dir, 'bin', 'run-agent.js'), agent, '--fixture', fixture], { cwd: dir, encoding: 'utf8', env: { ...process.env, OFFICE_TEST_SECRET: 'leak' } });
  assert.strictEqual(r.status, 0, `run-agent ${agent}: ${(r.stdout + r.stderr).slice(-300)}`);
  return rows(dir).slice(before);
}

let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n    ${String(e.stack || e.message).split('\n').slice(0, 4).join('\n    ')}`); } };
const load = (dir) => { for (const k of Object.keys(require.cache)) if (k.startsWith(dir)) delete require.cache[k]; return require(path.join(dir, 'bin', 'lib.js')); };
const eng = require(path.join(tmp, 'bin', 'engines'));
const { strictSchema, dropNulls, validate } = require(path.join(tmp, 'bin', 'engines', 'schema.js'));

(async () => {
  writeConfig(tmp, baseConfig());

  await step('strictSchema: every object closed, every property required, optional ones nullable, arrays stay arrays', () => {
    const strict = strictSchema(SCHEMA);
    (function walk(s, at) {
      if (s.items) walk(s.items, `${at}[]`);
      if (s.properties) {
        assert.strictEqual(s.additionalProperties, false, at);
        assert.deepStrictEqual([...s.required].sort(), Object.keys(s.properties).sort(), at);
        for (const [k, v] of Object.entries(s.properties)) walk(v, `${at}.${k}`);
      }
    })(strict, '$');
    assert.deepStrictEqual(strict.properties.notebook.type, ['string', 'null']);
    assert.deepStrictEqual(strict.properties.priorities.type, ['string', 'null']);
    assert.strictEqual(strict.properties.decisions.type, 'array');
    assert.strictEqual(strict.properties.files.type, 'array');
    assert.deepStrictEqual(strict.properties.alerts.items.properties.url.type, ['string', 'null']);
    assert.deepStrictEqual(strict.properties.alerts.items.properties.detail.type, ['string', 'null']);
    assert.strictEqual(strict.properties.alerts.items.properties.title.type, 'string'); // a required one stays as it was
    assert.strictEqual(strict.properties.status.type, 'string'); // required enum untouched
    assert.strictEqual(SCHEMA.properties.notebook.type, 'string'); // the original is not modified
    assert.strictEqual(SCHEMA.additionalProperties, undefined);
  });
  await step('strictSchema round trip: a strict answer with nulls, once nulls are dropped, fits the runner schema', () => {
    const answer = { status: 'done', summary: 's', report_md: 'r', alerts: [{ key: 'k', level: 'info', title: 't', detail: null, url: null }], decisions: [], notebook: null, files: [{ path: 'a', content: 'b' }], delete_files: [], archive_files: [], priorities: null, delegate: [], order_replies: [] };
    assert.strictEqual(validate(strictSchema(SCHEMA), answer), '');
    const back = dropNulls(answer);
    assert.ok(!('notebook' in back) && !('priorities' in back) && !('url' in back.alerts[0]) && !('detail' in back.alerts[0]));
    assert.strictEqual(validate(SCHEMA, back), '');
    assert.strictEqual(back.alerts[0].title, 't'); assert.deepStrictEqual(back.decisions, []);
  });
  await step('validate: missing field, wrong type, bad enum, nested item', () => {
    assert.match(validate(SCHEMA, { status: 'done', summary: 's', alerts: [] }), /report_md/);
    assert.match(validate(SCHEMA, { status: 'done', summary: 1, report_md: 'r', alerts: [] }), /summary/);
    assert.match(validate(SCHEMA, { status: 'maybe', summary: 's', report_md: 'r', alerts: [] }), /status/);
    assert.match(validate(SCHEMA, { status: 'done', summary: 's', report_md: 'r', alerts: [{ key: 'k', level: 'info' }] }), /title/);
    assert.match(validate(SCHEMA, { status: 'done', summary: 's', report_md: 'r', alerts: {} }), /array/);
    assert.strictEqual(validate(SCHEMA, { status: 'done', summary: 's', report_md: 'r', alerts: [], extra: 1 }), '');
  });

  const call = (name, extra = {}) => eng.adapter(name).run({ agent: { id: 'helper' }, prompt: `hello\n${ORDER}\n`, schema: SCHEMA, cwd: path.join(tmp, 'work', 'helper'), tools: [], model: '', timeoutMs: 30_000, ...extra });
  fs.mkdirSync(path.join(tmp, 'work', 'helper'), { recursive: true });
  await step('each adapter, with its fake, returns the same output shape and usage', () => {
    const shapes = [];
    for (const name of eng.NAMES) {
      const r = call(name);
      assert.strictEqual(validate(SCHEMA, r.output), '', name);
      assert.strictEqual(r.output.status, 'done');
      assert.strictEqual(r.output.order_replies.length, 1); assert.strictEqual(r.output.order_replies[0].id, 'o1');
      assert.match(r.output.order_replies[0].reply, /fake/);
      assert.ok(!Object.values(r.output).includes(null), `${name}: no nulls left`);
      for (const k of ['input', 'output', 'cache_read', 'cache_write']) assert.strictEqual(typeof r.usage[k], 'number', `${name} usage.${k}`);
      shapes.push(Object.keys(r.output).filter((k) => ['status', 'summary', 'report_md', 'alerts', 'order_replies'].includes(k)).sort().join());
    }
    assert.strictEqual(new Set(shapes).size, 1);
    const codex = call('codex').usage; assert.deepStrictEqual([codex.input, codex.cache_read, codex.output], [600, 400, 50]);
    const gem = call('gemini').usage; assert.deepStrictEqual([gem.input, gem.cache_read, gem.output], [600, 300, 40]);
    assert.strictEqual(codex.cost_usd, null);
  });
  await step('codex: the exact command, the schema sent is strict, the schema file is removed', () => {
    fs.rmSync(logOf('codex'), { force: true });
    call('codex', { model: 'gpt-x' });
    const c = calls('codex')[0];
    const i = c.argv.indexOf('--output-schema'); const o = c.argv.indexOf('-o');
    assert.deepStrictEqual(c.argv.filter((a, k) => k !== i + 1 && k !== o + 1), ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--output-schema', '--json', '-o', '-m', 'gpt-x', '-C', path.join(tmp, 'work', 'helper'), '-']);
    assert.ok(!fs.existsSync(c.argv[i + 1]), 'temp schema removed');
    assert.strictEqual(c.cwd, path.join(tmp, 'work', 'helper'));
    assert.ok(!c.env.includes('OFFICE_TEST_SECRET'));
  });
  await step('gemini: the exact command, the schema is in the prompt', () => {
    fs.rmSync(logOf('gemini'), { force: true });
    call('gemini', { model: 'gem-x' });
    assert.deepStrictEqual(calls('gemini')[0].argv, ['-p', '', '-o', 'json', '--approval-mode', 'plan', '--skip-trust', '-m', 'gem-x']);
  });
  await step('gemini: a ```json fence is accepted; one bad answer is retried; two bad answers give a clear error', () => {
    fs.writeFileSync(geminiEnv, 'FAKE_GEMINI_FENCE=1\n');
    assert.strictEqual(call('gemini').output.status, 'done');
    const state = path.join(fakes, 'gstate'); fs.rmSync(state, { force: true });
    fs.writeFileSync(geminiEnv, `FAKE_GEMINI_BAD_FIRST=1\nFAKE_GEMINI_STATE=${state}\n`);
    const r = call('gemini');
    assert.strictEqual(r.raw.attempts, 2); assert.strictEqual(r.output.status, 'done');
    assert.strictEqual(r.usage.input, 1200); // both calls are counted
    fs.writeFileSync(geminiEnv, 'FAKE_GEMINI_ALWAYS_BAD=1\n');
    assert.throws(() => call('gemini'), (e) => /Gemini/.test(e.message) && /محاولتين/.test(e.message) && e.usage.input === 1200);
    fs.writeFileSync(geminiEnv, '');
  });
  await step('a missing binary is said in Arabic, per engine; probes tell installed and signed in', () => {
    const saved = { ...BIN };
    for (const [name, key, word] of [['claude', 'OFFICE_CLAUDE_BIN', 'Claude Code غير مثبّت'], ['codex', 'OFFICE_CODEX_BIN', 'Codex غير مثبّت'], ['gemini', 'OFFICE_GEMINI_BIN', 'Gemini غير مثبّت']]) {
      assert.deepStrictEqual(eng.adapter(name).probe().installed, true);
      process.env[key] = path.join(fakes, 'absent');
      assert.throws(() => call(name), (e) => e.message.startsWith(word), name);
      assert.deepStrictEqual(eng.adapter(name).probe(), { installed: false, signed_in: null, version: '' });
      process.env[key] = saved[key];
    }
    assert.strictEqual(eng.adapter('codex').probe().signed_in, true);
    assert.strictEqual(eng.adapter('gemini').probe().signed_in, null);
    assert.strictEqual(eng.adapter('claude').probe().signed_in, true);
  });

  await step('NO ENGINE FIELDS: the runner calls claude with exactly the command it used before engines', () => {
    fs.rmSync(logOf('claude'), { force: true });
    const [row] = trial(tmp, 'helper');
    const c = calls('claude');
    assert.strictEqual(c.length, 1);
    assert.deepStrictEqual(c[0].argv, ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA), '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--model', 'haiku']);
    assert.strictEqual(c[0].cwd, path.join(tmp, 'work', 'helper'));
    const allowed = new Set(['HOME', 'PATH', 'LANG', 'TMPDIR', 'USER', 'PWD', 'SHLVL', '_', 'OLDPWD']);
    assert.ok(c[0].env.every((k) => allowed.has(k)), `unexpected variables: ${c[0].env.filter((k) => !allowed.has(k))}`);
    assert.ok(!c[0].env.includes('OFFICE_TEST_SECRET') && !c[0].env.includes('OFFICE_CLAUDE_BIN'));
    assert.strictEqual(row.engine, 'claude'); assert.strictEqual(row.priced, true); assert.strictEqual(row.cost_usd, 0);
    assert.strictEqual(row.model, 'fake-model'); assert.strictEqual(row.turns, 1); assert.strictEqual(row.input, 1);
    assert.strictEqual(calls('codex').length, 1); // nothing went to the other engines (the earlier unit calls only)
  });
  await step('NO ENGINE FIELDS: the same run through the code before engines (from the stable branch) gives the same call and usage row', () => {
    let old;
    try { old = execFileSync('git', ['-C', KIT, 'show', 'stable:bin/run-agent.js'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { console.log('  (no stable branch here: compared with the literal command only)'); return; }
    const tmp2 = mkKit('old');
    fs.writeFileSync(path.join(tmp2, 'bin', 'run-agent.js'), old);
    writeConfig(tmp2, baseConfig());
    fs.cpSync(path.join(tmp, 'agents'), path.join(tmp2, 'agents'), { recursive: true });
    fs.copyFileSync(fixture, path.join(tmp2, 'sample.txt'));
    fs.rmSync(logOf('claude'), { force: true });
    const r = spawnSync(process.execPath, [path.join(tmp2, 'bin', 'run-agent.js'), 'helper', '--fixture', fixture], { cwd: tmp2, encoding: 'utf8', env: { ...process.env, OFFICE_TEST_SECRET: 'leak' } });
    assert.strictEqual(r.status, 0, r.stderr);
    const oldCall = calls('claude')[0]; const oldRow = rows(tmp2)[0];
    fs.rmSync(logOf('claude'), { force: true });
    const [row] = trial(tmp, 'helper');
    const newCall = calls('claude')[0];
    assert.deepStrictEqual(newCall.argv, oldCall.argv);
    assert.deepStrictEqual(newCall.env, oldCall.env);
    assert.strictEqual(newCall.cwd.replace(tmp, ''), oldCall.cwd.replace(tmp2, ''));
    const strip = ({ at, engine, priced, ...rest }) => rest;
    assert.deepStrictEqual(strip(row), strip(oldRow));
    fs.rmSync(tmp2, { recursive: true, force: true });
  });

  await step('the usage row: codex has no price unless usd_per_mtok is set, then it is an estimate', () => {
    writeConfig(tmp, { ...baseConfig(), engine: 'codex' });
    let [row] = trial(tmp, 'helper');
    assert.strictEqual(row.engine, 'codex'); assert.strictEqual(row.priced, false); assert.strictEqual(row.cost_usd, 0);
    assert.deepStrictEqual([row.input, row.cache_read, row.output], [600, 400, 50]);
    writeConfig(tmp, { ...baseConfig(), engine: 'codex', engines: { codex: { usd_per_mtok: { input: 2, output: 10 } } } });
    [row] = trial(tmp, 'helper');
    assert.strictEqual(row.priced, true); assert.strictEqual(row.estimated, true); assert.strictEqual(row.cost_usd, 0.0025);
    writeConfig(tmp, { ...baseConfig(), engine: 'gemini' });
    [row] = trial(tmp, 'helper');
    assert.strictEqual(row.engine, 'gemini'); assert.strictEqual(row.priced, false); assert.strictEqual(row.cost_usd, 0);
  });
  await step('per-agent choice (the page) beats the agent config, which beats the office default', () => {
    writeConfig(tmp, { ...baseConfig(), engine: 'codex' });
    writeSettings(tmp, { agents: { helper: { engine: 'gemini' }, other: { engine: 'nonsense' } } });
    const lib = load(tmp);
    const by = Object.fromEntries(lib.loadConfig().agents.map((a) => [a.id, a]));
    assert.strictEqual(by.helper.engine, 'gemini'); assert.strictEqual(by.helper.engine_choice, 'gemini');
    assert.strictEqual(by.other.engine, 'codex'); assert.strictEqual(by.other.engine_choice, ''); // an unknown choice is ignored
    assert.strictEqual(by.third.engine, 'claude'); // its own config beats the office
    writeSettings(tmp, { agents: { third: { engine: 'codex' } } });
    assert.strictEqual(lib.loadConfig().agents.find((a) => a.id === 'third').engine, 'codex'); // and the page beats its config
    writeSettings(tmp, { agents: { helper: { engine: 'gemini' } } });
    const [row] = trial(tmp, 'helper');
    assert.strictEqual(row.engine, 'gemini');
    const [row2] = trial(tmp, 'other');
    assert.strictEqual(row2.engine, 'codex');
  });
  await step('model tiers: claude takes them as they are; others read engines.<name>.models, no mapping = no flag', () => {
    writeSettings(tmp, {});
    writeConfig(tmp, { ...baseConfig(), engine: 'codex', engines: { codex: { models: { sonnet: 'gpt-mid' } } } });
    fs.rmSync(logOf('codex'), { force: true });
    trial(tmp, 'other'); trial(tmp, 'helper'); // sonnet (mapped) and haiku (not)
    const [a, b] = calls('codex');
    assert.strictEqual(a.argv[a.argv.indexOf('-m') + 1], 'gpt-mid');
    assert.ok(!b.argv.includes('-m'));
    assert.strictEqual(eng.modelFor('claude', 'opus', {}), 'opus'); assert.strictEqual(eng.modelFor('gemini', '', {}), '');
  });
  await step('an order is answered through the engine chosen for the agent', () => {
    writeConfig(tmp, { ...baseConfig(), engine: 'codex' });
    const lib = load(tmp);
    lib.addNote({ agent: 'helper', kind: 'order', text: 'say hello' });
    const before = rows(tmp).length;
    const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'run-agent.js'), 'helper', '--orders'], { cwd: tmp, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(rows(tmp).length, before + 1); assert.strictEqual(rows(tmp).pop().engine, 'codex');
    assert.match(lib.allNotes().find((n) => n.kind === 'order').reply, /fake codex reply/);
  });
  await step('the status: engines, runs cap, per-agent engine, today runs by engine', () => {
    writeConfig(tmp, { ...baseConfig(), engine: 'codex', daily_runs: 7 });
    writeSettings(tmp, { agents: { helper: { engine: 'gemini' } }, daily_runs: null });
    const lib = load(tmp);
    const s = lib.buildStatus();
    assert.strictEqual(s.engine, 'codex'); assert.strictEqual(s.daily_runs, 7);
    assert.deepStrictEqual(s.engines, [{ id: 'claude', label: 'Claude', experimental: false }, { id: 'codex', label: 'ChatGPT (Codex)', experimental: false }, { id: 'gemini', label: 'Gemini (تجريبي)', experimental: true }]);
    const h = s.agents.find((a) => a.id === 'helper'); assert.strictEqual(h.engine, 'gemini'); assert.strictEqual(h.engine_choice, 'gemini');
    const o = s.agents.find((a) => a.id === 'other'); assert.strictEqual(o.engine, 'codex'); assert.strictEqual(o.engine_choice, '');
    assert.ok(s.usage.today_runs >= 4 && s.usage.by_engine_today.codex.runs >= 1 && s.usage.by_engine_today.claude.runs >= 1);
    lib.saveSettings((x) => { x.daily_runs = 3; });
    assert.strictEqual(lib.loadConfig().daily_runs, 3); // the owner's own number wins
    writeConfig(tmp, baseConfig()); writeSettings(tmp, {});
    const old = load(tmp).buildStatus();
    assert.strictEqual(old.engine, 'claude'); assert.strictEqual(old.daily_runs, null);
    assert.ok(old.agents.every((a) => a.engine === 'claude' && a.engine_choice === ''));
  });
  await step('setup: the engine goes in the config only when it is not claude; answers-file "engine" is validated', () => {
    const setup = require(path.join(tmp, 'bin', 'setup.js'));
    assert.ok(!('engine' in setup.buildConfig({ owner: 'x', timezone: 'UTC', plan: 'economy', projects: [] })));
    assert.strictEqual(setup.buildConfig({ owner: 'x', timezone: 'UTC', plan: 'economy', projects: [], engine: 'codex' }).engine, 'codex');
    assert.strictEqual(setup.PLANS.economy.runs, 30); assert.strictEqual(setup.PLANS.standard.runs, 80);
  });

  for (const d of [tmp, fakes]) fs.rmSync(d, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
