'use strict';
// Setup of the office: the questions, config/office.json, each agent's instructions.md, .env and
// the page password (SPEC §6). Used by `office setup`, `office add project`, `office remove project`
// and `office plan`. No dependencies. Run again, it offers the current values as defaults.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { execFileSync } = require('child_process');
const { P } = require('./lib');
const engines = require('./engines');
const { store } = require('./set-password');
const { t, isYes, lang } = require('./i18n');

// Generic names: none of them belongs to a real office. A second, third, fourth project follower take the next ones.
const DEFAULT_NAMES = { manager: 'سالم', github: 'نادر', projects: ['ليث', 'يزيد', 'مازن', 'هاني'], monitor: 'المراقب' };
// The marketing and design team (SPEC §11): ids fixed, names generic and asked at setup.
const TEAM_PEOPLE = { marketing: 'ريم', writer: 'لينا', social: 'فارس', analyst: 'جنى', design: 'تالا', designer: 'مها', editor: 'باسل' };
const TEAM_TITLES = { marketing: 'مدير التسويق', writer: 'كاتب المحتوى', social: 'مسؤول السوشال', analyst: 'محلل التسويق', design: 'مدير التصميم', designer: 'المصمم', editor: 'المونتير' };
// How the Arabic default names are spelled in an English terminal (display only; the Arabic is stored).
const LATIN_NAMES = { سالم: 'Salem', نادر: 'Nader', ليث: 'Laith', يزيد: 'Yazeed', مازن: 'Mazen', هاني: 'Hani', المراقب: 'Monitor', ريم: 'Reem', لينا: 'Lina', فارس: 'Fares', جنى: 'Jana', تالا: 'Tala', مها: 'Maha', باسل: 'Basel' };
const TEAM_IDS = Object.keys(TEAM_PEOPLE);
const TEAM_SHARE = 'content';
const hasProgramming = (config) => (config?.agents || []).some((a) => a.id === 'github' || a.project);
const hasTeam = (config) => (config?.agents || []).some((a) => a.share === TEAM_SHARE);
const PLANS = {
  economy: { runs: 30, manager: { daily: ['08:00'] }, managerModel: 'sonnet', github: { every_hours: 3 }, githubModel: 'haiku', project: { daily: ['20:00'] }, projectModel: 'sonnet', marketing: { on_demand: true }, design: { on_demand: true }, headModel: 'sonnet', writerModel: 'sonnet', teamModel: 'haiku' },
  standard: { runs: 80, manager: { daily: ['08:00', '16:30'] }, managerModel: 'sonnet', github: { every_hours: 1 }, githubModel: 'sonnet', project: { daily: ['20:00'] }, projectModel: 'sonnet', marketing: { daily: ['19:30'] }, design: { daily: ['21:00'] }, headModel: 'sonnet', writerModel: 'sonnet', teamModel: 'sonnet' },
};

const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };

// ---------- questions ----------
let rl = null;
const waiting = [];
const lines = [];
let ended = false;
function openInput() {
  if (rl) return;
  rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (l) => { if (waiting.length) waiting.shift()(l); else lines.push(l); });
  rl.on('close', () => { ended = true; while (waiting.length) waiting.shift()(''); });
}
function nextLine() {
  openInput();
  if (lines.length) return Promise.resolve(lines.shift());
  if (ended) return Promise.resolve('');
  return new Promise((r) => waiting.push(r));
}
async function ask(question, def = '', shown = def) {
  process.stdout.write(`${question}${shown !== '' ? ` [${shown}]` : ''}: `);
  const a = (await nextLine()).trim();
  return a === '' ? String(def) : a;
}
// A person's name: Enter keeps the default as stored (Arabic); an English terminal shows its Latin spelling.
const askName = (question, def) => ask(question, def, lang() === 'en' && LATIN_NAMES[def] ? LATIN_NAMES[def] : def);
async function askYes(question, def = true) {
  const a = (await ask(`${question} (${def ? t('setup.yesno') : t('setup.noyes')})`, '')).toLowerCase();
  if (a === '') return def;
  return isYes(a); // y/yes and نعم both count, in either language
}
// Not echoed on a terminal; read as a plain line when stdin is a pipe (tests, install over ssh).
async function askSecret(question) {
  process.stdout.write(`${question}: `);
  if (process.stdin.isTTY) {
    return new Promise((resolve) => {
      let value = '';
      process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
      const onData = (ch) => {
        for (const c of ch) {
          if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeListener('data', onData); process.stdout.write('\n'); return resolve(value); }
          if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
          if (c === '\u007f' || c === '\b') value = value.slice(0, -1); else value += c;
        }
      };
      process.stdin.on('data', onData);
    });
  }
  const v = await nextLine(); process.stdout.write('\n'); return v;
}
function closeInput() { if (rl) { rl.close(); rl = null; } }

