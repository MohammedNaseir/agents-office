#!/usr/bin/env node
'use strict';
// The scheduler: the one long-running process that starts agent runs (SPEC §4). It replaces
// systemd timers and path units, so it works the same on Linux, macOS and WSL.
//  - every 30 s: which agents are due by their schedule (office time zone); the last slot handled
//    per agent is kept in state/schedule.json so a restart neither repeats nor fires everything;
//  - every 2 s: request files in state/requests/ (<id> = run now, <id>.orders = answer orders);
//  - one run per agent at a time, at most MAX_PARALLEL runs at once; a pid lock file per run.
// The daily budget is a real cap on SCHEDULED runs: once today's spending reaches it, agents that
// call a model skip their slots until tomorrow. So is daily_runs, the cap on the number of model
// runs a day (for accounts with no dollar price, such as a subscription), counted the same way. The monitor (no model, no cost) keeps running and
// says so on the page, and what the owner asks for himself (run now, an order) still runs.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const lib = require('./lib');

const MAX_PARALLEL = 2;
const SCHEDULE_EVERY_MS = 30_000;
const REQUESTS_EVERY_MS = 2_000;
const MISSED_GRACE_MS = 6 * 3_600_000; // a slot missed longer ago than this is skipped
const SHUTDOWN_WAIT_MS = 60_000;

const pad = (n) => String(n).padStart(2, '0');
// Wall-clock time of the office zone, expressed as if it were UTC: arithmetic on it is plain
// arithmetic on local time (DST jumps shift a slot by an hour at worst), and keys come from toISOString.
function wall(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, p.hour === '24' ? 0 : +p.hour, +p.minute);
}
const keyOf = (wallMs) => new Date(wallMs).toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM

// The latest slot at or before `date` for a schedule, as { key, wall } — or null (on demand / none).
function latestSlot(schedule, tz, date) {
  const now = wall(date, tz);
  const sc = schedule || {};
  if (Array.isArray(sc.daily) && sc.daily.length) {
    const day0 = now - (now % 86_400_000);
    let best = null;
    for (const t of sc.daily) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(t));
      if (!m) continue;
      for (const d of [day0, day0 - 86_400_000]) {
        const w = d + (+m[1] * 60 + +m[2]) * 60_000;
        if (w <= now && (!best || w > best)) best = w;
      }
    }
    return best === null ? null : { key: keyOf(best), wall: best };
  }
  const h = Number(sc.every_hours);
  if (h > 0) {
    const hours = Math.floor(now / 3_600_000);
    const w = Math.floor(hours / h) * h * 3_600_000;
    return { key: keyOf(w), wall: w };
  }
  return null;
}

