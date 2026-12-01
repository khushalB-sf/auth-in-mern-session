import { createEngine, MEANING } from './engine.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = { alice: 'var(--alice)', bob: 'var(--bob)', mallory: 'var(--mallory)' };
const short = (o) => JSON.stringify(o, (k, v) => (typeof v === 'string' && v.length > 48 ? `${v.slice(0, 26)}…` : v), 2);

const logs = [];
let next = 0;        // index of the next step to run
let focus = -1;      // step shown in the talk box / code panel
let busy = false;
const sources = {};  // name -> text

const engine = createEngine({ onLog: (e) => { logs.unshift(e); renderLog(); }, onChange: renderAll });
const { st, steps, results } = engine;

// ── helpers ─────────────────────────────────────────────────────────────────
function decode(token) { try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; } }
function countdown(exp) { const s = exp - Math.floor(Date.now() / 1000); return s <= 0 ? 'expired' : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s left`; }
async function loadSource(name) {
  if (!name) return;
  if (name === 'posts' || !sources[name]) { try { sources[name] = await (await fetch(`/demo/source?name=${name}`)).text(); } catch { sources[name] = '// could not load source'; } }
  renderCode();
}

// ── rendering ───────────────────────────────────────────────────────────────
function renderTop() {
  const up = st.server.api?.up;
  $('#top').innerHTML = `
    <h1>Auth in MERN <small>live demo</small></h1>
    <span class="chip ${up ? 'ok' : 'bad'}"><span class="dot"></span>API ${up ? 'up' : 'not reachable'}</span>
    <span class="chip ${st.bug ? 'bad' : 'ok'}"><span class="dot"></span>${st.bug ? 'IDOR bug is ON: owner check removed' : 'Code: secure'}</span>
    <button class="btn primary" id="next" ${busy || next >= steps.length ? 'disabled' : ''}>${next >= steps.length ? 'Done' : 'Next step ▶'}</button>
    <button class="btn" id="all" ${busy || next >= steps.length ? 'disabled' : ''}>Run all</button>
    <button class="btn" id="reset" ${busy ? 'disabled' : ''}>Reset</button>`;
  $('#next').onclick = () => run(next);
  $('#all').onclick = runAll;
  $('#reset').onclick = reset;
}

function renderSteps() {
  let html = '', lastScene = -1;
  steps.forEach((s, n) => {
    if (s.si !== lastScene) { if (lastScene >= 0) html += '</div>'; html += `<div class="scene"><div class="name">${s.si + 1}. ${esc(s.scene.title)}</div>`; lastScene = s.si; }
    const r = results[s.key]; const status = r?.status || '';
    const ico = { ok: '✓', fail: '✗', skip: '–', running: '…' }[status] || (n === next ? '▶' : '○');
    html += `<button class="step ${status} ${n === next ? 'next' : ''}" data-n="${n}" ${busy ? 'disabled' : ''}><span class="ico">${ico}</span><span>${esc(s.title)}</span></button>`;
  });
  $('#steps').innerHTML = `<h2>Steps</h2>${html}</div><p class="note">Click any step, or use → / Space for the next one.</p>`;
  document.querySelectorAll('.step').forEach((b) => { b.onclick = () => run(Number(b.dataset.n)); });
}

function actorCard(key) {
  const u = st.users[key]; const jar = st.server.jars?.[key]; const ck = jar?.cookie; const claims = u.token && decode(u.token);
  const flag = (on, text) => `<span class="flag ${on ? '' : 'off'}">${on ? '✓' : '✗'} ${text}</span>`;
  const hacked = /hacked/i.test(st.postTitle || '');
  return `<div class="card" style="--c:${COLORS[key]}">
    <div class="who"><div class="avatar">${u.name[0]}</div><div><b>${u.name}</b><span class="mono">${esc(u.email)}</span></div></div>
    <div class="field"><label>Access token · kept in JavaScript memory</label>
      <div class="box ${claims ? '' : 'empty'} mono">${claims ? `sub …${esc(claims.sub.slice(-6))} · role <b>${esc(claims.role)}</b> · ${countdown(claims.exp)}` : 'none yet'}</div>
      <div class="note">${claims ? 'Readable by anyone (it is only base64). Signed, not secret.' : ''}</div></div>
    <div class="field"><label>Refresh token · browser cookie jar</label>
      <div class="box ${ck ? '' : 'empty'} mono">${ck ? `${esc(ck.name)} = ${esc(ck.preview)}` : jar?.hasPrevious ? 'cleared (the old value is remembered for the replay demo)' : 'none yet'}</div>
      ${ck ? `<div class="flags">${flag(ck.httpOnly, 'HttpOnly')}${flag(!!ck.sameSite, `SameSite=${esc(ck.sameSite)}`)}${flag(ck.path === '/api/auth', `Path=${esc(ck.path)}`)}${flag(ck.maxAge > 0, `Max-Age=${Math.round(ck.maxAge / 86400)}d`)}</div>
      <div class="note">document.cookie from JavaScript → <b>nothing</b>. XSS cannot steal it.</div>` : ''}</div>
    ${key === 'alice' ? `<div class="field"><label>Alice's post</label>
      <div class="box post ${hacked ? 'hacked' : ''} ${st.postId ? '' : 'empty'}">${st.postId ? esc(st.postTitle) : 'none yet'}</div></div>` : ''}
  </div>`;
}
function renderActors() { $('#actors').innerHTML = actorCard('alice') + actorCard('bob'); }

function renderTalk() {
  const idx = focus >= 0 ? focus : next; const s = steps[idx]; if (!s) { $('#talk').innerHTML = '<div class="say">That is the whole demo. Questions?</div>'; return; }
  const r = results[s.key];
  $('#talk').innerHTML = `<div class="upnext">${focus >= 0 ? `${s.scene.title} · ${esc(s.title)}` : 'Up next'}</div>
    <div class="say">${esc(s.say)}</div>
    <div class="checks">${(r?.checks || []).map((c) => `<div class="check ${c.ok ? 'ok' : 'bad'}"><span class="m">${c.ok ? '✓' : '✗'}</span><span>${esc(c.label)}${c.meaning ? ` <small>(got ${c.got}: ${esc(c.meaning)})</small>` : c.ok ? '' : ` <small>(got ${esc(JSON.stringify(c.got))})</small>`}</span></div>`).join('')}
    ${r?.skipped ? `<div class="check"><span class="m">–</span><span>Skipped: ${esc(r.skipped)}</span></div>` : ''}</div>`;
}

function renderCode() {
  const idx = focus >= 0 ? focus : next; const s = steps[idx]; if (!s) return;
  const name = s.scene.file; const src = sources[name];
  if (!src) { $('#code').innerHTML = ''; return loadSource(name); }
  const all = src.replace(/\n$/, '').split('\n');
  const cls = all.map((l) => {
    if (name === 'posts' && /_id: req\.params\.id/.test(l) && /req\.body/.test(l)) return /owner: req\.user\.id/.test(l) ? 'good' : 'bad';
    return s.scene.hl.test(l) ? 'hl' : '';
  });
  const marked = cls.flatMap((c, i) => (c ? [i] : []));
  let from = 0, to = all.length; // long file: show a window around the lines that matter
  if (marked.length && all.length > 24) { from = Math.max(0, marked[0] - 6); to = Math.min(all.length, Math.max(marked.at(-1) + 6, from + 22)); }
  const lines = all.slice(from, to).map((l, k) => `<span class="ln ${cls[from + k]}"><i>${from + k + 1}</i>${esc(l)}</span>`).join('');
  const file = { authenticate: 'src/middlewares/authenticate.js', authorize: 'src/middlewares/authorize.js', tokens: 'src/modules/auth/tokens.js', posts: 'src/modules/posts/posts.routes.js', schema: 'src/modules/auth/auth.schema.js', authroutes: 'src/modules/auth/auth.routes.js' }[name];
  $('#code').innerHTML = `<div class="bar"><span class="mono">${file}</span><span>${name === 'posts' && st.bug ? 'owner check REMOVED · ' : ''}lines ${from + 1}–${to} of ${all.length} · live from disk</span></div><pre>${lines}</pre>`;
}

function statusClass(n) { return n >= 500 ? 's5' : `s${n}`; }
function renderLog() {
  if (!logs.length) { $('#log').innerHTML = '<h2>Network</h2><div class="empty-log">Every request the browser makes shows up here.</div>'; return; }
  $('#log').innerHTML = `<h2>Network</h2>${logs.slice(0, 40).map((e, i) => `
    <div class="entry" style="--c:${COLORS[e.actor] || 'var(--line)'}">
      <div class="row"><span class="actor">${esc(e.actor)}</span><span class="req">${e.method} ${esc(e.path)}</span><span class="pill ${statusClass(e.status)}">${e.status}</span></div>
      ${e.label ? `<div class="label">${esc(e.label)}</div>` : ''}
      <div class="meaning">${esc(MEANING[e.status] || '')}</div>
      <details ${i === 0 ? 'open' : ''}><summary>request and response</summary>
        ${e.reqAuth ? `<div class="kv"><b>Authorization:</b> ${esc(e.reqAuth)}</div>` : '<div class="kv"><b>Authorization:</b> none</div>'}
        <div class="kv"><b>Cookie sent:</b> ${esc(e.cookieSent || 'none')}</div>
        ${/^rt/.test(e.cookieSent) && !/\/auth\/(refresh|logout)$/.test(e.path) ? '<div class="note">The browser attaches it automatically (the path is inside Path=/api/auth), but this route ignores it. Only /auth/refresh and /auth/logout read the cookie. Here the answer depends on the Authorization header alone.</div>' : ''}
        ${e.reqBody !== undefined ? `<pre>${esc(short(e.reqBody))}</pre>` : ''}
        ${e.setCookie.map((c) => `<div class="kv"><b>Set-Cookie:</b> ${esc(c.name)}=${esc(c.preview)}${c.expired ? '; <u>deleted</u>' : ''}${c.httpOnly ? '; HttpOnly' : ''}${c.sameSite ? `; SameSite=${esc(c.sameSite)}` : ''}; Path=${esc(c.path)}${c.maxAge ? `; Max-Age=${c.maxAge}` : ''}</div>`).join('')}
        ${e.resBody !== null && e.resBody !== '' ? `<pre>${esc(typeof e.resBody === 'string' ? e.resBody : short(e.resBody))}</pre>` : ''}
      </details></div>`).join('')}`;
}

function renderAll() { renderTop(); renderSteps(); renderActors(); renderTalk(); renderCode(); }

// ── actions ─────────────────────────────────────────────────────────────────
async function run(n) {
  if (busy || !steps[n]) return;
  busy = true; focus = n; renderAll(); loadSource(steps[n].scene.file);
  await engine.runStep(n);
  if (n >= next) next = n + 1;
  busy = false; await engine.refreshServer(); renderAll(); loadSource(steps[n].scene.file);
}
async function runAll() { while (next < steps.length) { await run(next); await engine.sleep(engine.pace); } }
async function reset() { busy = true; renderAll(); await engine.reset(); logs.length = 0; next = 0; focus = -1; busy = false; renderAll(); renderLog(); loadSource(steps[0].scene.file); }

document.addEventListener('keydown', (e) => { if ([' ', 'ArrowRight', 'Enter'].includes(e.key) && !e.target.closest?.('button')) { e.preventDefault(); run(next); } });
setInterval(() => { if (!busy) renderActors(); }, 1000);

window.__demo = { engine, run, runAll };
await engine.reset(); // fresh cookie jars + secure code on every page load, so a rehearsal never leaks into the real run
renderAll(); renderLog(); loadSource(steps[0].scene.file);
const ar = new URLSearchParams(location.search).get('autorun'); // headless test hook: ?autorun runs everything, ?autorun=8 stops after 8 steps
if (ar !== null) { engine.pace = 100; const lim = Number(ar) || steps.length; while (next < lim) { await run(next); await engine.sleep(100); } document.body.dataset.done = '1'; }