// ---------- helpers ----------
const slugOf = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const validId = (s) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);
const validRepo = (s) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s);
const splitList = (s) => String(s || '').split(/[,،\s]+/).map((x) => x.trim()).filter(Boolean);
const bin = (name, env) => process.env[env] || name;

function detectTimezone() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }
function validTimezone(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }
function ghSignedIn() {
  try { execFileSync(bin('gh', 'OFFICE_GH_BIN'), ['auth', 'status'], { stdio: 'ignore', timeout: 20_000 }); return true; } catch { return false; }
}
function ghUser() {
  try { return JSON.parse(execFileSync(bin('gh', 'OFFICE_GH_BIN'), ['api', 'user'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 })).login || ''; } catch { return ''; }
}
// So `git fetch` of a private repository uses the same sign-in as `gh` (mirrors are read-only copies).
function ghSetupGit() {
  if (!ghSignedIn()) return false;
  try { execFileSync(bin('gh', 'OFFICE_GH_BIN'), ['auth', 'setup-git'], { stdio: 'ignore', timeout: 20_000 }); return true; } catch { return false; }
}

// The programming questions (setup, and `office add programming`): first the GitHub user and
// organizations, then the follower's name and the projects.
async function askGithubAccount(A, cur) {
  const detected = ghUser();
  A.github = { user: await ask(t('setup.q.ghUser'), cur.github?.user || detected), orgs: splitList(await ask(t('setup.q.ghOrgs'), (cur.github?.orgs || []).join(','))), ci_ignore_workflows: cur.github?.ci_ignore_workflows || [] };
}
async function askFollowerAndProjects(A, cur, curAgent) {
  A.names.github = await askName(t('setup.q.ghFollower'), curAgent('github') || DEFAULT_NAMES.github);
  A.projects = [];
  for (const p of cur.projects || []) {
    if (await askYes(t('setup.q.keepProject', { name: p.name, id: p.id }), true)) A.projects.push({ ...p, person: curAgent(`project-${p.id}`) || DEFAULT_NAMES.projects[A.projects.length % 4] });
  }
  if (!A.projects.length || await askYes(t('setup.q.addProject'), false)) {
    for (;;) {
      const p = await askProject(A.projects, A.projects.length);
      if (!p) break;
      A.projects.push(p);
      if (!(await askYes(t('setup.q.moreProject'), false))) break;
    }
    if (!A.projects.length) console.log(t('setup.noProject'));
  }
}

// ---------- config building ----------
function agentsFor(answers) {
  const plan = PLANS[answers.plan] || PLANS.economy;
  const names = answers.names || {};
  const programming = answers.programming !== false;
  const projects = programming ? answers.projects || [] : [];
  const projectAgents = projects.map((p, i) => ({
    id: `project-${p.id}`, person: p.person || DEFAULT_NAMES.projects[i % DEFAULT_NAMES.projects.length], name: `مشروع ${p.name}`, room: 'dev',
    project: p.id, schedule: plan.project, default_model: plan.projectModel, lead: 'manager',
  }));
  const team = answers.team ? teamAgents(plan, answers.people || {}) : [];
  return [
    { id: 'manager', person: names.manager || DEFAULT_NAMES.manager, name: 'المدير العام', room: 'desk', schedule: plan.manager, default_model: plan.managerModel, team: [...(programming ? ['github'] : []), ...projectAgents.map((a) => a.id), ...team.filter((a) => a.id === 'marketing' || a.id === 'design').map((a) => a.id)] },
    ...(programming ? [{ id: 'github', person: names.github || DEFAULT_NAMES.github, name: 'متابع GitHub', room: 'dev', schedule: plan.github, default_model: plan.githubModel, lead: 'manager' }] : []),
    ...projectAgents,
    { id: 'monitor', person: names.monitor || DEFAULT_NAMES.monitor, name: 'الاستهلاك', room: 'desk', schedule: { every_hours: 1 }, no_model: true },
    ...team,
  ];
}

function teamAgents(plan, people) {
  const p = (id) => people[id] || TEAM_PEOPLE[id];
  const a = (id, room, schedule, model, extra) => ({ id, person: p(id), name: TEAM_TITLES[id], room, schedule, default_model: model, share: TEAM_SHARE, ...extra });
  return [
    a('marketing', 'marketing', plan.marketing, plan.headModel, { lead: 'manager', team: ['writer', 'social', 'analyst', 'design'] }),
    a('writer', 'marketing', { on_demand: true }, plan.writerModel, { lead: 'marketing' }),
    a('social', 'marketing', { on_demand: true }, plan.teamModel, { lead: 'marketing' }),
    a('analyst', 'marketing', { on_demand: true }, plan.teamModel, { lead: 'marketing' }),
    a('design', 'design', plan.design, plan.headModel, { lead: 'manager', team: ['designer', 'editor'] }),
    a('designer', 'design', { on_demand: true }, plan.teamModel, { lead: 'design' }),
    a('editor', 'design', { on_demand: true }, plan.teamModel, { lead: 'design' }),
  ];
}

