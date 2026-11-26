'use strict';
// Collector of a project follower: refreshes the agent's own read-only copy of
// each repository (never the developer's working copies), then gathers the last day's commits,
// open PRs, issues, milestones, what the GitHub follower passed on, and the previous report.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const gh = require('./gh');

const DAY_MS = 86_400_000;
const short = (s, n = 140) => String(s || '').replace(/\s+/g, ' ').slice(0, n);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

// Private repositories need the user's GitHub sign-in: `gh repo clone` uses it (and `gh auth
// setup-git`, run by `office setup`/`doctor`, lets later fetches use it too). Plain https is the
// fallback for public ones. OFFICE_GIT_BASE (tests): clone from <base>/<owner>/<repo>. Read-only: nothing is ever pushed.
function cloneMirror(dir, fullName) {
  const cwd = path.dirname(dir);
  if (process.env.OFFICE_GIT_BASE) return git(cwd, 'clone', '--quiet', `${process.env.OFFICE_GIT_BASE.replace(/\/+$/, '')}/${fullName}`, dir);
  try {
    execFileSync(process.env.OFFICE_GH_BIN || 'gh', ['repo', 'clone', fullName, dir, '--', '--quiet', '--depth', '50'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 });
  } catch (err) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); // a half clone would block the retry
    git(cwd, 'clone', '--quiet', '--depth', '50', `https://github.com/${fullName}.git`, dir);
  }
}

function refreshMirror(dir, fullName) {
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    cloneMirror(dir, fullName);
  }
  git(dir, 'fetch', '--quiet', '--prune', 'origin');
  let head;
  try { head = git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'); } catch { git(dir, 'remote', 'set-head', 'origin', '--auto'); head = git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'); }
  git(dir, 'checkout', '--quiet', '--detach', head);
  return head.replace('origin/', '');
}

function repoState(agent, fullName, lib) {
  const dir = path.join(lib.P.root, 'mirrors', agent.project, fullName.split('/')[1]);
  const defaultBranch = refreshMirror(dir, fullName);
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const log = git(dir, 'log', '--remotes', `--since=${since}`, '--max-count=80', '--date=iso-strict', '--pretty=%h|%an|%ad|%s|%D');
  const person = (u) => u?.login;
  const issues = gh.tryGet(`repos/${fullName}/issues`, { state: 'open', sort: 'updated', per_page: 40 }, []).filter((i) => !i.pull_request);
  return {
    repo: fullName,
    local_copy: path.basename(dir),
    default_branch: defaultBranch,
    commits_last_24h: log ? log.split('\n').map((l) => short(l, 220)) : [],
    open_pull_requests: gh.tryGet(`repos/${fullName}/pulls`, { state: 'open', sort: 'updated', direction: 'desc', per_page: 30 }, []).map((p) => ({
      number: p.number, title: short(p.title), by: person(p.user), draft: p.draft, branch: p.head.ref, base: p.base.ref,
      opened: p.created_at, updated: p.updated_at, labels: p.labels.map((l) => l.name),
      reviewers_requested: p.requested_reviewers.map(person), url: p.html_url,
    })),
    open_issues_recently_updated: issues.map((i) => ({
      number: i.number, title: short(i.title), labels: i.labels.map((l) => l.name), assignees: i.assignees.map(person),
      milestone: i.milestone?.title || null, opened: i.created_at, updated: i.updated_at, url: i.html_url,
    })),
    closed_last_24h: gh.tryGet(`repos/${fullName}/issues`, { state: 'closed', since, sort: 'updated', per_page: 40 }, [])
      .filter((i) => i.closed_at >= since)
      .map((i) => ({ number: i.number, title: short(i.title), kind: i.pull_request ? 'pr' : 'issue', merged: Boolean(i.pull_request?.merged_at) })),
    open_milestones: gh.tryGet(`repos/${fullName}/milestones`, { state: 'open', per_page: 20 }, []).map((m) => ({
      title: m.title, open: m.open_issues, closed: m.closed_issues, due: m.due_on,
    })),
  };
}

async function collect({ agent, config, lib }) {
  const project = config.projects.find((x) => x.id === agent.project) || { name: agent.project, repos: [] };
  const inboxFile = path.join(lib.P.inbox, `${agent.id}.jsonl`);
  const inboxRaw = fs.existsSync(inboxFile) ? fs.readFileSync(inboxFile, 'utf8') : '';
  const inbox = inboxRaw.split('\n').filter(Boolean).map((l) => JSON.parse(l));

  const previous = lib.readAgentState(agent.id).last_report?.file;
  const previousText = previous && fs.existsSync(path.join(lib.P.root, previous))
    ? fs.readFileSync(path.join(lib.P.root, previous), 'utf8').slice(0, 6000) : '';

  const input = JSON.stringify({
    today: lib.localParts(),
    project: project.name,
    repositories: project.repos.map((r) => repoState(agent, r, lib)),
    ...(project.repos.length ? {} : { note: 'هذا المشروع بلا مستودعات مضافة بعد: اذكر ذلك في التقرير واقترح إضافتها بـ office add project.' }),
    passed_on_by_github_room: inbox,
    previous_report: previousText,
  }, null, 1);

  // Only what was read is removed: updates that arrive during the run stay for the next one.
  const onSuccess = () => lib.withStateLock(() => {
    fs.mkdirSync(path.dirname(inboxFile), { recursive: true });
    const current = fs.existsSync(inboxFile) ? fs.readFileSync(inboxFile, 'utf8') : '';
    fs.writeFileSync(inboxFile, current.startsWith(inboxRaw) ? current.slice(inboxRaw.length) : current);
  });
  return { input, onSuccess };
}

module.exports = { collect };
