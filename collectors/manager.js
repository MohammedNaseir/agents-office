'use strict';
// The general manager's stand-up: every desk's state and latest report, the alerts
// still open, the decisions waiting for the owner, and which desk failed or missed its time.
const fs = require('fs');
const path = require('path');
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

const REPORT_MAX_AGE_HOURS = 26; // an older report is yesterday's news: only its summary is passed
const REPORT_CHARS = 8000;
const cut = (text) => (text.length > REPORT_CHARS ? `${text.slice(0, REPORT_CHARS)}\n[… the rest of this report was left out for length]` : text);

async function collect({ agent, config, lib }) {
  const troubled = [];
  const desks = config.agents.filter((a) => a.id !== agent.id).map((a) => {
    const s = lib.readAgentState(a.id);
    const file = s.last_report?.file && path.join(lib.P.root, s.last_report.file);
    const recent = file && fs.existsSync(file) && Date.now() - Date.parse(s.last_report.at) < REPORT_MAX_AGE_HOURS * 3_600_000;
    // Late: an agent that is on and has not finished a run in one and a half of its periods.
    // The clock starts at its last run, or when it joined the office, or when the scheduler last
    // started (a machine that was off, or a fresh install, is not "late"), whichever is latest.
    const since = Math.max(s.last_run_finished ? Date.parse(s.last_run_finished) : 0, mtime(path.join(lib.P.agents, a.id, 'instructions.md')), mtime(path.join(lib.P.state, 'run', 'scheduler.pid')));
    const age = since ? (Date.now() - since) / 3_600_000 : 0;
    const late = a.enabled && a.expected_every_hours && age > a.expected_every_hours * 1.5;
    if (late || (a.enabled && s.status === 'error')) troubled.push(a);
    return {
      agent: `${a.person} (${a.name})`, enabled: a.enabled, status: a.enabled ? s.status || 'never ran' : 'disabled', late: Boolean(late),
      last_run: s.last_run_finished || null, summary: s.summary || '', error: s.error || '',
      report: recent ? cut(fs.readFileSync(file, 'utf8')) : '',
    };
  });
  const input = JSON.stringify({
    today: lib.localParts(),
    standup: Number(lib.localParts().time.slice(0, 2)) < 12 ? 'morning: the plan for today' : 'afternoon: what got done today and what carries over',
    desks,
    open_alerts: lib.activeAlerts().map((a) => ({ level: a.level, title: a.title, detail: a.detail, since: a.first_seen })),
    decisions_waiting_for_owner: lib.allDecisions().filter((d) => !d.answer).map((d) => ({ from: d.agent, question: d.question, since: d.asked_at })),
    owner_open_reminders_and_todos: lib.allNotes().filter((n) => !n.done_at && n.kind !== 'order').map((n) => ({ kind: n.kind, text: n.text, remind_at: n.remind_at, about: n.agent || 'general' })),
    office_usage: lib.readJson(lib.P.usageSummary, {}),
    daily_budget_usd: config.daily_budget_usd,
  }, null, 1);
  // The manager reports a desk that failed or missed its time without waiting for judgement.
  const alerts = troubled.map((a) => ({
    key: `agent-late:${a.id}:${lib.localParts().date}`, level: 'urgent', agent: a.id,
    title: `${a.person} (${a.name}) لم يشتغل في موعده أو فشل تشغيله`,
  }));
  return { input, alerts };
}

module.exports = { collect };
