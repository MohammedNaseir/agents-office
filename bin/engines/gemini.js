'use strict';
// Google Gemini CLI. No output-schema flag: the schema goes into the prompt, the JSON object is
// pulled out of the answer, checked against the schema and, if it does not fit, asked for once more.
const { spawnSync } = require('child_process');
const { childEnv, probeCmd } = require('./index');
const { validate } = require('./schema');

const BIN = () => process.env.OFFICE_GEMINI_BIN || 'gemini';

// One JSON object out of the model's text: the whole text, a ```json fence, or the outermost braces.
function extractJson(text) {
  const s = String(text || '').trim();
  const tries = [s];
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(s.slice(a, b + 1));
  for (const t of tries) { try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* next */ } }
  return null;
}

// Token counts from stats; the exact shape is read defensively until seen with a real account.
function tokensOf(stats) {
  const sum = { input: 0, output: 0, cache_read: 0 };
  const add = (t) => {
    if (!t || typeof t !== 'object') return;
    const cached = t.cached ?? t.cached_content ?? t.cache_read ?? 0;
    sum.cache_read += cached;
    sum.input += Math.max(0, (t.prompt ?? t.input ?? t.input_tokens ?? 0) - cached);
    sum.output += (t.candidates ?? t.output ?? t.output_tokens ?? 0);
  };
  const models = stats?.models;
  if (models && typeof models === 'object') for (const m of Object.values(models)) add(m?.tokens || m);
  else add(stats?.tokens || stats);
  return sum;
}

function once(prompt, { cwd, model, timeoutMs }) {
  const args = ['-p', '', '-o', 'json', '--approval-mode', 'plan', '--skip-trust'];
  if (model) args.push('-m', model);
  const res = spawnSync(BIN(), args, { cwd, input: prompt, env: childEnv(), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const minutes = Math.round(timeoutMs / 60_000);
  if (res.error?.code === 'ENOENT') throw new Error('Gemini غير مثبّت على هذا الجهاز (الأمر gemini غير موجود). ثبّته وسجّل الدخول، ثم افحص بالأمر: office doctor');
  if (res.error?.code === 'ETIMEDOUT') throw new Error(`Gemini لم ينهِ العمل خلال ${minutes} دقيقة فأُوقف. جرّب مرة أخرى، أو اختر نموذجاً أخف لهذا الموظف.`);
  if (res.error) throw new Error(`gemini did not run: ${res.error.message}`);
  const text = `${res.stderr || ''}${res.stdout || ''}`;
  if (res.status !== 0 && /not logged in|log ?in|unauthori[sz]ed|\b401\b|api key|authenticat|credentials/i.test(text.slice(0, 3000))) throw new Error('Gemini غير مسجّل الدخول. شغّل الأمر gemini مرة واحدة وسجّل الدخول، ثم افحص بالأمر: office doctor');
  const envelope = extractJson(res.stdout);
  if (!envelope || typeof envelope.response !== 'string') {
    if (res.status !== 0) throw new Error(`gemini run failed (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(0, 400)}`);
    throw new Error(`gemini returned no JSON envelope: ${(res.stdout || res.stderr || '').slice(0, 400)}`);
  }
  return { response: envelope.response, stats: envelope.stats };
}

function run({ agent, prompt, schema, cwd, tools, model, timeoutMs }) {
  const ask = `${prompt}\n\n---\nأجب بكائن JSON واحد فقط يطابق هذا المخطط، بلا أي نص قبله أو بعده وبلا علامات markdown. Answer with exactly one JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(schema)}\n`;
  const total = { input: 0, output: 0, cache_read: 0, cache_write: 0, cost_usd: null, model: model || 'default', turns: null, seconds: 0 };
  const started = Date.now();
  let problem = '';
  let last = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = attempt === 0 ? ask : `${ask}\nإجابتك السابقة لم تطابق المخطط (${problem}). أعد الإجابة الآن بكائن JSON واحد صحيح فقط.\nYour previous answer did not fit the schema (${problem}). Answer again with one valid JSON object only.\n`;
    let r;
    try { r = once(text, { cwd, model, timeoutMs }); } catch (err) { err.usage = err.usage || { ...total, seconds: Math.round((Date.now() - started) / 1000) }; throw err; }
    const t = tokensOf(r.stats);
    total.input += t.input; total.output += t.output; total.cache_read += t.cache_read;
    last = r.response;
    const value = extractJson(last);
    problem = value ? validate(schema, value) : 'the answer is not a JSON object';
    if (!problem) { total.seconds = Math.round((Date.now() - started) / 1000); return { output: value, usage: total, raw: { attempts: attempt + 1 } }; }
  }
  total.seconds = Math.round((Date.now() - started) / 1000);
  const err = new Error(`Gemini لم يعطِ إجابة بالشكل المطلوب بعد محاولتين (${problem}): ${last.slice(0, 200)}`);
  err.usage = total;
  throw err;
}

function probe() {
  const v = probeCmd(BIN(), ['--version']);
  if (v.error) return { installed: false, signed_in: null, version: '' };
  return { installed: true, signed_in: null, version: v.out.split('\n')[0] };
}

module.exports = { run, probe, extractJson };
