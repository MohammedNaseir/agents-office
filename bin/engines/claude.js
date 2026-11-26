'use strict';
// Claude Code: `claude -p` with the structured-output flag. Moved here unchanged from run-agent.js.
const { spawnSync } = require('child_process');
const { childEnv, probeCmd } = require('./index');

const BIN = () => process.env.OFFICE_CLAUDE_BIN || 'claude';

function run({ agent, prompt, schema, cwd, tools, model, timeoutMs }) {
  const args = [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(schema),
    // The hard limit: only these tools exist for the agent. An empty list means no tools.
    '--tools', (tools || []).join(','),
    // Anything not plainly allowed is refused instead of asked: reads stay inside cwd.
    '--permission-mode', 'dontAsk',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--no-session-persistence',
  ];
  if (model) args.push('--model', model);

  const res = spawnSync(BIN(), args, { cwd, input: prompt, env: childEnv(), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const minutes = Math.round(timeoutMs / 60_000);
  // Said in the owner's words: these are the first things a new office runs into.
  if (res.error?.code === 'ENOENT') throw new Error('Claude Code غير مثبّت على هذا الجهاز (الأمر claude غير موجود). ثبّته وسجّل الدخول، ثم افحص بالأمر: office doctor');
  if (res.error?.code === 'ETIMEDOUT') throw new Error(`Claude لم ينهِ العمل خلال ${minutes} دقيقة فأُوقف. جرّب مرة أخرى، أو اختر نموذجاً أخف لهذا الموظف.`);
  if (res.error) throw new Error(`claude did not run: ${res.error.message}`);
  if (res.status !== 0 && /log ?in|logged in|authenticat|unauthori[sz]ed|\/login|api key/i.test(`${res.stderr}${res.stdout}`.slice(0, 2000))) throw new Error('Claude Code غير مسجّل الدخول على هذا الجهاز. شغّل الأمر claude مرة واحدة وسجّل الدخول، ثم افحص بالأمر: office doctor');
  let out;
  try {
    out = JSON.parse(res.stdout);
  } catch {
    throw new Error(`claude returned no JSON (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(0, 400)}`);
  }
  const u = out.usage || {};
  const usage = {
    input: u.input_tokens || 0, output: u.output_tokens || 0, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0,
    cost_usd: out.total_cost_usd ?? null,
    model: Object.keys(out.modelUsage || {}).join('+') || model || 'default', turns: out.num_turns ?? null, seconds: Math.round((out.duration_ms || 0) / 1000),
  };
  // A failed call is counted too (the monitor reads the usage file): the error carries its usage.
  if (out.is_error || !out.structured_output) {
    const err = new Error(`claude run failed (${out.subtype || 'no output'}): ${String(out.result || '').slice(0, 400)}`);
    err.usage = usage;
    throw err;
  }
  return { output: out.structured_output, usage, raw: out };
}

function probe() {
  const v = probeCmd(BIN(), ['--version']);
  if (v.error) return { installed: false, signed_in: null, version: '' };
  const a = probeCmd(BIN(), ['auth', 'status']);
  return { installed: true, signed_in: a.status === 0, version: v.out.split('\n')[0] };
}

module.exports = { run, probe };
