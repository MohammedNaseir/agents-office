'use strict';
// OpenAI Codex CLI (a ChatGPT plan): `codex exec` with an output schema, read-only sandbox.
// The result is read from the -o file; token counts from the turn.completed event on stdout.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { childEnv, probeCmd } = require('./index');
const { strictSchema, dropNulls } = require('./schema');

const BIN = () => process.env.OFFICE_CODEX_BIN || 'codex';

function run({ agent, prompt, schema, cwd, tools, model, timeoutMs }) {
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'office-codex-'));
  try {
    const schemaFile = path.join(tmp, 'schema.json');
    const lastFile = path.join(tmp, 'last.json');
    fs.writeFileSync(schemaFile, JSON.stringify(strictSchema(schema)));
    const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--output-schema', schemaFile, '--json', '-o', lastFile];
    if (model) args.push('-m', model);
    if (cwd) args.push('-C', cwd);
    args.push('-');
    const started = Date.now();
    const res = spawnSync(BIN(), args, { cwd, input: prompt, env: childEnv(), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
    const minutes = Math.round(timeoutMs / 60_000);
    if (res.error?.code === 'ENOENT') throw new Error('Codex غير مثبّت على هذا الجهاز (الأمر codex غير موجود). ثبّته وسجّل الدخول (codex login)، ثم افحص بالأمر: office doctor');
    if (res.error?.code === 'ETIMEDOUT') throw new Error(`Codex لم ينهِ العمل خلال ${minutes} دقيقة فأُوقف. جرّب مرة أخرى، أو اختر نموذجاً أخف لهذا الموظف.`);
    if (res.error) throw new Error(`codex did not run: ${res.error.message}`);
    const text = `${res.stderr || ''}${res.stdout || ''}`;
    if (res.status !== 0 && /not logged in|log ?in|unauthori[sz]ed|\b401\b|api key|authenticat/i.test(text.slice(0, 3000))) throw new Error('Codex غير مسجّل الدخول. شغّل: codex login');

    // The JSONL events: the last turn.completed has the tokens; an error event says why a run failed.
    let u = null; let failure = '';
    for (const line of (res.stdout || '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'turn.completed' && ev.usage) u = ev.usage;
      if (ev.type === 'turn.failed' || ev.type === 'error') failure = String(ev.error?.message || ev.message || '') || failure;
    }
    const cached = u?.cached_input_tokens || 0;
    const usage = {
      input: Math.max(0, (u?.input_tokens || 0) - cached), output: u?.output_tokens || 0, cache_read: cached, cache_write: u?.cache_write_input_tokens || 0,
      cost_usd: null, model: model || 'default', turns: null, seconds: Math.round((Date.now() - started) / 1000),
    };
    let output;
    try {
      output = dropNulls(JSON.parse(fs.readFileSync(lastFile, 'utf8')));
    } catch {
      const err = new Error(`codex run failed (exit ${res.status}): ${(failure || res.stderr || res.stdout || 'no output').slice(0, 400)}`);
      err.usage = usage;
      throw err;
    }
    return { output, usage, raw: { exit: res.status } };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function probe() {
  const v = probeCmd(BIN(), ['--version']);
  if (v.error) return { installed: false, signed_in: null, version: '' };
  const s = probeCmd(BIN(), ['login', 'status']);
  return { installed: true, signed_in: s.status === 0 && !/not logged in/i.test(s.out), version: v.out.split('\n')[0].replace(/^codex(-cli)?\s*/i, '') };
}

module.exports = { run, probe, strictSchema };