function buildConfig(answers) {
  return {
    owner: { name: answers.owner },
    timezone: answers.timezone,
    port: answers.port || 4800,
    plan: answers.plan,
    daily_budget_usd: answers.daily_budget_usd ?? 2,
    ...(answers.daily_runs ? { daily_runs: answers.daily_runs } : {}),
    ...(answers.engine && answers.engine !== 'claude' ? { engine: answers.engine } : {}),
    ...(answers.engines ? { engines: answers.engines } : {}),
    github: answers.programming === false ? {} : { user: answers.github?.user || '', orgs: answers.github?.orgs || [], ci_ignore_workflows: answers.github?.ci_ignore_workflows || [] },
    projects: (answers.programming === false ? [] : answers.projects || []).map((p) => ({ id: p.id, name: p.name, repos: p.repos || [] })),
    features: answers.features || {},
    ...(answers.team || answers.brands?.length ? { brands: answers.brands || [] } : {}),
    agents: agentsFor(answers),
  };
}

function render(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{{${k}}}`));
}

const brandsText = (config) => (config.brands || []).map((b) => `${b.name} (${b.id})`).join('، ') || '—';
function renderFor(config, a) {
  const tpl = path.join(P.root, 'templates', 'agents', a.project ? 'project.md' : `${a.id}.md`);
  if (a.no_model || !fs.existsSync(tpl)) return null;
  const project = config.projects.find((p) => p.id === a.project);
  const team = (a.team || []).map((id) => { const m = config.agents.find((x) => x.id === id); return m ? `${m.person} (${m.name})` : id; }).join('، ');
  return render(fs.readFileSync(tpl, 'utf8'), { owner: config.owner.name, person: a.person, project: project?.name || '', repos: (project?.repos || []).join(', ') || '—', team, brands: brandsText(config) });
}
// After the team or its brands changed: the instructions that depend on them are written again,
// but only where the owner has not edited them (the file still equals what the old config made).
function refreshUnedited(oldConfig, config, ids) {
  for (const a of config.agents.filter((x) => ids.includes(x.id))) {
    const next = renderFor(config, a);
    if (next === null) continue;
    const file = path.join(P.agents, a.id, 'instructions.md');
    const before = oldConfig.agents.find((x) => x.id === a.id);
    if (fs.existsSync(file) && (!before || fs.readFileSync(file, 'utf8') !== renderFor(oldConfig, before))) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
  }
}

function writeInstructions(config, { refresh = false, only = null } = {}) {
  const kept = [];
  for (const a of config.agents) {
    if (a.no_model || (only && !only.includes(a.id))) continue;
    const text = renderFor(config, a);
    if (text === null) continue;
    const file = path.join(P.agents, a.id, 'instructions.md');
    if (fs.existsSync(file) && !refresh) { kept.push(a.id); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return kept;
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(P.config), { recursive: true });
  const tmp = `${P.config}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`);
  fs.renameSync(tmp, P.config);
}

function ensureEnv() {
  if (!fs.existsSync(P.env)) fs.writeFileSync(P.env, '# إعدادات المكتب. في الإصدار الأول لا حاجة لأي سر هنا.\n# OFFICE_PORT=4800\n# OFFICE_BIND=127.0.0.1\n', { mode: 0o600 });
  fs.chmodSync(P.env, 0o600);
}

// A folder/agent id for a name: its Latin letters when it has any, else a numbered one
// («متجر» → shop-like names cannot be guessed, so: project1, brand1…). Never asked for.
function autoId(name, prefix, taken) {
  const slug = slugOf(name);
  if (validId(slug) && slug !== 'archive' && !taken.includes(slug)) return slug;
  for (let n = 1; ; n++) if (!taken.includes(`${prefix}${n}`)) return `${prefix}${n}`;
}

// ---------- the answers file: read and checked before anything is written ----------
const PLACEHOLDER = /USERNAME|REPO_NAME|YOUR_/;
function readAnswers(file) {
  let text;
  try { text = fs.readFileSync(path.resolve(file), 'utf8'); } catch { throw new Error(t('setup.err.answersFile', { file })); }
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxError('not an object');
    return v;
  } catch (e) {
    const m = /line (\d+)/.exec(e.message) || null;
    const pos = /position (\d+)/.exec(e.message);
    const line = m ? m[1] : pos ? String(text.slice(0, Number(pos[1])).split('\n').length) : '';
    throw new Error(t(line ? 'setup.err.json' : 'setup.err.jsonNoLine', { file, line }));
  }
}
function checkSetupAnswers(f, cur) {
  const owner = String(f.owner ?? cur.owner?.name ?? '').trim();
  if (!owner || /^YOUR_/.test(owner)) throw new Error(t('setup.err.ownerPlaceholder'));
  if (f.plan !== undefined && !Object.prototype.hasOwnProperty.call(PLANS, f.plan)) throw new Error(t('setup.err.planValue', { plan: f.plan, economy: t('setup.plan.economy'), standard: t('setup.plan.standard') }));
  if (f.engine !== undefined && !engines.valid(f.engine)) throw new Error(t('setup.err.engineField', { engine: f.engine }));
}

// ---------- the project questions (setup and `office add project`) ----------
function projectFromAnswers(a, config, index) {
  const name = String(a.name || '').trim();
  if (!name) throw new Error(t('setup.err.projectName'));
  const id = a.id || autoId(name, 'project', (config?.projects || []).map((p) => p.id));
  if (!validId(id)) throw new Error(t('setup.err.projectId', { id }));
  if ((config?.projects || []).some((p) => p.id === id)) throw new Error(t('setup.err.projectExists', { id }));
  const repos = Array.isArray(a.repos) ? a.repos : splitList(a.repos);
  for (const r of repos) if (PLACEHOLDER.test(r)) throw new Error(t('setup.err.repoPlaceholder', { repo: r }));
  for (const r of repos) if (!validRepo(r)) throw new Error(t('setup.err.repo', { repo: r }));
  return { id, name, repos, person: a.person || DEFAULT_NAMES.projects[index % DEFAULT_NAMES.projects.length] };
}

async function askProject(existing, index, defaults = {}) {
  const name = await ask(t('setup.q.projectName'), defaults.name || '');
  if (!name) return null;
  const id = defaults.id || autoId(name, 'project', (existing || []).map((p) => p.id));
  const repos = splitList(await ask(t('setup.q.repos'), (defaults.repos || []).join(',')));
  const bad = repos.find((r) => !validRepo(r));
  if (bad) { console.log(t('setup.badRepo', { repo: bad })); return askProject(existing, index, { name, id, repos }); }
  const person = await askName(t('setup.q.projectPerson'), defaults.person || DEFAULT_NAMES.projects[index % DEFAULT_NAMES.projects.length]);
  return projectFromAnswers({ name, id, repos, person }, { projects: existing }, index);
}

// ---------- the marketing and design team: brands, files, questions ----------
function brandFromAnswers(a, existing) {
  const name = String(a.name || '').trim();
  if (!name) throw new Error(t('setup.err.brandName'));
  const id = a.id || autoId(name, 'brand', (existing || []).map((b) => b.id));
  if (!validId(id) || id === 'archive') throw new Error(t('setup.err.brandId', { id }));
  if ((existing || []).some((b) => b.id === id)) throw new Error(t('setup.err.brandExists', { id }));
  const platforms = Array.isArray(a.platforms) ? a.platforms.map(String) : splitList(a.platforms);
  return { id, name, about: String(a.about || '').trim(), platforms };
}

async function askBrand(existing, defaults = {}) {
  const name = await ask(t('setup.q.brandName'), defaults.name || '');
  if (!name) return null;
  const id = defaults.id || autoId(name, 'brand', (existing || []).map((b) => b.id));
  const about = await ask(t('setup.q.brandAbout'), defaults.about || '');
  const platforms = splitList(await ask(t('setup.q.platforms'), (defaults.platforms || ['instagram']).join(',')));
  return brandFromAnswers({ name, id, about, platforms }, existing);
}

async function askPeople(curAgent) {
  const people = {};
  for (const id of TEAM_IDS) people[id] = await askName(t('setup.q.person', { title: t(`setup.title.${id}`) }), curAgent(id) || TEAM_PEOPLE[id]);
  return people;
}

// The shared folder: one folder per brand with its brand.md, plus the two heads' files. Nothing
// that exists is overwritten.
function ensureTeamFiles(config) {
  const base = path.join(P.workspace, '_teams', TEAM_SHARE);
  const put = (rel, text) => { const f = path.join(base, rel); if (fs.existsSync(f)) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const b of config.brands || []) {
    put(`${b.id}/brand.md`, `# ${b.name}\n\nمعرّف المجلد: ${b.id}\n\n## الوصف والجمهور\n${b.about || '—'}\n\n## المنصات\n${(b.platforms || []).map((p) => `- ${p}`).join('\n') || '—'}\n\n## النبرة\n(لم تُكتب بعد)\n\n## ما لا نقوله أبداً\n(لم يُكتب بعد)\n\n> ملاحظة لصاحب المكتب: أكمل النبرة وقسم «ما لا نقوله أبداً» بنفسك، فالفريق يلتزم بهذا الملف ولا يخترع شيئاً عن البراند.\n`);
  }
  put('board.md', '# لوحة التسويق\n\n(يحدّثها مدير التسويق: أولويات الأسبوع لكل براند، من يشتغل على ماذا، وما ينتظر صاحب المكتب.)\n');
  put('production.md', '# طابور التصميم والمونتاج\n\n(يحدّثه مدير التصميم: لكل بوست المطلوب ومن عنده والحالة.)\n');
}

