#!/usr/bin/env node
'use strict';
// The office page: a small password-protected server with no dependencies besides the
// vendored three.js. It reads the state and report files; what it may write is listed under
// "The management panel" below, plus "dismissed" on an alert. It listens on 127.0.0.1 by default (OFFICE_BIND changes it); a reverse proxy adds the domain and HTTPS.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('../bin/lib');

const PUBLIC = path.join(__dirname, 'public');
const THREE = path.join(__dirname, 'vendor', 'three');
const SESSION_DAYS = 30;
const TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.webm': 'video/webm', '.ttf': 'font/ttf', '.otf': 'font/otf', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

const PORT = Number(process.env.OFFICE_PORT || lib.loadConfig().port || 4800);
// 127.0.0.1 by default; "office start --lan" sets 0.0.0.0.
const BIND = process.env.OFFICE_BIND || '127.0.0.1';
// The password hash and the session secret live in state/auth.json and are read on every
// request, so a password changed on the page (or by bin/set-password.js) applies at once.
const auth = () => lib.readJson(lib.P.auth, null);
if (!auth()) {
  console.error('No password set. Run: office password');
  process.exit(1);
}


const sign = (value) => crypto.createHmac('sha256', auth().secret).update(value).digest('base64url');

function passwordMatches(password) {
  const [salt, hash] = auth().hash.split(':');
  const given = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64);
  const stored = Buffer.from(hash, 'hex');
  return given.length === stored.length && crypto.timingSafeEqual(given, stored);
}

// The single owner's cookie is "<expires>.<mac>".
function signedIn(req) {
  const cookie = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith('office='));
  if (!cookie) return false;
  const parts = cookie.slice('office='.length).split('.');
  if (parts.length !== 2 || !parts[0] || Number(parts[0]) < Date.now()) return false;
  const expected = sign(parts[0]);
  return parts[1].length === expected.length && crypto.timingSafeEqual(Buffer.from(parts[1]), Buffer.from(expected));
}
const cookieFor = (https) => {
  const expires = String(Date.now() + SESSION_DAYS * 86_400_000);
  return `office=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86_400}${https ? '; Secure' : ''}`;
};

