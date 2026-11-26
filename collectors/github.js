'use strict';
// GitHub follower: what changed since the last run on the personal account and the organizations
// (commits, PRs, issues, releases, failed CI), which follower each update belongs to, and the
// urgent alerts that need no judgement (failed CI, a PR waiting for the owner's review).
const path = require('path');
const gh = require('./gh');

const FIRST_RUN_HOURS = 24;
const short = (s, n = 140) => String(s || '').replace(/\s+/g, ' ').slice(0, n);

function listRepos(config, followerRepos) {
  const repos = new Map();
  for (const org of config.github.orgs || []) {
    for (const r of gh.tryGet(`orgs/${org}/repos`, { sort: 'pushed', per_page: 30 }, [])) repos.set(r.full_name, r);
  }
  const personal = gh.get('user/repos', { affiliation: 'owner', sort: 'pushed', per_page: config.github.personal_repos_checked || 30 });
  for (const r of Array.isArray(personal) ? personal : []) repos.set(r.full_name, r);
  for (const name of followerRepos) {
    if (!repos.has(name)) {
      const r = gh.tryGet(`repos/${name}`, {}, null);
      if (r && r.full_name) repos.set(name, r);
    }
  }
  return [...repos.values()].filter((r) => r.full_name && !r.archived);
}

function repoActivity(repo, since, user, ignored) {
  const name = repo.full_name;
  const commits = gh.tryGet(`repos/${name}/commits`, { since, per_page: 30 }, []).map((c) => ({
    sha: c.sha.slice(0, 7), author: c.commit.author?.name, at: c.commit.author?.date, message: short(c.commit.message),
  }));
  const touched = gh.tryGet(`repos/${name}/issues`, { since, state: 'all', sort: 'updated', per_page: 50 }, []);
  const item = (i) => ({
    number: i.number, title: short(i.title), state: i.state, by: i.user?.login, url: i.html_url,
    labels: i.labels.map((l) => l.name), assignees: i.assignees.map((a) => a.login),
    opened_now: i.created_at >= since, closed_now: Boolean(i.closed_at && i.closed_at >= since),
    merged_now: Boolean(i.pull_request?.merged_at && i.pull_request.merged_at >= since),
  });
  const releases = gh.tryGet(`repos/${name}/releases`, { per_page: 5 }, [])
    .filter((r) => r.published_at && r.published_at >= since)
    .map((r) => ({ tag: r.tag_name, name: short(r.name), url: r.html_url, at: r.published_at }));
  const runs = gh.tryGet(`repos/${name}/actions/runs`, { status: 'failure', created: `>=${since}`, per_page: 20 }, { workflow_runs: [] });
  // Still broken? A later run of the same workflow on the same branch that passed means it is not.
  const latest = {};
  const stillRed = (r) => {
    const key = `${r.workflow_id}:${r.head_branch}`;
    if (!(key in latest)) {
      const last = gh.tryGet(`repos/${name}/actions/workflows/${r.workflow_id}/runs`, { branch: r.head_branch, status: 'completed', per_page: 1 }, { workflow_runs: [] }).workflow_runs[0];
      latest[key] = !last || last.conclusion !== 'success';
    }
    return latest[key];
  };
  const failed = (runs.workflow_runs || []).map((r) => ({
    id: r.id, workflow: r.name, branch: r.head_branch, event: r.event, actor: r.triggering_actor?.login || r.actor?.login,
    title: short(r.display_title), url: r.html_url, at: r.created_at,
    // Mine to act on: a shared branch broke, or a run I started.
    mine: [repo.default_branch, 'main', 'staging'].includes(r.head_branch) || [r.actor?.login, r.triggering_actor?.login].includes(user),
    // Urgent only when it is mine, the workflow is not one the owner chose to ignore, and it is still red.
    urgent: ([repo.default_branch, 'main', 'staging'].includes(r.head_branch) || [r.actor?.login, r.triggering_actor?.login].includes(user)) && !ignored.includes(r.name) && stillRed(r),
  }));
  return {
    repo: name,
    commits,
    pull_requests: touched.filter((i) => i.pull_request).map(item),
    issues: touched.filter((i) => !i.pull_request).map(item),
    releases,
    failed_ci: failed,
  };
}