// ---------- `office setup` ----------
// What each engine's CLI is on this machine, as words the owner can read in the setup question.
function engineStates() {
  return engines.NAMES.map((id) => ({ id, ...engines.adapter(id).probe() }));
}
const stateWord = (e) => t(!e.installed ? 'setup.state.none' : e.signed_in === true ? 'setup.state.in' : e.signed_in === false ? 'setup.state.out' : 'setup.state.ok');
// The engine's name as printed in a terminal ("Gemini (تجريبي)" is data for the page: its word is translated here).
const engineLabel = (id) => String(engines.LABELS[id]).replace('تجريبي', t('experimental'));
async function askEngine(currentEngine) {
  const found = engineStates();
  const ready = found.find((e) => e.installed && e.signed_in !== false);
  const def = engines.valid(currentEngine) || (found[0].installed ? 'claude' : ready?.id || 'claude');
  console.log(t('setup.engines.head', { list: found.map((e) => `  ${e.id} — ${stateWord(e)}${e.id === 'gemini' ? ` (${t('experimental')})` : ''}`).join('\n') }));
  let a;
  do { a = await ask(t('setup.q.engine'), def); } while (!engines.valid(a) && console.log(t('setup.engines.bad')) === undefined);
  return a;
}

async function setup(opts = {}) {
  const current = read(P.config, null);
  const file = opts.answersFile ? readAnswers(opts.answersFile) : null;
  const unattended = Boolean(file);
  const cur = current || {};
  if (file) checkSetupAnswers(file, cur);
  const curAgent = (id) => (cur.agents || []).find((a) => a.id === id)?.person;
  const A = {};

  if (unattended) {
    A.owner = String(file.owner || cur.owner?.name || '').trim();
    if (!A.owner) throw new Error(t('setup.err.owner'));
    A.timezone = file.timezone || cur.timezone || detectTimezone();
    A.plan = file.plan || cur.plan || 'economy';
    A.daily_budget_usd = file.daily_budget_usd ?? cur.daily_budget_usd ?? 2;
    A.port = file.port || cur.port || 4800;
    A.engine = engines.valid(file.engine ?? cur.engine) || 'claude';
    if (file.engine !== undefined && !engines.valid(file.engine)) throw new Error(t('setup.err.engineField', { engine: file.engine }));
    A.daily_runs = file.daily_runs !== undefined ? file.daily_runs : current ? cur.daily_runs : PLANS[A.plan].runs;
    A.engines = cur.engines;
    // Programming (GitHub and projects): the file says; else its GitHub user or projects mean yes; else a re-run keeps what the office has; a fresh setup has it.
    A.programming = file.programming !== undefined ? Boolean(file.programming) : (file.github?.user || file.projects || file.project) ? true : current ? hasProgramming(cur) : true;
    A.names = { manager: file.manager || curAgent('manager') || DEFAULT_NAMES.manager, monitor: curAgent('monitor') || DEFAULT_NAMES.monitor };
    if (A.programming) {
      A.github = { user: file.github?.user ?? cur.github?.user ?? ghUser(), orgs: file.github?.orgs ?? cur.github?.orgs ?? [], ci_ignore_workflows: file.github?.ci_ignore_workflows ?? cur.github?.ci_ignore_workflows ?? [] };
      A.names.github = file.github_follower || curAgent('github') || DEFAULT_NAMES.github;
    } else { A.github = {}; A.projects = []; }
    const wantTeam = file.team ?? hasTeam(cur);
    A.team = Boolean(wantTeam);
    if (A.team) {
      const givenBrands = file.brands || (file.brand ? [file.brand] : null);
      A.brands = [];
      if (givenBrands) givenBrands.forEach((b) => A.brands.push(brandFromAnswers(b, A.brands))); else A.brands = cur.brands || [];
      if (!A.brands.length) throw new Error(t('setup.err.needBrand'));
      A.people = { ...Object.fromEntries(TEAM_IDS.map((id) => [id, curAgent(id) || TEAM_PEOPLE[id]])), ...(file.people || {}) };
    }
    const given = A.programming ? file.projects || (file.project ? [file.project] : null) : null;
    if (!A.programming) { /* no projects */ } else if (given) { A.projects = []; given.forEach((p, i) => A.projects.push(projectFromAnswers(p, { projects: A.projects }, i))); } else A.projects = cur.projects ? cur.projects.map((p) => ({ ...p, person: curAgent(`project-${p.id}`) })) : [];
  } else {
    console.log(t(current ? 'setup.welcomeAgain' : 'setup.welcome'));
    A.owner = await ask(t('setup.q.owner'), cur.owner?.name || '');
    while (!A.owner) A.owner = await ask(t('setup.q.nameRequired'), '');
    do { A.timezone = await ask(t('setup.q.timezone'), cur.timezone || detectTimezone()); } while (!validTimezone(A.timezone) && console.log(t('setup.badTimezone')) === undefined);
    console.log(t('setup.plans.head', { economy: t('setup.plan.economy'), standard: t('setup.plan.standard') }));
    do { A.plan = await ask(t('setup.q.plan'), cur.plan || 'economy'); } while (!Object.prototype.hasOwnProperty.call(PLANS, A.plan) && console.log(t('setup.badPlan')) === undefined);
    A.daily_budget_usd = cur.daily_budget_usd ?? 2;
    A.port = cur.port || 4800;
    A.engine = await askEngine(cur.engine);
    A.daily_runs = current ? cur.daily_runs : PLANS[A.plan].runs;
    A.engines = cur.engines;
    A.programming = await askYes(t('setup.q.programming'), current ? hasProgramming(cur) : true);
    A.github = {}; A.projects = [];
    if (A.programming) await askGithubAccount(A, cur);
    A.names = { manager: await askName(t('setup.q.manager'), curAgent('manager') || DEFAULT_NAMES.manager), monitor: curAgent('monitor') || DEFAULT_NAMES.monitor };
    if (lang() === 'en') console.log(t('setup.nameHint'));
    if (A.programming) await askFollowerAndProjects(A, cur, curAgent);
    else console.log(t('setup.noProgramming'));
    A.team = await askYes(t('setup.q.team'), current ? hasTeam(cur) : true);
    if (A.team) {
      A.brands = [];
      for (const b of cur.brands || []) if (await askYes(t('setup.q.keepBrand', { name: b.name, id: b.id }), true)) A.brands.push(b);
      if (!A.brands.length || await askYes(t('setup.q.addBrand'), false)) {
        for (;;) {
          const b = await askBrand(A.brands);
          if (!b) break;
          A.brands.push(b);
          if (!(await askYes(t('setup.q.moreBrand'), false))) break;
        }
      }
      if (!A.brands.length) { console.log(t('setup.noBrand')); A.team = false; }
      else A.people = await askPeople(curAgent);
    }
  }

  const config = buildConfig(A);
  // What the owner changed by hand in config/office.json beyond these questions is kept.
  for (const key of ['features', 'engines']) if (cur[key] && !A.features) config[key] = cur[key];
  saveConfig(config);
  if (A.team) ensureTeamFiles(config);
  const kept = writeInstructions(config, { refresh: opts.refreshInstructions });
  ensureEnv();
  fs.mkdirSync(P.state, { recursive: true });
  console.log(t('setup.written', { file: path.relative(P.root, P.config), n: config.agents.length }));
  if (kept.length) console.log(t('setup.kept', { list: kept.join(t('sep')) }));

  // Password: asked twice, or generated and shown once. A re-run keeps the old one unless asked.
  const hasAuth = fs.existsSync(P.auth);
  let password = file ? file.password : null;
  let generated = false;
  if (file) {
    if (!password && (file.generate_password || !hasAuth)) { password = crypto.randomBytes(15).toString('base64url'); generated = true; }
  } else if (!hasAuth || await askYes(t('setup.q.changePw'), !hasAuth)) {
    for (;;) {
      const p1 = await askSecret(t('setup.q.pw'));
      if (p1 === '') { password = crypto.randomBytes(15).toString('base64url'); generated = true; break; }
      if (p1.length < 12) { console.log(t('setup.pw.short')); continue; }
      if (p1 !== await askSecret(t('setup.pw.again'))) { console.log(t('setup.pw.mismatch')); continue; }
      password = p1; break;
    }
  }
  if (password) {
    if (password.length < 12) throw new Error(t('setup.err.pwShort'));
    store(password, generated);
    if (generated) {
      // Shown once and kept nowhere: only its hash is stored. Forgotten? `office password` sets a new one.
      console.log(t('setup.pw.box', { password }));
    } else console.log(t('setup.pw.saved'));
  }
  if (hasProgramming(config) && ghSetupGit()) console.log(t('setup.gitLinked'));
  closeInput();
  return config;
}

