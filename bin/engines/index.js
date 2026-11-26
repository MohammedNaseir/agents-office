'use strict';
// Which account an agent runs on. Each adapter exports
//   run({ agent, prompt, schema, cwd, tools, model, timeoutMs }) -> { output, usage, raw }
//   probe() -> { installed, signed_in (true|false|null), version }
// `output` is the parsed object that matches the runner's schema; usage is
// { input, output, cache_read, cache_write, cost_usd | null } (a Claude run may add model, turns, seconds).
const NAMES = ['claude', 'codex', 'gemini'];
const LABELS = { claude: 'Claude', codex: 'ChatGPT (Codex)', gemini: 'Gemini (تجريبي)' };
const EXPERIMENTAL = { claude: false, codex: false, gemini: true };
const DEFAULT = 'claude';

const valid = (name) => (NAMES.includes(name) ? name : '');
const adapter = (name) => require(`./${valid(name) || DEFAULT}.js`);
const list = () => NAMES.map((id) => ({ id, label: LABELS[id], experimental: EXPERIMENTAL[id] }));

// The engine an agent runs on: the owner's choice for it, else its own config, else the office's, else claude.
function resolve({ choice, own, office } = {}) { return valid(choice) || valid(own) || valid(office) || DEFAULT; }

// The model tiers ('' default, opus, sonnet, haiku) mean something on every engine. Claude takes
// them as they are; the others read config.engines.<name>.models. No mapping: no model flag.
function modelFor(name, tier, config) {
  if (name === 'claude') return tier || '';
  return (tier && config?.engines?.[name]?.models?.[tier]) || '';
}

// What a run is counted as. Claude reports real dollars. The others report tokens only: an estimate
// when config.engines.<name>.usd_per_mtok = { input, output } is set, else 0 and "not priced".
function priceOf(name, usage, config) {
  if (name === 'claude') return { cost_usd: usage.cost_usd ?? null, priced: usage.cost_usd !== null && usage.cost_usd !== undefined, estimated: false };
  const p = config?.engines?.[name]?.usd_per_mtok;
  if (p && (Number(p.input) > 0 || Number(p.output) > 0)) {
    const cost = ((usage.input + usage.cache_read + usage.cache_write) * (Number(p.input) || 0) + usage.output * (Number(p.output) || 0)) / 1e6;
    return { cost_usd: Number(cost.toFixed(6)), priced: true, estimated: true };
  }
  return { cost_usd: 0, priced: false, estimated: false };
}

// The environment an agent's process gets: no secret from .env and no GitHub token.
function childEnv() {
  return { HOME: process.env.HOME || require('os').homedir(), PATH: process.env.PATH, LANG: process.env.LANG || 'C.UTF-8', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}), ...(process.env.USER ? { USER: process.env.USER } : {}) };
}

// Runs `<bin> <args>` for the probes: installed = it started.
function probeCmd(bin, args, timeout = 20_000) {
  const r = require('child_process').spawnSync(bin, args, { encoding: 'utf8', timeout, env: childEnv() });
  return { error: r.error, status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

module.exports = { NAMES, LABELS, EXPERIMENTAL, DEFAULT, valid, adapter, list, resolve, modelFor, priceOf, childEnv, probeCmd };
