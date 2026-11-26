'use strict';
// Agents that work only when asked (set up with `schedule: {on_demand: true}`): no schedule and no
// data of their own. For an order they get their lead's plans, so the work fits the plan.
const fs = require('fs');
const path = require('path');

const LEAD_CHARS = 14000;

async function collect() {
  return { skip: 'يشتغل عند الطلب فقط' };
}

async function orderContext({ agent, config, lib }) {
  const lead = config.agents.find((a) => a.id === agent.lead);
  if (!lead) return {};
  if (lib.workspaceOf(lead.id).base === lib.workspaceOf(agent.id).base) return { team_lead: `${lead.person} (${lead.name})` }; // one shared folder: already in <workspace>
  let room = LEAD_CHARS;
  const files = [];
  for (const f of lib.listWorkspace(lead.id)) {
    let text;
    try { text = fs.readFileSync(path.join(lib.workspaceOf(lead.id).base, f.path), 'utf8'); } catch { continue; } // archived a moment ago
    if (text.length > room) { files.push({ path: f.path, content: '(لم يُدرج لضيق المساحة)' }); continue; }
    room -= text.length;
    files.push({ path: f.path, modified: f.modified, content: text });
  }
  return { team_lead: `${lead.person} (${lead.name})`, team_lead_files: files };
}

module.exports = { collect, orderContext };