// ---------- `office add project` / `remove project` / `plan` ----------
async function addProject(opts = {}) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfigSetup'));
  if (!hasProgramming(config)) throw new Error(t('setup.err.noProgramming'));
  let project;
  if (opts.answersFile) {
    const f = readAnswers(opts.answersFile);
    project = projectFromAnswers((f.projects && f.projects[0]) || f.project || f, config, config.projects.length);
  } else {
    project = await askProject(config.projects, config.projects.length);
    closeInput();
    if (!project) throw new Error(t('setup.err.noProjectName'));
  }
  if (config.agents.length >= 20) throw new Error(t('setup.err.maxAgents'));
  const answers = { ...config, programming: true, owner: config.owner.name, names: {}, team: hasTeam(config), projects: [...config.projects.map((p) => ({ ...p, person: config.agents.find((a) => a.id === `project-${p.id}`)?.person })), project] };
  const next = rebuildKeepingAgents(config, buildConfig(answers));
  saveConfig(next);
  writeInstructions(next, { only: [`project-${project.id}`, 'manager'], refresh: false });
  // The manager's team changed, so its instructions follow (unless the owner edited them).
  return project;
}

// ---------- `office add programming` / `remove programming` ----------
async function addProgramming(opts = {}) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfigSetup'));
  if (hasProgramming(config)) throw new Error(t('setup.err.programmingExists'));
  const A = { names: {}, github: {}, projects: [] };
  const cur = {};
  if (opts.answersFile) {
    const f = readAnswers(opts.answersFile);
    A.github = { user: f.github?.user ?? ghUser(), orgs: f.github?.orgs ?? [], ci_ignore_workflows: f.github?.ci_ignore_workflows ?? [] };
    A.names.github = f.github_follower || DEFAULT_NAMES.github;
    const given = f.projects || (f.project ? [f.project] : []);
    given.forEach((p, i) => A.projects.push(projectFromAnswers(p, { projects: A.projects }, i)));
  } else {
    await askGithubAccount(A, cur);
    await askFollowerAndProjects(A, cur, () => undefined);
    closeInput();
  }
  const n = 1 + A.projects.length;
  if (config.agents.length + n > 20) throw new Error(t('setup.err.maxAgents'));
  const old = JSON.parse(JSON.stringify(config));
  const next = rebuildKeepingAgents(config, buildConfig({ ...config, programming: true, owner: config.owner.name, names: A.names, github: A.github, projects: A.projects, team: hasTeam(config) }));
  saveConfig(next);
  writeInstructions(next, { only: ['github', ...A.projects.map((p) => `project-${p.id}`)], refresh: false });
  refreshUnedited(old, next, ['manager']);
  return next;
}