// The owner's cookie is "<expires>.<mac>"; another person's is "<expires>.<user id>.<mac>", signed
// Wrong passwords: five tries per address, then a 15-minute wait.
const attempts = new Map();
function blocked(ip) {
  const a = attempts.get(ip);
  return a && a.count >= 5 && Date.now() - a.last < 15 * 60_000;
}
function failed(ip) {
  const a = attempts.get(ip);
  const fresh = !a || Date.now() - a.last > 15 * 60_000;
  attempts.set(ip, { count: fresh ? 1 : a.count + 1, last: Date.now() });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'none'",
    ...headers,
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function sendFile(res, base, relative) {
  const file = path.join(base, relative);
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: 'not found' });
  // Fonts, the figure model and three.js never change between deploys: the browser may keep them.
  const keep = /\.(woff2|glb)$/.test(file) || file.startsWith(THREE) ? { 'cache-control': 'private, max-age=604800' } : {};
  send(res, 200, fs.readFileSync(file), { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', ...keep });
}

function readBody(req, limit = 10_000) {
  if (req.parsed) return Promise.resolve(req.parsed);
  return new Promise((done) => {
    const resolve = (value) => { req.parsed = value; done(value); };
    let data = '';
    req.on('data', (chunk) => { data += chunk; if (data.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

// A state-changing request must come from the page itself.
function sameOrigin(req) {
  const origin = req.headers.origin;
  try { return !origin || new URL(origin).host === req.headers.host; } catch { return false; }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://office');
  // Forwarding headers are believed only from a proxy on this machine; v1 may be bound to the LAN,
  // where anyone could otherwise forge them to dodge the login limit or get a Secure cookie over HTTP.
  const peer = req.socket.remoteAddress || '';
  const proxied = peer === '::1' || peer === '127.0.0.1' || peer.startsWith('::ffff:127.');
  const ip = proxied ? String(req.headers['x-forwarded-for'] || peer).split(',')[0].trim() : peer;
  const https = proxied && req.headers['x-forwarded-proto'] === 'https';

  try {
    if (req.method === 'POST' && url.pathname === '/api/login') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      if (blocked(ip)) return send(res, 429, { error: 'محاولات كثيرة. جرّب بعد ربع ساعة.' });
      const { password } = await readBody(req);
      if (!password || !passwordMatches(password)) {
        failed(ip);
        return send(res, 401, { error: 'كلمة السر غير صحيحة' });
      }
      attempts.delete(ip);
      return send(res, 200, { ok: true }, { 'set-cookie': cookieFor(https) });
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      return send(res, 200, { ok: true }, { 'set-cookie': 'office=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
    }

    // The sign-in page and its own files only.
    const open = ['/login.html', '/login.js', '/style.css'];
    if (!signedIn(req) && !open.includes(url.pathname) && !/^\/fonts\/[a-z0-9-]+\.woff2$/.test(url.pathname)) {
      if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'unauthorized' });
      return send(res, 302, '', { location: '/login.html' });
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return send(res, 200, lib.buildStatus()); // rebuilt on every read: cheap, and never stale
    }
    if (req.method === 'GET' && url.pathname === '/api/report') {
      // The file comes from the agent's own state, never from the request.
      const agent = lib.loadConfig().agents.find((a) => a.id === url.searchParams.get('agent'));
      if (!agent) return send(res, 404, { error: 'not found' });
      const state = lib.readAgentState(agent.id);
      // The latest report, or an earlier one of this agent picked from its record.
      // Agent ids are [a-z0-9-]+ (project-shop); escaped anyway, and the name has no "/" or "..".
      const NAME = new RegExp(`^reports/\\d{4}-\\d{2}-\\d{2}/${agent.id.replace(/[^a-z0-9-]/g, '')}-\\d{4}\\.md$`);
      const asked = url.searchParams.get('file');
      const rel = asked && NAME.test(asked) ? asked : state.last_report?.file;
      const file = rel && path.join(lib.P.root, rel);
      const ok = file && file.startsWith(lib.P.reports + path.sep) && fs.existsSync(file);
      const earlier = [];
      for (const day of fs.readdirSync(lib.P.reports).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse().slice(0, 45)) {
        for (const f of fs.readdirSync(path.join(lib.P.reports, day)).filter((x) => NAME.test(`reports/${day}/${x}`)).sort().reverse()) earlier.push(`reports/${day}/${f}`);
      }
      const image = null; // reports carry no images in v1
      return send(res, 200, { agent: agent.id, name: agent.name, file: ok ? rel : null, at: state.last_report?.at || null, markdown: ok ? fs.readFileSync(file, 'utf8') : '', image, earlier: earlier.slice(0, 60) });
    }
    // An agent's workspace files (plans, drafts): the owner reads, edits, adds and deletes them here.
    if (url.pathname === '/api/file' || url.pathname === '/api/file/delete' || url.pathname === '/api/file/archive') {
      const body = req.method === 'POST' ? await readBody(req, 200_000) : {};
      if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const agent = lib.loadConfig().agents.find((a) => a.id === (body.agent || url.searchParams.get('agent')));
      if (!agent) return send(res, 404, { error: 'not found' });
      if (req.method === 'GET') {
        const file = lib.workspaceFile(agent.id, url.searchParams.get('path'));
        if (!file || !fs.existsSync(file)) return send(res, 404, { error: 'not found' });
        return send(res, 200, { path: url.searchParams.get('path'), content: fs.readFileSync(file, 'utf8') });
      }
      if (url.pathname === '/api/file/archive') {
        const problem = lib.archiveWorkspaceFile(agent.id, body.path);
        if (problem) return send(res, 400, { error: problem });
        lib.logChange('owner', agent.id, `أرشف الملف ${String(body.path).slice(0, 80)}`);
      } else if (url.pathname === '/api/file/delete') { lib.deleteWorkspaceFile(agent.id, body.path); lib.logChange('owner', agent.id, `حذف الملف ${String(body.path).slice(0, 80)}`); }
      else {
        const problem = lib.writeWorkspaceFile(agent.id, body.path, body.content ?? '');
        if (problem) return send(res, 400, { error: problem });
        lib.logChange('owner', agent.id, `عدّل الملف ${body.path}`);
      }
      return send(res, 200, lib.buildStatus());
    }
    if (req.method === 'GET' && url.pathname === '/api/notebook') {
      // An agent's own notebook and the names of its reference files (its folder is read-only here).
      const agent = lib.loadConfig().agents.find((a) => a.id === url.searchParams.get('agent'));
      if (!agent) return send(res, 404, { error: 'not found' });
      const dir = path.join(lib.P.agents, agent.id);
      const file = path.join(dir, 'notebook.md');
      return send(res, 200, {
        notebook: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '',
        references: [],
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/alerts/dismiss') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const { key } = await readBody(req);
      lib.withStateLock(() => {
        const store = lib.readJson(lib.P.alerts, {});
        if (store[key]) store[key].dismissed = true;
        lib.writeJson(lib.P.alerts, store);
      });
      // A reminder that was acknowledged is done.
      if (String(key).startsWith('reminder:')) lib.finishNotes([String(key).slice('reminder:'.length)], 'owner');
      return send(res, 200, lib.buildStatus());
    }

    // The management panel. Everything it can change is listed here: an agent's model (from a
    // fixed list), on/off and note; a run request; an answer to a decision; the daily budget.
    // The archive: put one file, or everything, back where it was.
    if (url.pathname === '/api/archive/restore' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const body = await readBody(req);
      const result = lib.restoreArchive(body.all ? null : { root: String(body.root), day: String(body.day), path: String(body.path) });
      lib.logChange('owner', '', body.all ? `رجّع كل الأرشيف (${result.back} ملف)` : `رجّع من الأرشيف: ${String(body.path).slice(0, 80)}`);
      return send(res, 200, { ...lib.buildStatus(), restored: result });
    }
    // An agent's standing brief: the owner reads it and may rewrite it.
    if (url.pathname === '/api/instructions') {
      const body = req.method === 'POST' ? await readBody(req, 60_000) : {};
      if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const agent = lib.loadConfig().agents.find((a) => a.id === (body.agent || url.searchParams.get('agent')));
      if (!agent || agent.id === 'monitor') return send(res, 404, { error: 'not found' });
      if (req.method === 'GET') return send(res, 200, { text: lib.readInstructions(agent.id) });
      const problem = lib.writeInstructions(agent.id, body.text ?? '');
      if (problem) return send(res, 400, { error: problem });
      lib.logChange('owner', agent.id, 'تعديل التكليف (البرومبت)');
      return send(res, 200, lib.buildStatus());
    }
    // The week's priorities: the general manager writes them, the owner may too.
    if (url.pathname === '/api/priorities' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const body = await readBody(req, 20_000);
      lib.writePriorities(body.text ?? '');
      lib.logChange('owner', '', 'تعديل أولويات المكتب');
      return send(res, 200, lib.buildStatus());
    }
    // The company memory: one page every agent reads.
    if (url.pathname === '/api/company' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const body = await readBody(req, 40_000);
      lib.writeCompany(body.text ?? '');
      lib.logChange('owner', '', 'تعديل ذاكرة الشركة');
      return send(res, 200, lib.buildStatus());
    }


    if (req.method === 'POST' && url.pathname === '/api/password') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      if (blocked(ip)) return send(res, 429, { error: 'محاولات كثيرة. جرّب بعد ربع ساعة.' });
      const body = await readBody(req);
      if (!passwordMatches(body.current || '')) { failed(ip); return send(res, 401, { error: 'كلمة السر الحالية غير صحيحة' }); }
      if (String(body.next || '').length < 12) return send(res, 400, { error: 'الكلمة الجديدة لازم 12 حرف أو أكثر' });
      if (body.next === body.current) return send(res, 400, { error: 'اختر كلمة مختلفة عن الحالية' });
      require('../bin/set-password').store(String(body.next), false);
      lib.logChange('owner', '', 'تغيير كلمة سر الموقع');
      // Every other signed-in browser is signed out; this one gets a fresh cookie.
      const expires = String(Date.now() + SESSION_DAYS * 86_400_000);
      return send(res, 200, lib.buildStatus(), { 'set-cookie': `office=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86_400}${https ? '; Secure' : ''}` });
    }

    if (req.method === 'POST' && ['/api/note', '/api/note/done', '/api/note/delete'].includes(url.pathname)) {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const body = await readBody(req);
      if (url.pathname === '/api/note') {
        const agent = body.agent ? lib.loadConfig().agents.find((a) => a.id === body.agent) : null;
        if (body.agent && !agent) return send(res, 404, { error: 'not found' });
        if (!lib.NOTE_KINDS.includes(body.kind) || !String(body.text || '').trim()) return send(res, 400, { error: 'اكتب الملاحظة أولاً' });
        if (body.kind === 'order' && (!agent || agent.id === 'monitor')) return send(res, 400, { error: 'الأمر يحتاج وكيلاً ينفّذه' });
        const at = body.remind_at ? new Date(body.remind_at) : null;
        if (at && Number.isNaN(at.getTime())) return send(res, 400, { error: 'وقت غير صالح' });
        lib.addNote({ agent: agent?.id, kind: body.kind, text: body.text, remind_at: at ? at.toISOString() : null,  });
        lib.logChange('owner', agent?.id, `${{ order: 'أمر', reminder: 'تذكير', todo: 'مهمة' }[body.kind]}: ${String(body.text).trim().slice(0, 120)}`);
        // An order is carried out now when its agent is on: the scheduler starts the agent's normal run.
        if (body.kind === 'order' && agent.enabled) {
          fs.mkdirSync(lib.P.requests, { recursive: true });
          fs.writeFileSync(path.join(lib.P.requests, `${agent.id}.orders`), '');
        }
      } else if (url.pathname === '/api/note/done') {
        lib.finishNotes([String(body.id)], 'owner');
      } else {
        lib.changeNotes((notes) => { const i = notes.findIndex((n) => n.id === body.id); if (i >= 0) notes.splice(i, 1); });
      }
      return send(res, 200, lib.buildStatus());
    }

    if (req.method === 'POST' && ['/api/agent', '/api/agent/run', '/api/decision', '/api/budget'].includes(url.pathname)) {
      if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' });
      const body = await readBody(req);
      const agent = lib.loadConfig().agents.find((a) => a.id === body.id);

      if (url.pathname === '/api/agent') {
        if (!agent) return send(res, 404, { error: 'not found' });
        const reads = typeof lib.READS === 'function' ? lib.READS() : lib.READS;
        const readsOk = body.reads !== undefined && Object.prototype.hasOwnProperty.call(reads || {}, body.reads);
        if (body.model !== undefined && !lib.MODELS.some((m) => m.id === body.model)) return send(res, 400, { error: 'موديل غير معروف' });
        if (body.engine !== undefined && body.engine !== '' && !lib.engines.NAMES.includes(body.engine)) return send(res, 400, { error: 'محرّك غير معروف' });
        if (body.enabled !== undefined && agent.locked) return send(res, 400, { error: agent.locked });
        lib.saveSettings((s) => {
          const own = s.agents[agent.id] ||= {};
          if (body.model !== undefined) own.model = body.model;
          if (body.engine !== undefined) { if (body.engine) own.engine = body.engine; else delete own.engine; }
          if (body.enabled !== undefined) own.enabled = Boolean(body.enabled);
          if (body.note !== undefined) own.note = String(body.note).slice(0, 1000);
          // The owner sets a permission himself here; the security agent's way (a request he answers) stays too.
          if (body.reads !== undefined && readsOk && agent.id !== 'monitor') own.reads = body.reads;
          if (body.web !== undefined && agent.id !== 'monitor') own.web = Boolean(body.web);
        });
        if (body.model !== undefined && body.model !== agent.model) lib.logChange('owner', agent.id, `الموديل: من ${lib.MODELS.find((m) => m.id === agent.model)?.label} إلى ${lib.MODELS.find((m) => m.id === body.model).label}`);
        if (body.engine !== undefined && (body.engine || '') !== agent.engine_choice) lib.logChange('owner', agent.id, body.engine ? `المحرّك: ${lib.engines.LABELS[body.engine]}` : 'المحرّك: عاد إلى افتراضي المكتب');
        if (readsOk) lib.logChange('owner', agent.id, `صلاحية القراءة: ${body.reads}`);
        if (body.web !== undefined) lib.logChange('owner', agent.id, body.web ? 'صلاحية: بحث على الإنترنت' : 'صلاحية: إيقاف بحث الإنترنت');
        if (body.enabled !== undefined && Boolean(body.enabled) !== agent.enabled) lib.logChange('owner', agent.id, body.enabled ? 'تفعيل' : 'إيقاف');
        if (body.note !== undefined && String(body.note) !== agent.note) lib.logChange('owner', agent.id, body.note ? `توجيه دائم: ${String(body.note).slice(0, 120)}` : 'حذف التوجيه الدائم');
      } else if (url.pathname === '/api/agent/run') {
        if (!agent) return send(res, 404, { error: 'not found' });
        if (!agent.enabled) return send(res, 400, { error: 'الوكيل موقوف' });
        fs.mkdirSync(lib.P.requests, { recursive: true });
        fs.writeFileSync(path.join(lib.P.requests, agent.id), ''); // the scheduler picks it up
        lib.logChange('owner', agent.id, 'تشغيل يدوي');
      } else if (url.pathname === '/api/decision') {
        if (!['yes', 'no', 'later'].includes(body.answer)) return send(res, 400, { error: 'bad answer' });
        const decided = lib.decide(String(body.key), body.answer, body.note);
        if (!decided) return send(res, 404, { error: 'not found' });
      } else {
        // The dollar cap (usd) and the cap on the number of model runs a day (runs): either one, or both.
        const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
        const usd = !has('usd') || body.usd === null || body.usd === '' ? null : Number(body.usd);
        const runs = !has('runs') || body.runs === null || body.runs === '' ? null : Number(body.runs);
        if (!has('usd') && !has('runs')) return send(res, 400, { error: 'رقم غير صالح' });
        if (has('usd') && usd !== null && !(usd > 0 && usd < 10_000)) return send(res, 400, { error: 'رقم غير صالح' });
        if (has('runs') && runs !== null && !(Number.isInteger(runs) && runs > 0 && runs <= 100_000)) return send(res, 400, { error: 'رقم غير صالح' });
        lib.saveSettings((s) => { if (has('usd')) s.daily_budget_usd = usd; if (has('runs')) s.daily_runs = runs; });
        if (has('usd')) lib.logChange('owner', '', usd ? `الحد اليومي: $${usd}` : 'إلغاء الحد اليومي');
        if (has('runs')) lib.logChange('owner', '', runs ? `حد التشغيلات اليومي: ${runs}` : 'إلغاء حد التشغيلات اليومي');
      }
      return send(res, 200, lib.buildStatus());
    }

    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    if (url.pathname === '/') return sendFile(res, PUBLIC, 'index.html');
    if (url.pathname.startsWith('/vendor/three/')) {
      const rel = url.pathname.slice('/vendor/three/'.length);
      if (!/^(build\/three\.module\.js|examples\/jsm\/(controls\/OrbitControls|renderers\/CSS2DRenderer|loaders\/GLTFLoader|utils\/BufferGeometryUtils|utils\/SkeletonUtils)\.js)$/.test(rel)) return send(res, 404, { error: 'not found' });
      if (rel.startsWith('build/')) return sendFile(res, THREE, rel);
      // The add-ons import the bare name 'three'; point it at our copy (no import map: the CSP allows no inline script).
      const source = fs.readFileSync(path.join(THREE, rel), 'utf8').replace(/from 'three'/g, "from '/vendor/three/build/three.module.js'");
      return send(res, 200, source, { 'content-type': TYPES['.js'] });
    }
    return sendFile(res, PUBLIC, path.normalize(url.pathname).replace(/^\/+/, ''));
  } catch (err) {
    console.error(err);
    send(res, 500, { error: 'server error' });
  }
}).listen(PORT, BIND, () => console.log(`office page on http://${BIND}:${PORT}`));
