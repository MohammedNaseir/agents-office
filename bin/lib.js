'use strict';
// Shared helpers for the agents office: paths, config, .env, time, state and alerts.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const P = {
  root: ROOT,
  env: path.join(ROOT, '.env'),
  auth: path.join(ROOT, 'state', 'auth.json'),
  config: path.join(ROOT, 'config', 'office.json'),
  agents: path.join(ROOT, 'agents'),
  collectors: path.join(ROOT, 'collectors'),
  state: path.join(ROOT, 'state'),
  inbox: path.join(ROOT, 'state', 'inbox'),
  alerts: path.join(ROOT, 'state', 'alerts.json'),
  status: path.join(ROOT, 'state', 'status.json'),
  settings: path.join(ROOT, 'state', 'settings.json'),
  decisions: path.join(ROOT, 'state', 'decisions.json'),
  usage: path.join(ROOT, 'state', 'usage.jsonl'),
  usageSummary: path.join(ROOT, 'state', 'usage-summary.json'),
  requests: path.join(ROOT, 'state', 'requests'),
  notes: path.join(ROOT, 'state', 'notes.json'),
  workspace: path.join(ROOT, 'workspace'),
  changes: path.join(ROOT, 'state', 'changes.jsonl'),
  company: path.join(ROOT, 'workspace', '_office', 'company.md'),
  priorities: path.join(ROOT, 'workspace', '_office', 'priorities.md'),
  reports: path.join(ROOT, 'reports'),
  logs: path.join(ROOT, 'logs'),
  mirrors: path.join(ROOT, 'mirrors'),
  work: path.join(ROOT, 'work'),
  version: path.join(ROOT, 'VERSION'),
  locks: path.join(ROOT, 'state', 'locks'),
};

const engines = require('./engines');

const ALERT_SHOWN_HOURS = 48; // an alert leaves the screen this long after it was last seen
const ALERT_KEPT_DAYS = 30; // and its key is forgotten (so it could alert again) after this