function removeProgramming() {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfig'));
  if (!hasProgramming(config)) throw new Error(t('setup.err.noProgrammingHere'));
  const old = JSON.parse(JSON.stringify(config));
  const gone = config.agents.filter((a) => a.id === 'github' || a.project).map((a) => a.id);
  config.agents = config.agents.filter((a) => !gone.includes(a.id));
  config.projects = []; config.github = {};
  const mgr = config.agents.find((a) => a.id === 'manager');
  if (mgr) mgr.team = (mgr.team || []).filter((x) => !gone.includes(x));
  saveConfig(config);
  refreshUnedited(old, config, ['manager']);
  // Their folders, reports and mirrors stay: only the agents leave the office.
  return config;
}

// ---------- `office add team` / `remove team` / `add brand` ----------
const configAnswers = (config) => ({ ...config, programming: hasProgramming(config), owner: config.owner.name, names: {}, projects: config.projects.map((p) => ({ ...p, person: config.agents.find((a) => a.id === `project-${p.id}`)?.person })) });
async function loadAnswers(opts) {
  if (!opts.answersFile) return null;
  const f = readAnswers(opts.answersFile);
  return f;
}

async function addTeam(opts = {}) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfigSetup'));
  if (hasTeam(config)) throw new Error(t('setup.err.teamExists'));
  if (config.agents.length + TEAM_IDS.length > 20) throw new Error(t('setup.err.maxAgentsTeam'));
  const f = await loadAnswers(opts);
  const curAgent = () => undefined;
  let brands = config.brands || [], people;
  if (f) {
    const given = f.brands || (f.brand ? [f.brand] : null);
    if (given) { brands = []; given.forEach((b) => brands.push(brandFromAnswers(b, brands))); }
    people = { ...TEAM_PEOPLE, ...(f.people || {}) };
  } else {
    if (!brands.length) { const b = await askBrand([]); if (!b) throw new Error(t('setup.err.noTeamName')); brands = [b]; }
    people = await askPeople(curAgent);
    closeInput();
  }
  if (!brands.length) throw new Error(t('setup.err.needBrand2'));
  const next = rebuildKeepingAgents(config, buildConfig({ ...configAnswers(config), team: true, brands, people }));
  saveConfig(next);
  ensureTeamFiles(next);
  writeInstructions(next, { only: TEAM_IDS });
  refreshUnedited(config, next, ['manager']);
  return next;
}