async function collect({ config, lib }) {
  const cursorFile = path.join(lib.P.state, 'github-cursor.json');
  const now = new Date().toISOString();
  const since = lib.readJson(cursorFile, null)?.since || new Date(Date.now() - FIRST_RUN_HOURS * 3_600_000).toISOString();
  const user = config.github.user;

  // A project follower is an agent with a project: its repositories are the project's.
  const followers = config.agents.filter((a) => a.project).map((a) => ({ ...a, repos: config.projects.find((p) => p.id === a.project)?.repos || [] }));
  const followerOf = (repo) => followers.find((a) => a.repos.includes(repo))
    || followers.find((a) => a.repos.some((r) => r.split('/')[0] === repo.split('/')[0] && (config.github.orgs || []).includes(repo.split('/')[0])));

  const activity = listRepos(config, followers.flatMap((a) => a.repos))
    .filter((r) => r.pushed_at >= since || r.updated_at >= since || followerOf(r.full_name))
    .map((r) => repoActivity(r, since.replace(/\.\d+Z$/, 'Z'), user, config.github.ci_ignore_workflows || []))
    .filter((a) => a.commits.length || a.pull_requests.length || a.issues.length || a.releases.length || a.failed_ci.length);

  const reviews = gh.tryGet('search/issues', { q: `is:open is:pr review-requested:${user} archived:false`, per_page: 30 }, { items: [] })
    .items?.map((i) => ({ repo: i.repository_url.split('/repos/')[1], number: i.number, title: short(i.title), by: i.user?.login, url: i.html_url })) || [];

  const alerts = [];
  for (const a of activity) {
    const owner = followerOf(a.repo)?.id;
    // One alert per workflow and branch a day, however many runs failed.
    const seen = new Set();
    for (const run of a.failed_ci.filter((r) => r.urgent)) {
      const what = `${run.workflow}:${run.branch}`;
      if (seen.has(what)) continue;
      seen.add(what);
      alerts.push({
        key: `ci-fail:${a.repo}:${what}:${now.slice(0, 10)}`, level: 'urgent', agent: owner,
        title: `فشل CI: ${run.workflow} على ${run.branch}`, detail: `${a.repo} — ${run.title}`, url: run.url,
      });
    }
  }
  for (const r of reviews) {
    alerts.push({
      key: `review:${r.repo}#${r.number}`, level: 'urgent', agent: followerOf(r.repo)?.id,
      title: `PR بده مراجعتك: #${r.number}`, detail: `${r.repo} — ${r.title} (${r.by})`, url: r.url,
    });
  }

  const known = lib.readJson(lib.P.alerts, {});
  const newReviews = reviews.filter((r) => !known[`review:${r.repo}#${r.number}`]);
  const onSuccess = () => lib.writeJson(cursorFile, { since: now });

  const handoffs = followers
    .map((f) => ({ to: f.id, note: activity.filter((a) => followerOf(a.repo)?.id === f.id) }))
    .filter((h) => h.note.length);

  const input = JSON.stringify({
    window: { since, until: now }, account: user, organizations: config.github.orgs || [],
    routing: Object.fromEntries(activity.map((a) => [a.repo, followerOf(a.repo)?.name || 'بدون متابع'])),
    waiting_for_my_review: reviews, activity,
  }, null, 1);
  // With nothing new no Claude call is made (unless the owner left an order: then this input is used).
  const skip = !activity.length && !newReviews.length ? 'لا جديد على GitHub منذ آخر فحص' : null;
  return { skip, input, alerts, handoffs, onSuccess };
}

module.exports = { collect };