// Models the owner may pick from the page. '' is the CLI default (the strongest and heaviest).
const MODELS = [
  { id: '', label: 'الافتراضي (الأقوى)' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku (الأخف)' },
];
const DECISION_KEPT_DAYS = 30; // an answered decision keeps reaching its agent for this long
const OPEN_DECISIONS_PER_AGENT = 8;

// config/office.json is the fixed part; state/settings.json holds what the owner changes from
// the page (model, on/off and a note per agent, the daily budget). A config "locked" agent
// cannot be switched on from the page.
function loadSettings() {
  const s = readJson(P.settings, {});
  return { agents: s.agents || {}, daily_budget_usd: s.daily_budget_usd ?? null, daily_runs: s.daily_runs ?? null };
}

// What an agent may read, as the owner can set it from the page: nothing, or a read-only copy of
// one project. Rebuilt on every loadConfig() from config.projects (same object, so callers that
// hold a reference keep seeing the current keys).
const READS = { none: { tools: [], workdir: null } };
const PROJECT_TOOLS = ['Read', 'Grep', 'Glob'];
const DEPARTMENTS = { dev: 'البرمجة', desk: 'الإدارة', marketing: 'التسويق', design: 'التصميم' };
const MAX_AGENTS = 20;

// «يومياً 08:00 و 16:30», «كل 3 ساعات», «كل ساعة», «عند الطلب».
function scheduleInfo(schedule) {
  const sc = schedule || {};
  if (sc.on_demand) return { label: 'عند الطلب', on_demand: true, every: null };
  if (Array.isArray(sc.daily) && sc.daily.length) return { label: `يومياً ${sc.daily.join(' و ')}`, on_demand: false, every: 24 / sc.daily.length };
  const h = Number(sc.every_hours);
  if (h > 0) return { label: h === 1 ? 'كل ساعة' : `كل ${h} ساعات`, on_demand: false, every: h };
  return { label: 'عند الطلب', on_demand: true, every: null };
}

function loadConfig() {
  const config = JSON.parse(fs.readFileSync(P.config, 'utf8'));
  const settings = loadSettings();
  config.owner = config.owner || { name: '' };
  config.projects = (config.projects || []).map((p) => ({ id: p.id, name: p.name || p.id, repos: p.repos || [] }));
  config.github = config.github || {};
  config.timezone = config.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  for (const k of Object.keys(READS)) if (k !== 'none') delete READS[k];
  for (const p of config.projects) READS[p.id] = { tools: [...PROJECT_TOOLS], workdir: `mirrors/${p.id}` };
  for (const a of config.agents) {
    const own = settings.agents[a.id] || {};
    const sch = scheduleInfo(a.schedule);
    a.enabled = a.enabled !== false;
    a.project = a.project || '';
    if (a.project && READS[a.project]) { a.tools = [...READS[a.project].tools]; a.workdir = READS[a.project].workdir; }
    else { a.tools = a.tools || []; a.workdir = a.workdir || undefined; }
    a.schedule_label = sch.label;
    a.on_demand = sch.on_demand;
    a.expected_every_hours = sch.every;
    a.timeout_minutes = a.timeout_minutes || 15;
    a.model = MODELS.some((m) => m.id === own.model) ? own.model : a.default_model || '';
    a.note = own.note || '';
    // The account the agent runs on: the owner's choice for it (the page), else its own config, else the office's, else claude.
    a.engine_choice = engines.valid(own.engine);
    a.engine_config = engines.valid(a.engine);
    a.engine = engines.resolve({ choice: a.engine_choice, own: a.engine_config, office: config.engine });
    if (!a.locked && own.enabled === false) a.enabled = false;
    // Permissions granted or narrowed on the page.
    if (READS[own.reads]) { a.tools = [...READS[own.reads].tools]; a.workdir = READS[own.reads].workdir || undefined; }
    if (own.web === true && !a.no_model) a.tools = [...new Set([...(a.tools || []), 'WebSearch'])];
    a.permissions = {
      reads: Object.keys(READS).find((k) => READS[k].workdir === (a.workdir || null) && k !== 'none') || ((a.tools || []).includes('Read') ? 'other' : 'none'),
      web: (a.tools || []).includes('WebSearch'),
    };
  }
  config.daily_budget_usd = settings.daily_budget_usd ?? config.daily_budget_usd ?? null;
  config.daily_runs = Number(settings.daily_runs ?? config.daily_runs) > 0 ? Math.floor(Number(settings.daily_runs ?? config.daily_runs)) : null;
  config.engine = engines.valid(config.engine) || engines.DEFAULT;
  config.engines = config.engines && typeof config.engines === 'object' ? config.engines : {};
  for (const a of config.agents) a.model_name = engines.modelFor(a.engine, a.model, config);
  return config;
}

// The company memory: one page every agent reads on every run (who the owner is, the projects,
// standing preferences). The owner edits it on the page.
const COMPANY_CHARS = 8000;
const readCompany = () => (fs.existsSync(P.company) ? fs.readFileSync(P.company, 'utf8') : '');
// What the office works on this week: written by the general manager, read by every agent
// before it plans, so that they all pull the same way.
const PRIORITIES_CHARS = 2500;
const readPriorities = () => (fs.existsSync(P.priorities) ? fs.readFileSync(P.priorities, 'utf8') : '');
function writePriorities(text) {
  fs.mkdirSync(path.dirname(P.priorities), { recursive: true });
  fs.writeFileSync(P.priorities, String(text).slice(0, PRIORITIES_CHARS));
}
function writeCompany(text) {
  fs.mkdirSync(path.dirname(P.company), { recursive: true });
  fs.writeFileSync(P.company, String(text).slice(0, COMPANY_CHARS));
}

function saveSettings(change) {
  return withStateLock(() => {
    const s = loadSettings();
    change(s);
    writeJson(P.settings, s);
    return s;
  });
}

function agentConfig(id) {
  const agent = loadConfig().agents.find((a) => a.id === id);
  if (!agent) throw new Error(`unknown agent: ${id}`);
  return agent;
}

// .env is read here so a manual run behaves like a timer run. Values never reach an agent.
function loadEnv(file = P.env) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

// Date and time in the office time zone, for report folders and file names.
function localParts(date = new Date()) {
  const tz = loadConfig().timezone;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'long',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === '24' ? '00' : parts.hour}${parts.minute}`,
    weekday: parts.weekday,
  };
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Short lock around the files several agents share (alerts, status, inboxes).
function withStateLock(fn) {
  const dir = path.join(P.locks, 'state.lock.d');
  fs.mkdirSync(P.locks, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs.mkdirSync(dir);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const age = Date.now() - (fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 60_000) fs.rmSync(dir, { recursive: true, force: true });
      else if (i > 300) throw new Error('state lock is held too long');
      else sleepMs(100);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function agentStateFile(id) {
  return path.join(P.state, `${id}.json`);
}

function readAgentState(id) {
  return readJson(agentStateFile(id), { id });
}

function updateAgentState(id, patch) {
  const next = { ...readAgentState(id), ...patch, id };
  writeJson(agentStateFile(id), next);
  return next;
}

// Adds alerts under stable keys. Returns only the ones never seen before.
function mergeAlerts(agentId, alerts) {
  const now = new Date().toISOString();
  return withStateLock(() => {
    const store = readJson(P.alerts, {});
    const fresh = [];
    for (const a of alerts) {
      if (!a || !a.key || !a.title) continue;
      const key = String(a.key).slice(0, 300);
      if (store[key]) {
        store[key].last_seen = now;
        continue;
      }
      store[key] = {
        key,
        agent: a.agent || agentId,
        level: a.level === 'urgent' ? 'urgent' : 'info',
        title: String(a.title).slice(0, 200),
        detail: String(a.detail || '').slice(0, 600),
        url: /^https:\/\//.test(a.url || '') ? a.url : '',
        first_seen: now,
        last_seen: now,
        dismissed: false,
      };
      fresh.push(store[key]);
    }
    const cutoff = Date.now() - ALERT_KEPT_DAYS * 86_400_000;
    for (const [key, a] of Object.entries(store)) {
      if (Date.parse(a.last_seen) < cutoff) delete store[key];
    }
    writeJson(P.alerts, store);
    return fresh;
  });
}

const STALE_GRACE_MS = 5_000;

// True while a run of this agent holds its lock: state/locks/<id>.lock holds the pid of the
// process running it (written by the scheduler, or by `office run`). No flock: macOS lacks it.
function lockHeld(id) {
  let pid;
  try { pid = parseInt(fs.readFileSync(path.join(P.locks, `${id}.lock`), 'utf8'), 10); } catch { return false; }
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

// Questions an agent puts to the owner. Kept under a stable key so a question is asked once;
// the answer is given on the page and reaches the agent on its next runs.
function mergeDecisions(agentId, list) {
  const now = new Date().toISOString();
  return withStateLock(() => {
    const store = readJson(P.decisions, {});
    let open = Object.values(store).filter((d) => d.agent === agentId && !d.answer).length;
    for (const d of list || []) {
      if (!d || !d.key || !d.question) continue;
      const key = `${agentId}:${String(d.key).replace(new RegExp(`^${agentId}:`), '')}`.slice(0, 200);
      if (store[key]) { store[key].last_seen = now; continue; }
      if (open >= OPEN_DECISIONS_PER_AGENT) continue;
      store[key] = { key, agent: agentId, question: String(d.question).slice(0, 300), context: String(d.context || '').slice(0, 600), asked_at: now, last_seen: now, answer: null, note: '', answered_at: null, apply: d.apply || null };
      open++;
    }
    const cutoff = Date.now() - DECISION_KEPT_DAYS * 86_400_000;
    for (const [key, d] of Object.entries(store)) {
      if (Date.parse(d.answered_at || d.last_seen) < cutoff) delete store[key];
    }
    writeJson(P.decisions, store);
  });
}

function answerDecision(key, answer, note) {
  return withStateLock(() => {
    const store = readJson(P.decisions, {});
    if (!store[key]) return false;
    Object.assign(store[key], { answer, note: String(note || '').slice(0, 500), answered_at: new Date().toISOString() });
    writeJson(P.decisions, store);
    return store[key];
  });
}

// The owner's answer to a question, from the page: recorded.
function decide(key, answer, note) {
  const decided = answerDecision(key, answer, note);
  if (!decided) return false;
  logChange('owner', String(key).split(':')[0], `قرار (${{ yes: 'موافق', no: 'لا', later: 'أجّل' }[answer]}): ${String(decided.question).slice(0, 100)}`);
  return decided;
}

// A plain record of what was changed and by whom (the owner on the page, or an agent in its
// run), so the page can answer "what did we change here?".
const CHANGES_SHOWN = 60;
function logChange(by, agent, text) {
  fs.appendFileSync(P.changes, `${JSON.stringify({ at: new Date().toISOString(), by, agent: agent || '', text: String(text).slice(0, 200) })}\n`);
}
function recentChanges() {
  if (!fs.existsSync(P.changes)) return [];
  return fs.readFileSync(P.changes, 'utf8').split('\n').filter(Boolean).slice(-CHANGES_SHOWN).map((l) => JSON.parse(l)).reverse();
}

// Each agent's workspace: workspace/<id>/ (also reachable as agents/<id>/workspace). Plans and
// drafts live here as text files. The agent writes them through its run, the owner through the
// page; nothing here is inside a project repository.
const FILE_CHARS = 30000;
const FILES_PER_AGENT = 60;
const FILE_PATH = /^[\p{L}\p{N}][\p{L}\p{N}._ -]*(\/[\p{L}\p{N}][\p{L}\p{N}._ -]*){0,3}\.(md|txt)$/u;

// What each member of the marketing and design team may write in the shared folder (SPEC §11).
// Fixed here, by agent id, not in the config: <b> is any brand folder. The owner on the page and
// a lead's archiving are not bound by these (see writeWorkspaceFile, archiveWorkspaceFile).
const B = '[a-z0-9-]+';
const SHARED_WRITES = {
  marketing: [`^${B}/brand\\.md$`, `^${B}/calendar\\.md$`, `^${B}/plans/[^/]+\\.md$`, `^${B}/ideas/[^/]+\\.md$`, `^${B}/posts/[^/]+/brief\\.md$`, '^board\\.md$'],
  writer: [`^${B}/posts/[^/]+/copy\\.md$`],
  social: [`^${B}/calendar\\.md$`],
  analyst: [`^${B}/analysis/[^/]+\\.md$`],
  design: ['^production\\.md$'],
  designer: [`^${B}/posts/[^/]+/design\\.md$`],
  editor: [`^${B}/posts/[^/]+/script\\.md$`],
};
const SHARE_NAME = /^[a-z0-9-]{1,40}$/;
const SHARED_FILES = 400;

// Where an agent's files live: workspace/<id>/, or, for an agent with "share": "<name>" in the
// config, the folder of its team, workspace/_teams/<name>/, which every member sees in full and
// each writes only by its role.
function workspaceOf(agentId) {
  const agent = JSON.parse(fs.readFileSync(P.config, 'utf8')).agents.find((a) => a.id === agentId);
  if (agent?.share && SHARE_NAME.test(agent.share)) return { base: path.join(P.workspace, '_teams', agent.share), sees: null, writes: SHARED_WRITES[agentId] || [], shared: true };
  return { base: path.join(P.workspace, agentId), sees: null, writes: null, shared: false };
}

function workspaceFile(agentId, relative) {
  const { base, sees } = workspaceOf(agentId);
  const rel = String(relative || '').trim();
  if (!FILE_PATH.test(rel) || rel.includes('..') || rel.length > 160) return null;
  if (sees && !sees.some((prefix) => rel.startsWith(prefix))) return null;
  const file = path.join(base, rel);
  return file.startsWith(base + path.sep) ? file : null;
}

function listWorkspace(agentId) {
  const { base, sees } = workspaceOf(agentId);
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !e.name.startsWith('.') && !['assets', 'final', 'node_modules', 'archive'].includes(e.name)) walk(p, depth + 1);
      else if (e.isFile() && /\.(md|txt)$/.test(e.name) && e.name !== 'CLAUDE.md' && (!sees || sees.some((prefix) => path.relative(base, p).startsWith(prefix)))) out.push({ path: path.relative(base, p), size: fs.statSync(p).size, modified: fs.statSync(p).mtime.toISOString() });
    }
  };
  walk(base, 0);
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

// The owner, on the page, may edit any file of the agent; an agent only writes its own.
function writeWorkspaceFile(agentId, relative, content, byAgent = false) {
  const file = workspaceFile(agentId, relative);
  if (!file) return 'اسم ملف غير صالح أو خارج مجلد هذا الوكيل';
  const { writes } = workspaceOf(agentId);
  if (byAgent && writes && !writes.some((rule) => new RegExp(rule).test(String(relative).trim()))) return 'هذا الملف ليس من ملفات هذا الوكيل';
  if (!fs.existsSync(file) && listWorkspace(agentId).length >= (workspaceOf(agentId).shared ? SHARED_FILES : FILES_PER_AGENT)) return 'المجلد ممتلئ: احذف ملفات قديمة أولاً';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(content).slice(0, FILE_CHARS));
  return '';
}

function deleteWorkspaceFile(agentId, relative, byAgent = false) {
  const { writes } = workspaceOf(agentId);
  if (byAgent && writes && !writes.some((rule) => new RegExp(rule).test(String(relative).trim()))) return;
  const file = workspaceFile(agentId, relative);
  if (file && fs.existsSync(file)) fs.rmSync(file);
}

// Archiving takes a file out of everyone's sight without losing it: it moves to
// archive/<date>/<same path> under the same base, which no agent sees. An agent archives its
// own files; one that leads a team archives anything it sees; the owner, on the page, any file. Returns '' when done.
function archiveWorkspaceFile(agentId, relative, byAgent = false) {
  const rel = String(relative || '').trim();
  const file = workspaceFile(agentId, rel);
  if (!file || !fs.existsSync(file)) return 'ملف غير موجود';
  const { base, writes } = workspaceOf(agentId);
  const leads = Boolean(loadConfig().agents.find((a) => a.id === agentId)?.team?.length);
  if (byAgent && !leads && writes && !writes.some((rule) => new RegExp(rule).test(rel))) return 'هذا الملف ليس من ملفات هذا الوكيل';
  const day = new Date().toISOString().slice(0, 10);
  let target = path.join(base, 'archive', day, rel);
  if (fs.existsSync(target)) target = target.replace(/(\.[a-z]+)$/, `-${Date.now().toString(36)}$1`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(file, target);
  return '';
}

// Every archive of the office, for the page: each shared team folder (one root) and each agent's own.
function archiveRoots() {
  const roots = [];
  const teams = path.join(P.workspace, '_teams');
  if (fs.existsSync(teams)) for (const name of fs.readdirSync(teams)) roots.push({ key: `team:${name}`, label: name === 'content' ? 'التسويق والتصميم' : name, base: path.join(teams, name) });
  if (fs.existsSync(P.workspace)) for (const id of fs.readdirSync(P.workspace).filter((d) => !d.startsWith('_'))) roots.push({ key: id, label: loadConfig().agents.find((a) => a.id === id)?.person || id, base: path.join(P.workspace, id) });
  return roots;
}
function listAllArchive() {
  const out = [];
  for (const root of archiveRoots()) {
    const top = path.join(root.base, 'archive');
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else { const [day, ...rest] = path.relative(top, p).split(path.sep); if (rest.length) out.push({ root: root.key, where: root.label, day, path: rest.join('/') }); }
      }
    };
    walk(top);
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || a.path.localeCompare(b.path)).slice(0, 400);
}
// Puts archived files back where they were: one file, or everything (`item` null). A file whose
// place is taken again stays in the archive. Returns how many went back and how many stayed.
function restoreArchive(item) {
  const roots = archiveRoots();
  let back = 0, kept = 0;
  for (const f of listAllArchive()) {
    if (item && !(f.root === item.root && f.day === item.day && f.path === item.path)) continue;
    const base = roots.find((r) => r.key === f.root).base;
    const from = path.join(base, 'archive', f.day, f.path), to = path.join(base, f.path);
    if (!from.startsWith(path.join(base, 'archive') + path.sep) || fs.existsSync(to)) { kept++; continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    back++;
    for (let d = path.dirname(from); d !== path.join(base, 'archive') && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
  }
  return { back, kept };
}

// An agent's standing brief (agents/<id>/instructions.md), for the owner to read and change.
const INSTRUCTIONS_CHARS = 20000;
const readInstructions = (id) => { const f = path.join(P.agents, id, 'instructions.md'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
function writeInstructions(id, text) {
  const clean = String(text).slice(0, INSTRUCTIONS_CHARS);
  if (clean.trim().length < 40) return 'التكليف قصير جداً: الوكيل بدون تكليف ما بيعرف شغله';
  fs.writeFileSync(path.join(P.agents, id, 'instructions.md'), clean);
  return '';
}
function listArchive(agentId) {
  const { base, sees } = workspaceOf(agentId);
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { const rel = path.relative(path.join(base, 'archive'), p); const [day, ...rest] = rel.split(path.sep); if (!sees || sees.some((prefix) => rest.join('/').startsWith(prefix))) out.push({ day, path: rest.join('/') }); }
    }
  };
  walk(path.join(base, 'archive'));
  return out.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 200);
}

// The owner's quick notes: a reminder (with or without a time), a to-do of his own, or an order
// to an agent. Each may be addressed to one agent ('' = the office in general).
const NOTE_KINDS = ['reminder', 'todo', 'order'];
const NOTE_KEPT_DAYS = 7; // a finished note stays visible this long

function changeNotes(change) {
  return withStateLock(() => {
    const notes = readJson(P.notes, []);
    const result = change(notes);
    const cutoff = Date.now() - NOTE_KEPT_DAYS * 86_400_000;
    writeJson(P.notes, notes.filter((n) => !n.done_at || Date.parse(n.done_at) >= cutoff));
    return result;
  });
}

// `from` is set when a lead agent hands a task to someone in its team; `batch` ties the tasks of
// one hand-out together; `system` marks the office's own message to the lead when they are done.
function addNote({ agent, kind, text, remind_at, from = '', batch = '', system = false }) {
  const note = {
    id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    agent: agent || '', kind, text: String(text).trim().slice(0, system ? 8000 : 600), from, batch, system,
    remind_at: remind_at || null, created_at: new Date().toISOString(), done_at: null, done_by: '', alerted: false,
  };
  changeNotes((notes) => { notes.push(note); });
  return note;
}

function finishNotes(ids, by) {
  return changeNotes((notes) => {
    for (const n of notes) if (ids.includes(n.id) && !n.done_at) Object.assign(n, { done_at: new Date().toISOString(), done_by: by });
  });
}

// An agent's answers to the owner's orders: stored on the order itself, which closes it.
function replyToOrders(agentId, replies) {
  return changeNotes((notes) => {
    const done = [];
    for (const r of replies || []) {
      const n = notes.find((x) => x.id === r.id && x.agent === agentId && x.kind === 'order' && !x.done_at);
      if (!n || !String(r.reply || '').trim()) continue;
      Object.assign(n, { reply: String(r.reply).trim().slice(0, 4000), done_at: new Date().toISOString(), done_by: agentId });
      done.push(n.id);
    }
    return done;
  });
}

const allNotes = () => readJson(P.notes, []).sort((a, b) => b.created_at.localeCompare(a.created_at));

// A reminder whose time has come becomes an alert, once (on the screen).
function raiseDueReminders(config) {
  const due = allNotes().filter((n) => n.kind === 'reminder' && n.remind_at && !n.done_at && !n.alerted && Date.parse(n.remind_at) <= Date.now());
  if (!due.length) return;
  const fallback = config.agents.find((a) => a.id === 'manager')?.id || config.agents[0].id;
  mergeAlerts(fallback, due.map((n) => ({ key: `reminder:${n.id}`, level: 'urgent', agent: n.agent || fallback, title: `تذكير: ${n.text.slice(0, 150)}` })));
  changeNotes((notes) => { for (const n of notes) if (due.some((d) => d.id === n.id)) n.alerted = true; });
}

const allDecisions = () => Object.values(readJson(P.decisions, {})).sort((a, b) => b.asked_at.localeCompare(a.asked_at));

function activeAlerts() {
  const cutoff = Date.now() - ALERT_SHOWN_HOURS * 3_600_000;
  return Object.values(readJson(P.alerts, {}))
    .filter((a) => !a.dismissed && Date.parse(a.last_seen) >= cutoff)
    .sort((a, b) => (a.level === b.level ? b.first_seen.localeCompare(a.first_seen) : a.level === 'urgent' ? -1 : 1));
}

// The one file the office page reads.
const readVersion = () => (fs.existsSync(P.version) ? fs.readFileSync(P.version, 'utf8').trim() : '');

function buildStatus() {
  const config = loadConfig();
  raiseDueReminders(config);
  const alerts = activeAlerts();
  const todayUse = usageToday(config.timezone);
  const agents = config.agents.map((a) => {
    const s = readAgentState(a.id);
    // A run that was killed (stop, timeout, reboot) never wrote its end: show it as an error.
    const limit = ((a.timeout_minutes || 15) + 5) * 60_000;
    if (s.status === 'running' && !lockHeld(a.id) && Date.now() - Date.parse(s.last_run_started) > STALE_GRACE_MS) {
      s.status = 'error';
      s.error = 'التشغيل انقطع قبل أن ينتهي';
    } else if (s.status === 'running' && Date.now() - Date.parse(s.last_run_started) > limit) {
      s.status = 'error';
      s.error = 'التشغيل تجاوز الوقت المسموح';
    }
    return {
      id: a.id,
      person: a.person || a.name,
      name: a.name,
      room: a.room,
      model: a.model, engine: a.engine, engine_choice: a.engine_choice,
      note: a.note,
      locked: a.locked || '',
      project: a.project || '', permissions: a.permissions,
      access: { tools: a.tools || [], reads_folder: a.workdir || '', timeout_minutes: a.timeout_minutes || null },
      on_demand: Boolean(a.on_demand), lead: a.lead || '', team: a.team || [],
      files: listWorkspace(a.id), archived: listArchive(a.id).length, shared: Boolean(a.share),
      schedule: a.schedule_label,
      enabled: a.enabled,
      status: a.enabled ? s.status || 'idle' : 'disabled',
      last_run_started: s.last_run_started || null,
      last_run_finished: s.last_run_finished || null,
      summary: s.summary || '',
      last_report: s.last_report || null,
      handoff: s.handoff || null,
      error: s.error || '',
      alerts: alerts.filter((x) => x.agent === a.id).map((x) => x.key),
    };
  });
  const status = {
    generated_at: new Date().toISOString(), timezone: config.timezone, agents, alerts,
    owner_name: config.owner.name || '', projects: config.projects, features: config.features || {}, version: readVersion(),
    decisions: allDecisions(), notes: allNotes(), models: MODELS, changes: recentChanges(),
    password_is_initial: Boolean(readJson(P.auth, {}).initial),
    company: readCompany(), priorities: readPriorities(), archive: listAllArchive(), departments: DEPARTMENTS, max_agents: MAX_AGENTS,
    engine: config.engine, engines: engines.list(), daily_runs: config.daily_runs,
    usage: { ...readJson(P.usageSummary, {}), daily_budget_usd: config.daily_budget_usd, today_runs: todayUse.runs, by_engine_today: todayUse.by_engine },
  };
  withStateLock(() => writeJson(P.status, status));
  return status;
}

// What the office's agents used since midnight, office time (state/usage.jsonl, one row per model
// call): the number of calls, and per engine the calls, tokens and dollars (priced calls only).
function usageToday(tz, date = new Date()) {
  const out = { runs: 0, by_engine: {} };
  if (!fs.existsSync(P.usage)) return out;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = day.format(date);
  for (const line of fs.readFileSync(P.usage, 'utf8').split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; } // a half-written line
    if (day.format(new Date(r.at)) !== today) continue;
    out.runs++;
    const e = out.by_engine[r.engine || 'claude'] ||= { runs: 0, tokens: 0, usd: 0, priced_runs: 0 };
    e.runs++; e.tokens += (r.input || 0) + (r.output || 0) + (r.cache_write || 0); e.usd += r.cost_usd || 0;
    if (r.priced !== false) e.priced_runs++; // rows from before engines were all Claude, which reports dollars
  }
  for (const e of Object.values(out.by_engine)) e.usd = Number(e.usd.toFixed(4));
  return out;
}

function log(id, message) {
  fs.mkdirSync(P.logs, { recursive: true });
  const line = `${new Date().toISOString()} [${id}] ${message}\n`;
  fs.appendFileSync(path.join(P.logs, `${id}.log`), line);
  process.stdout.write(line);
}

module.exports = {
  P, engines, loadConfig, agentConfig, loadEnv, readJson, writeJson, localParts, withStateLock,
  readAgentState, updateAgentState, mergeAlerts, activeAlerts, buildStatus, log,
  lockHeld, usageToday, MODELS, loadSettings, saveSettings, mergeDecisions, answerDecision, allDecisions,
  NOTE_KINDS, addNote, finishNotes, changeNotes, allNotes, replyToOrders,
  workspaceFile, listWorkspace, writeWorkspaceFile, deleteWorkspaceFile, workspaceOf, logChange,
  READS, DEPARTMENTS, MAX_AGENTS, SHARED_WRITES, readCompany, writeCompany, readPriorities, writePriorities, decide, archiveWorkspaceFile, listArchive, listAllArchive, restoreArchive, readInstructions, writeInstructions,
};
