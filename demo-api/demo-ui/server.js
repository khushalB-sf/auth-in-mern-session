// Live-demo UI server. Zero dependencies.  Run:  npm run demo:ui   → http://localhost:5173
//
// It plays the role of the BROWSER for the demo:
//   • serves the UI and proxies /api/* to the API (same origin → no CORS fuss)
//   • keeps a separate cookie jar per actor (alice, bob), because a real browser has only one
//     jar and the demo needs two users. Cookies are stored with their flags and sent back only when
//     the request path matches the cookie's Path, exactly like a browser.
//   • exposes /demo/* helpers: cookie-jar view, toggle the IDOR bug in posts.routes.js, show source.
// Localhost only. The IDOR toggle edits ONE line of src/modules/posts/posts.routes.js and restores it on exit.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const env = Object.fromEntries(
  (fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '')
    .split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));

const UI_PORT = Number(process.env.UI_PORT || 4545);
const API_URL = process.env.API_URL || `http://127.0.0.1:${env.PORT || 4000}`;
const DB = (env.MONGO_URI || '').split('/').pop().split('?')[0] || 'authdemo';

// ── the one line we toggle for the IDOR demo ───────────────────────────────
const ROUTES = path.join(root, 'src/modules/posts/posts.routes.js');
const SAFE = '{ _id: req.params.id, owner: req.user.id }';
const BUGGY = '{ _id: req.params.id }';
const isBuggy = () => fs.readFileSync(ROUTES, 'utf8').includes(`${BUGGY}, req.body`);
function setBug(on) {
  const src = fs.readFileSync(ROUTES, 'utf8');
  const [from, to] = on ? [`${SAFE}, req.body`, `${BUGGY}, req.body`] : [`${BUGGY}, req.body`, `${SAFE}, req.body`];
  if (src.includes(to)) return true; // already in the requested state
  if (!src.includes(from)) throw new Error('posts.routes.js was changed by hand, expected line not found');
  fs.writeFileSync(ROUTES, src.replace(from, to));
  return true;
}
const restore = () => { try { if (isBuggy()) setBug(false); } catch { /* ignore */ } };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { restore(); process.exit(0); });
process.on('exit', restore);

const SOURCES = {
  authenticate: 'src/middlewares/authenticate.js',
  authorize: 'src/middlewares/authorize.js',
  tokens: 'src/modules/auth/tokens.js',
  posts: 'src/modules/posts/posts.routes.js',
  schema: 'src/modules/auth/auth.schema.js',
  authroutes: 'src/modules/auth/auth.routes.js',
};

// ── per-actor cookie jars ───────────────────────────────────────────────────
const jars = {}; // actor -> { cur: {name,value,path,httpOnly,sameSite,secure,maxAge}|null, prev: string|null }
const jar = (a) => (jars[a] ??= { cur: null, prev: null });
const mask = (v) => (v ? `${v.slice(0, 6)}...${v.slice(-4)} (${v.length} chars)` : '');

function parseSetCookie(s) {
  const [pair, ...attrs] = s.split(';').map((x) => x.trim());
  const i = pair.indexOf('=');
  const c = { name: pair.slice(0, i), value: pair.slice(i + 1), path: '/', httpOnly: false, secure: false, sameSite: null, maxAge: null, expired: false };
  for (const a of attrs) {
    const [k, ...v] = a.split('='); const val = v.join('=');
    switch (k.toLowerCase()) {
      case 'path': c.path = val; break;
      case 'httponly': c.httpOnly = true; break;
      case 'secure': c.secure = true; break;
      case 'samesite': c.sameSite = val; break;
      case 'max-age': c.maxAge = Number(val); if (c.maxAge <= 0) c.expired = true; break;
      case 'expires': if (new Date(val).getTime() < Date.now()) c.expired = true; break;
      default:
    }
  }
  if (!c.value) c.expired = true;
  return c;
}
function updateJar(actor, cookies) {
  const j = jar(actor);
  for (const c of cookies) {
    if (c.expired) { if (j.cur) j.prev = j.cur.value; j.cur = null; continue; }
    if (j.cur && j.cur.value !== c.value) j.prev = j.cur.value;
    j.cur = c;
  }
}
const publicCookie = (c) => c && ({ name: c.name, preview: mask(c.value), path: c.path, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, maxAge: c.maxAge });