function createScheduler(opts = {}) {
  const now = opts.now || (() => new Date());
  // How a run is started; tests may replace it. Returns [command, args].
  const command = opts.command || ((id, orders) => [process.execPath, [path.join(__dirname, 'run-agent.js'), id, ...(orders ? ['--orders'] : [])]]);
  const P = lib.P;
  const scheduleFile = path.join(P.state, 'schedule.json');
  const pidFile = path.join(P.state, 'run', 'scheduler.pid');
  const running = new Map(); // agent id -> { child, started }
  let stopping = false;

  const say = (message) => {
    fs.mkdirSync(P.logs, { recursive: true });
    const line = `${now().toISOString()} ${message}\n`;
    try { fs.appendFileSync(path.join(P.logs, 'scheduler.log'), line); } catch { /* the log is not worth a crash */ }
    if (!opts.quiet) process.stdout.write(line);
  };

  const lockFile = (id) => path.join(P.locks, `${id}.lock`);
  const busy = (id) => running.has(id) || lib.lockHeld(id);

  function start(agent, orders) {
    const id = agent.id;
    fs.mkdirSync(P.locks, { recursive: true });
    fs.mkdirSync(P.logs, { recursive: true });
    const [bin, args] = command(id, orders);
    const errFd = fs.openSync(path.join(P.logs, `${id}.log`), 'a');
    // stdout stays unused: lib.log already writes every line to logs/<id>.log; stderr (crashes) goes there too.
    const child = spawn(bin, args, { cwd: P.root, stdio: ['ignore', 'ignore', errFd], env: process.env });
    fs.closeSync(errFd);
    running.set(id, { child, started: Date.now() });
    if (child.pid) fs.writeFileSync(lockFile(id), String(child.pid));
    say(`[scheduler] started ${id}${orders ? ' (orders)' : ''} pid ${child.pid}`);
    const done = (code, why) => {
      running.delete(id);
      try { if (fs.readFileSync(lockFile(id), 'utf8').trim() === String(child.pid)) fs.unlinkSync(lockFile(id)); } catch { /* already gone */ }
      say(`[scheduler] ${id} ${why || `finished (exit ${code})`}`);
    };
    child.on('error', (err) => done(null, `could not start: ${err.message}`));
    child.on('close', (code) => done(code));
    return child;
  }

  const slotsFree = () => running.size < MAX_PARALLEL;

  // Request files. A file stays until the agent is free and a slot is available.
  function checkRequests() {
    if (stopping) return;
    let names;
    try { names = fs.readdirSync(P.requests).sort(); } catch { return; }
    let agents;
    try { agents = lib.loadConfig().agents; } catch (err) { say(`[scheduler] config unreadable: ${err.message}`); return; }
    for (const name of names) {
      const m = /^([a-z0-9][a-z0-9-]*?)(\.orders)?$/.exec(name);
      if (!m) continue;
      const agent = agents.find((a) => a.id === m[1]);
      if (!agent) { try { fs.unlinkSync(path.join(P.requests, name)); } catch { /* gone */ } continue; }
      if (busy(agent.id) || !slotsFree()) continue;
      try { fs.unlinkSync(path.join(P.requests, name)); } catch { continue; }
      start(agent, Boolean(m[2]));
    }
  }

  // What the office's agents spent since midnight, office time (state/usage.jsonl, one row per call).
  function spentToday(tz) {
    if (!fs.existsSync(lib.P.usage)) return 0;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const today = day.format(now());
    let usd = 0;
    for (const line of fs.readFileSync(lib.P.usage, 'utf8').split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (day.format(new Date(r.at)) === today) usd += r.cost_usd || 0; } catch { /* a half-written line */ }
    }
    return usd;
  }

  // Scheduled slots.
  function checkSchedule() {
    if (stopping) return;
    let config;
    try { config = lib.loadConfig(); } catch (err) { say(`[scheduler] config unreadable: ${err.message}`); return; }
    const tz = config.timezone;
    const memory = lib.readJson(scheduleFile, {});
    let changed = false;
    const budget = Number(config.daily_budget_usd) || 0;
    const over = budget > 0 && spentToday(tz) >= budget;
    const cap = Number(config.daily_runs) || 0;
    const overRuns = cap > 0 && lib.usageToday(tz, now()).runs >= cap;
    for (const agent of config.agents) {
      if (!agent.enabled || agent.on_demand) continue;
      const slot = latestSlot(agent.schedule, tz, now());
      if (!slot) continue;
      const last = memory[agent.id];
      if (last === undefined) {
        // First time this agent is seen: installing must not fire everything. A no_model agent
        // costs nothing, so it runs at once and the page has numbers from the start.
        if (agent.no_model) {
          if (busy(agent.id) || !slotsFree()) continue;
          start(agent, false);
        }
        memory[agent.id] = slot.key; changed = true;
        continue;
      }
      if (slot.key <= last) continue;
      if (wall(now(), tz) - slot.wall > MISSED_GRACE_MS) {
        say(`[scheduler] ${agent.id}: slot ${slot.key} missed too long ago, skipped`);
        memory[agent.id] = slot.key; changed = true;
        continue;
      }
      if (over && !agent.no_model) {
        say(`[scheduler] ${agent.id}: slot ${slot.key} skipped, the daily budget ($${budget}) is used up`);
        memory[agent.id] = slot.key; changed = true;
        continue;
      }
      if (overRuns && !agent.no_model) {
        say(`[scheduler] ${agent.id}: slot ${slot.key} skipped, the daily runs cap (${cap}) is reached`);
        memory[agent.id] = slot.key; changed = true;
        continue;
      }
      if (busy(agent.id) || !slotsFree()) continue; // stays due; tried again at the next check
      memory[agent.id] = slot.key; changed = true;
      lib.writeJson(scheduleFile, memory); // recorded before the run: a crash cannot repeat the slot
      start(agent, false);
    }
    if (changed) lib.writeJson(scheduleFile, memory);
  }

  let timers = [];
  function begin() {
    fs.mkdirSync(path.dirname(pidFile), { recursive: true });
    fs.mkdirSync(P.locks, { recursive: true });
    fs.mkdirSync(P.requests, { recursive: true });
    try {
      const other = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
      if (other && other !== process.pid) { try { process.kill(other, 0); throw new Error(`another scheduler is running (pid ${other})`); } catch (e) { if (/another scheduler/.test(e.message)) throw e; } }
    } catch (e) { if (/another scheduler/.test(e.message)) throw e; }
    fs.writeFileSync(pidFile, String(process.pid));
    // A lock left by a dead process is removed (a live one belongs to a run started by hand).
    for (const f of fs.readdirSync(P.locks)) {
      const id = f.replace(/\.lock$/, '');
      if (f.endsWith('.lock') && !lib.lockHeld(id)) { try { fs.unlinkSync(path.join(P.locks, f)); } catch { /* gone */ } }
    }
    say(`[scheduler] started, pid ${process.pid}`);
    checkSchedule(); checkRequests();
    timers = [setInterval(checkSchedule, SCHEDULE_EVERY_MS), setInterval(checkRequests, REQUESTS_EVERY_MS)];
  }

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    timers.forEach(clearInterval);
    say(`[scheduler] stopping, ${running.size} run(s) still going`);
    const until = Date.now() + SHUTDOWN_WAIT_MS;
    while (running.size && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    for (const { child } of running.values()) child.kill('SIGTERM');
    try { fs.unlinkSync(pidFile); } catch { /* gone */ }
    say('[scheduler] stopped');
  }

  return { begin, shutdown, checkSchedule, checkRequests, running, scheduleFile };
}

module.exports = { createScheduler, latestSlot, wall };

if (require.main === module) {
  let s;
  try { s = createScheduler(); s.begin(); } catch (err) { console.error(require('./i18n').t('sched.noStart', { err: err.message })); process.exit(1); }
  const stop = () => s.shutdown().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