function removeTeam() {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfig'));
  if (!hasTeam(config)) throw new Error(t('setup.err.noTeam'));
  const old = JSON.parse(JSON.stringify(config));
  const gone = config.agents.filter((a) => a.share === TEAM_SHARE).map((a) => a.id);
  config.agents = config.agents.filter((a) => !gone.includes(a.id));
  const mgr = config.agents.find((a) => a.id === 'manager');
  if (mgr) mgr.team = (mgr.team || []).filter((t) => !gone.includes(t));
  saveConfig(config);
  refreshUnedited(old, config, ['manager']);
  // The shared folder, the agents' folders and reports stay: only the agents leave the office.
  return config;
}

async function addBrand(opts = {}) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfigSetup'));
  if (!hasTeam(config)) throw new Error(t('setup.err.noTeamYet'));
  const f = await loadAnswers(opts);
  let brand;
  if (f) brand = brandFromAnswers(f.brand || (f.brands && f.brands[0]) || f, config.brands || []);
  else { brand = await askBrand(config.brands || []); closeInput(); if (!brand) throw new Error(t('setup.err.noBrandName')); }
  const old = JSON.parse(JSON.stringify(config));
  config.brands = [...(config.brands || []), brand];
  saveConfig(config);
  ensureTeamFiles(config);
  refreshUnedited(old, config, TEAM_IDS);
  return brand;
}

