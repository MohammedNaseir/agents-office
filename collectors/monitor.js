'use strict';
// The monitor: counts, it does not think. No Claude call, so it costs nothing to run.
//  - what each office agent used (state/usage.jsonl, written by run-agent.js on every call)
//  - today's office spend against the daily budget set on the page
const fs = require('fs');

const DAYS = 7;
const BUDGET_WARN = 0.8;

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const usd = (n) => `$${n.toFixed(2)}`;

async function collect({ config, lib }) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayOf = (iso) => day.format(new Date(iso));
  const today = dayOf(new Date().toISOString());
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const names = Object.fromEntries(config.agents.map((a) => [a.id, `${a.person} (${a.name})`]));

  // Office agents
  const rows = fs.existsSync(lib.P.usage)
    ? fs.readFileSync(lib.P.usage, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.at >= since) : [];
  const byAgent = {};
  for (const r of rows) {
    const a = byAgent[r.agent] ||= { today: { runs: 0, usd: 0, tokens: 0 }, week: { runs: 0, usd: 0, tokens: 0 }, model: r.model };
    a.model = r.model;
    for (const b of dayOf(r.at) === today ? [a.today, a.week] : [a.week]) {
      b.runs++; b.usd += r.cost_usd || 0; b.tokens += r.input + r.output + r.cache_write;
    }
  }
  const total = (k) => Object.values(byAgent).reduce((sum, a) => sum + a[k].usd, 0);
  const todayUsd = total('today'), weekUsd = total('week');
  const budget = config.daily_budget_usd;

  const md = [];
  md.push(`# تقرير الاستهلاك — ${today}`, '');
  md.push('## وكلاء المكتب', '');
  md.push(budget
    ? `اليوم: **${usd(todayUsd)}** من حد يومي ${usd(budget)} (${Math.round((todayUsd / budget) * 100)}%). آخر 7 أيام: ${usd(weekUsd)}.`
    : `اليوم: **${usd(todayUsd)}**. آخر 7 أيام: ${usd(weekUsd)}. لا حد يومي محدد (يُضبط من لوحة الإدارة).`, '');
  md.push('| الوكيل | الموديل | تشغيلات اليوم | تكلفة اليوم | توكنز اليوم | تكلفة 7 أيام |', '|---|---|---|---|---|---|');
  for (const [id, a] of Object.entries(byAgent).sort((x, y) => y[1].week.usd - x[1].week.usd)) {
    md.push(`| ${names[id] || id} | \`${a.model}\` | ${a.today.runs} | ${usd(a.today.usd)} | ${fmt(a.today.tokens)} | ${usd(a.week.usd)} |`);
  }
  md.push('', 'التكلفة هي ما يحسبه Claude Code بسعر الـAPI لكل تشغيل؛ على الاشتراك هي مقياس للحجم وليست فاتورة.', '');
  md.push('## الخطة', '', 'نسبة المتبقي من الاشتراك نفسه لا تُقرأ من السيرفر (تظهر فقط داخل Claude Code بالأمر `/usage`). المتاح هنا هو الحد اليومي لوكلاء المكتب.');

  const over = budget && todayUsd > budget;
  const near = budget && todayUsd >= budget * BUDGET_WARN;
  lib.writeJson(lib.P.usageSummary, {
    updated_at: new Date().toISOString(), today_usd: Number(todayUsd.toFixed(2)), week_usd: Number(weekUsd.toFixed(2)),
    by_agent_today: Object.fromEntries(Object.entries(byAgent).map(([id, a]) => [id, { runs: a.today.runs, usd: Number(a.today.usd.toFixed(2)) }])),
  });
  return {
    report: {
      status: near ? 'attention' : 'done',
      summary: `المكتب اليوم ${usd(todayUsd)}${budget ? ` من ${usd(budget)}` : ''}؛ ${Object.values(byAgent).reduce((n, a) => n + a.today.runs, 0)} تشغيل اليوم.`,
      report_md: md.join('\n'),
      alerts: over ? [{ key: `budget:${today}`, level: 'urgent', title: `استهلاك المكتب تجاوز الحد اليومي: ${usd(todayUsd)} من ${usd(budget)}` }] : [],
    },
  };
}

module.exports = { collect };