// ── helpers ─────────────────────────────────────────────────────────────────
const readBody = (req) => new Promise((ok) => { const b = []; req.on('data', (d) => b.push(d)); req.on('end', () => ok(Buffer.concat(b))); });
const send = (res, status, body, type = 'application/json', extra = {}) => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const apiUp = async () => { try { return (await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForApi(ms = 8000) { const t = Date.now(); await sleep(1200); while (Date.now() - t < ms) { if (await apiUp()) return true; await sleep(300); } return false; }

async function proxy(req, res, url) {
  const actor = /^[a-z]{1,12}$/.test(req.headers['x-actor'] || '') ? req.headers['x-actor'] : 'anon';
  const mode = req.headers['x-demo-cookie'] || 'current'; // current | last | previous | none
  const j = jar(actor);
  const headers = {};
  for (const h of ['content-type', 'authorization']) if (req.headers[h]) headers[h] = req.headers[h];

  // a browser sends a cookie only when the request path is inside the cookie's Path
  let cookieSent = '';
  const c = j.cur;
  const pathOk = (p) => !p || url.pathname.startsWith(p);
  let value = null;
  if (mode === 'previous' && j.prev) { value = j.prev; cookieSent = 'rt (OLD, already rotated)'; }
  else if (mode === 'last') { value = c?.value ?? j.prev; cookieSent = c ? 'rt (current)' : 'rt (the one from before logout)'; }
  else if (mode === 'current' && c && pathOk(c.path)) { value = c.value; cookieSent = 'rt (current)'; }
  else if (mode === 'current' && c) cookieSent = `none: path ${url.pathname} is outside Path=${c.path}`;
  if (value) headers.cookie = `rt=${value}`;

  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
  let up;
  try { up = await fetch(API_URL + url.pathname + url.search, { method: req.method, headers, body: body?.length ? body : undefined, redirect: 'manual' }); }
  catch { return send(res, 502, { message: `API not reachable at ${API_URL}. Is "npm run dev" running?` }); }

  const setCookies = up.headers.getSetCookie().map(parseSetCookie);
  updateJar(actor, setCookies);
  const text = await up.text();
  send(res, up.status, text, up.headers.get('content-type') || 'application/json', {
    'X-Demo-Set-Cookie': JSON.stringify(setCookies.map((x) => ({ ...publicCookie(x), expired: x.expired }))),
    'X-Demo-Cookie-Sent': cookieSent,
  });
}

async function demo(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /demo/state') {
    return send(res, 200, {
      api: { up: await apiUp(), url: API_URL },
      bug: isBuggy(),
      jars: Object.fromEntries(Object.entries(jars).map(([a, j]) => [a, { cookie: publicCookie(j.cur), hasPrevious: !!j.prev }])),
    });
  }
  if (route === 'POST /demo/bug') {
    const { on } = JSON.parse((await readBody(req)).toString() || '{}');
    try { setBug(!!on); } catch (e) { return send(res, 409, { message: e.message }); }
    return send(res, 200, { bug: isBuggy(), reloaded: await waitForApi() });
  }
  if (route === 'GET /demo/source') {
    const f = SOURCES[url.searchParams.get('name')];
    return f ? send(res, 200, fs.readFileSync(path.join(root, f), 'utf8'), 'text/plain; charset=utf-8') : send(res, 404, { message: 'unknown source' });
  }
  if (route === 'POST /demo/promote') { // role changes are server-side only: there is no API for it
    const { email } = JSON.parse((await readBody(req)).toString() || '{}');
    if (!/^[\w.+-]+@[\w.-]+$/.test(email || '')) return send(res, 400, { ok: false, error: 'bad email' });
    return execFile('docker', ['compose', 'exec', '-T', 'mongo', 'mongosh', DB, '--quiet', '--eval',
      `db.users.updateOne({email:'${email}'},{$set:{role:'admin'}}).modifiedCount`], { cwd: root, timeout: 20000 },
    (err, out) => send(res, 200, err ? { ok: false, error: 'docker compose / mongo container not available' } : { ok: Number(out.trim()) === 1, modified: out.trim() }));
  }
  if (route === 'POST /demo/reset') {
    for (const k of Object.keys(jars)) delete jars[k];
    const wasBuggy = isBuggy(); restore();
    if (wasBuggy) await waitForApi(); // restoring the code makes node --watch restart the API: wait for it
    return send(res, 200, { bug: isBuggy() });
  }
  return send(res, 404, { message: 'not found' });
}

const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/engine.js': 'engine.js', '/style.css': 'style.css' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await proxy(req, res, url);
    if (url.pathname.startsWith('/demo/')) return await demo(req, res, url);
    const f = STATIC[url.pathname];
    if (!f) return send(res, 404, 'not found', 'text/plain');
    return send(res, 200, fs.readFileSync(path.join(here, f)), TYPES[path.extname(f)]);
  } catch (e) { return send(res, 500, { message: e.message }); }
});
server.listen(UI_PORT, '127.0.0.1', () => {
  console.log(`Demo UI  → http://127.0.0.1:${UI_PORT}   (API ${API_URL}, db ${DB})`);
  console.log('Needs the API running with "npm run dev" (node --watch) so the IDOR toggle can reload it.');
});