// A rebuilt config keeps what the owner changed on each existing agent (name, person, room, timezone-like fields).
function rebuildKeepingAgents(old, fresh) {
  fresh.agents = fresh.agents.map((a) => { const o = old.agents.find((x) => x.id === a.id); return o ? { ...a, ...o, team: a.team || o.team } : a; });
  if (old.features) fresh.features = old.features;
  for (const k of ['engine', 'engines', 'daily_runs']) { if (old[k] !== undefined) fresh[k] = old[k]; else delete fresh[k]; }
  fresh.daily_budget_usd = old.daily_budget_usd ?? fresh.daily_budget_usd;
  fresh.port = old.port || fresh.port;
  return fresh;
}

function removeProject(id) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfig'));
  if (!config.projects.some((p) => p.id === id)) throw new Error(t('setup.err.noProjectId', { id }));
  config.projects = config.projects.filter((p) => p.id !== id);
  config.agents = config.agents.filter((a) => a.id !== `project-${id}`);
  const mgr = config.agents.find((a) => a.id === 'manager');
  if (mgr) mgr.team = (mgr.team || []).filter((t) => t !== `project-${id}`);
  saveConfig(config);
  // Its folders (agent, reports, workspace) stay: nothing is deleted, only the agent leaves the office.
  return config;
}

// The office's engine, in the config (absent = claude).
function setEngine(name) {
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfig'));
  if (name === 'claude') delete config.engine; else config.engine = name;
  saveConfig(config);
}

function setPlan(name) {
  if (!PLANS[name]) throw new Error(t('setup.err.plan'));
  const config = read(P.config, null);
  if (!config) throw new Error(t('setup.err.noConfig'));
  const plan = PLANS[name];
  config.plan = name;
  // The runs cap follows the plan unless the owner set his own (on the page, or by hand in the config).
  const planned = Object.values(PLANS).map((p) => p.runs);
  if (read(P.settings, {}).daily_runs == null && (config.daily_runs == null || planned.includes(config.daily_runs))) config.daily_runs = plan.runs;
  for (const a of config.agents) {
    if (a.id === 'manager') { a.schedule = plan.manager; a.default_model = plan.managerModel; }
    else if (a.id === 'github') { a.schedule = plan.github; a.default_model = plan.githubModel; }
    else if (a.project) { a.schedule = plan.project; a.default_model = plan.projectModel; }
    else if (a.id === 'marketing' || a.id === 'design') { a.schedule = plan[a.id]; a.default_model = plan.headModel; }
    else if (a.share === TEAM_SHARE) a.default_model = a.id === 'writer' ? plan.writerModel : plan.teamModel;
  }
  saveConfig(config);
  return t(`setup.plan.${name}`);
}

module.exports = { ensureTeamFiles, setup, addProject, addProgramming, removeProgramming, hasProgramming, removeProject, addTeam, removeTeam, addBrand, setPlan, setEngine, engineStates, stateWord, engineLabel, ghSetupGit, ghSignedIn, ghUser, slugOf, DEFAULT_NAMES, PLANS, writeInstructions, buildConfig, read, ask, askYes, askSecret, closeInput, validId };
