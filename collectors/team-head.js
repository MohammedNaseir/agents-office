'use strict';
// A team head's facts (the marketing head, the design head): its people (who is on, who has open
// tasks and from whom), what was handed out and answered lately in the team, and the questions
// waiting for the owner. The plans, calendars and post files reach it through the team's shared
// workspace folder.
async function context({ agent, config, lib }) {
  const notes = lib.allNotes();
  const who = (id) => { const a = config.agents.find((x) => x.id === id); return a ? `${a.person} (${a.name})` : id || 'the owner'; };
  const team = config.agents.filter((a) => agent.team.includes(a.id));
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  return {
    today: lib.localParts(),
    team: team.map((a) => ({
      id: a.id, who: who(a.id), enabled: a.enabled, works: a.on_demand ? 'on demand' : a.schedule_label, status: lib.readAgentState(a.id).status || 'idle',
      open_tasks: notes.filter((n) => n.agent === a.id && n.kind === 'order' && !n.done_at).map((n) => ({ from: who(n.from), task: n.text.slice(0, 200), since: n.created_at })),
      tasks_last_7_days: notes.filter((n) => n.agent === a.id && n.kind === 'order' && n.created_at >= week).length,
    })),
    tasks_in_the_team_last_7_days: notes.filter((n) => n.kind === 'order' && !n.system && n.created_at >= week && agent.team.includes(n.agent))
      .slice(0, 25).map((n) => ({ to: who(n.agent), from: who(n.from), task: n.text.slice(0, 160), answered: Boolean(n.done_at), answer: String(n.reply || '').slice(0, 300) })),
    questions_waiting_for_the_owner: lib.allDecisions().filter((d) => !d.answer && agent.team.includes(d.agent)).map((d) => ({ from: who(d.agent), question: d.question })),
  };
}

const collect = async (ctx) => ({ input: JSON.stringify(await context(ctx), null, 1) });
const orderContext = (ctx) => context(ctx);

module.exports = { collect, orderContext };
