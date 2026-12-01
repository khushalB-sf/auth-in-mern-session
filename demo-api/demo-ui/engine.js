// Demo engine: all the HTTP calls, expectations and talking points. No DOM in here, so it runs in the
// browser (app.js) and in Node (test) against the same proxy.
const PASS = 'supersecret1';
const b64u = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const MEANING = {
  200: 'OK', 201: 'Created', 204: 'No Content',
  400: 'Bad input: validation failed', 401: 'Unauthorized: we do not know who you are',
  403: 'Forbidden: we know who you are, and the answer is no', 404: 'Not found: or simply "not yours"',
  409: 'Conflict', 429: 'Too many requests', 500: 'Server error', 502: 'API not reachable',
};

export function createEngine({ base = '', fetchImpl = globalThis.fetch, onLog = () => {}, onChange = () => {}, pace = 600 } = {}) {
  const ids = () => { const n = Math.floor(10000 + Math.random() * 90000); return { alice: `alice${n}@a.com`, bob: `bob${n}@a.com` }; };
  const st = { users: {}, postId: null, postTitle: null, bug: false, server: { jars: {}, api: {} }, promoted: false };
  const resetUsers = () => {
    const e = ids();
    st.users = { alice: { name: 'Alice', email: e.alice, token: null, id: null, role: null }, bob: { name: 'Bob', email: e.bob, token: null, id: null, role: null } };
    st.postId = null; st.postTitle = null; st.promoted = false;
  };
  resetUsers();

  async function raw(path, opts = {}) { return fetchImpl(base + path, opts); }
  async function refreshServer() {
    try { const s = await (await raw('/demo/state')).json(); st.server = s; st.bug = s.bug; } catch { /* ignore */ }
    onChange(st);
  }

  // one API call, logged like a "network tab" entry
  async function call(actor, method, path, { body, token, cookie, label, quiet } = {}) {
    const headers = { 'X-Actor': actor };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers['X-Demo-Cookie'] = cookie;
    const t0 = performance.now();
    const res = await raw(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = undefined; }
    const entry = {
      t: Date.now(), actor, method, path: `/api${path}`, status: res.status, ms: Math.round(performance.now() - t0), label,
      reqAuth: token ? `Bearer ${token.slice(0, 14)}…` : null, reqBody: body,
      cookieSent: res.headers.get('x-demo-cookie-sent') || '', setCookie: JSON.parse(res.headers.get('x-demo-set-cookie') || '[]'),
      resBody: json ?? (text || null),
    };
    if (!quiet) onLog(entry);
    return { status: res.status, json, entry };
  }
  // retry until the dev server has reloaded with the edited code; log only the final answer
  async function callUntil(ok, ...args) {
    let r;
    for (let i = 0; i < 8; i++) { r = await call(...args.slice(0, 3), { ...args[3], quiet: true }); if (ok(r.status)) break; await sleep(700); }
    onLog(r.entry); return r;
  }
  async function setBug(on) {
    const r = await raw('/demo/bug', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
    const j = await r.json(); await refreshServer(); return { ok: r.ok && j.bug === on, ...j };
  }

  // ── the scenes ────────────────────────────────────────────────────────────
  const U = (a) => st.users[a];
  const ensureBob = async () => {
    if (U('bob').token) return;
    const r = await call('bob', 'POST', '/auth/register', { body: { email: U('bob').email, password: PASS }, label: 'Setup: register Bob (a second, ordinary user)' });
    Object.assign(U('bob'), { token: r.json?.accessToken, id: r.json?.user?.id, role: r.json?.user?.role });
  };
  const editAlicesPost = (retry) => {
    const args = ['bob', 'PATCH', `/posts/${st.postId}`, { token: U('bob').token, body: { title: 'HACKED by Bob' }, label: "Bob edits Alice's post by id" }];
    return retry ? callUntil(retry, ...args) : call(...args.slice(0, 3), args[3]);
  };

  const scenes = [
    { id: 'register', title: 'Register', file: 'tokens', hl: /res\.cookie|signAccess|httpOnly|path:|sameSite|maxAge/, steps: [
      { title: 'Register Alice', say: 'Two tokens come back, in two different places. The ACCESS token is in the body. The REFRESH token is a cookie: HttpOnly, SameSite=Lax, and scoped to /api/auth.',
        run: async (c) => {
          const r = await call('alice', 'POST', '/auth/register', { body: { email: U('alice').email, password: PASS }, label: 'Register Alice' });
          c.status(r, 201, 'token in the body, refresh token in Set-Cookie');
          Object.assign(U('alice'), { token: r.json?.accessToken, id: r.json?.user?.id, role: r.json?.user?.role });
          const sc = r.entry.setCookie[0];
          c.check('Refresh cookie is HttpOnly (JavaScript cannot read it)', !!sc?.httpOnly, true);
          c.check('Cookie is limited to Path=/api/auth', sc?.path, '/api/auth');
        } },
    ] },
    { id: 'authn', title: 'Authentication', file: 'authenticate', hl: /Missing token|jwt\.verify|algorithms|req\.user/, steps: [
      { title: 'GET /auth/me with no token', say: 'Same endpoint, two calls. No token: the server does not know who I am, so 401.',
        run: async (c) => c.status(await call('alice', 'GET', '/auth/me', { label: 'No Authorization header' }), 401, 'authentication failed') },
      { title: 'GET /auth/me with the token', say: 'With the access token the server verifies the signature and sets req.user. 200.',
        run: async (c) => c.status(await call('alice', 'GET', '/auth/me', { token: U('alice').token, label: 'With Authorization: Bearer …' }), 200, 'token verified') },
    ] },
    { id: 'ownership', title: 'Ownership', file: 'posts', hl: /owner: req\.user\.id/, steps: [
      { title: 'Alice creates a post', say: 'The owner comes from her TOKEN, never from the request body. She cannot create a post "as" someone else.',
        run: async (c) => {
          const r = await call('alice', 'POST', '/posts', { token: U('alice').token, body: { title: 'Alice private post' }, label: 'Alice creates a post' });
          c.status(r, 201, 'owner = req.user.id from the token'); st.postId = r.json?._id; st.postTitle = r.json?.title;
        } },
      { title: "Bob edits Alice's post", say: "Bob is a different, perfectly valid, logged-in user. He tries Alice's post id. Ownership is part of the query, so for Bob that post does not exist: 404, not 403.",
        run: async (c) => { await ensureBob(); c.status(await editAlicesPost(), 404, 'not yours: we do not even confirm it exists'); } },
    ] },
    { id: 'rbac', title: 'Authorisation', file: 'authorize', hl: /roles\.includes|403/, steps: [
      { title: 'Alice deletes the post', say: 'A different question: I know who you are, and you are still not allowed. Only admins may delete. That is 403.',
        run: async (c) => c.status(await call('alice', 'DELETE', `/posts/${st.postId}`, { token: U('alice').token, label: 'Normal user tries an admin action' }), 403, 'authenticated, but not authorised') },
    ] },
    { id: 'idor', title: 'Break it: IDOR', file: 'posts', hl: /\{ _id: req\.params\.id[^}]*\}, req\.body/, steps: [
      { title: 'Remove the owner check (edit the code)', say: 'We remove one thing: owner: req.user.id from the query. This is exactly what findByIdAndUpdate(req.params.id) looks like. The server reloads by itself.',
        run: async (c) => { const r = await setBug(true); c.check('posts.routes.js no longer filters by owner', r.bug, true); c.check('API reloaded', !!r.reloaded, true); } },
      { title: "Bob attacks again", say: "Bob is logged in, his token is valid, and he just changed someone else's data. Authenticated is not authorised. That is IDOR, or BOLA in OWASP API terms: the number one API risk.",
        run: async (c) => {
          c.status(await editAlicesPost((s) => s !== 404), 200, "Bob changed Alice's post");
          const l = await call('alice', 'GET', '/posts', { token: U('alice').token, label: "Alice looks at her posts" });
          st.postTitle = l.json?.[0]?.title; c.check(`Alice's post title is now "${st.postTitle}"`, st.postTitle, 'HACKED by Bob');
        } },
      { title: 'Restore the owner check', say: 'The fix is one line: put the owner back into the query. npm test catches this too: test 11 fails when the check is missing.',
        run: async (c) => {
          const r = await setBug(false); c.check('owner check restored', !r.bug, true);
          c.status(await editAlicesPost((s) => s === 404), 404, 'fixed: Bob gets 404 again');
        } },
    ] },
    { id: 'rotation', title: 'Refresh rotation', file: 'tokens', hl: /findAndConsumeRefresh|randomBytes|tokenHash|expiresIn/, steps: [
      { title: 'Refresh with the current cookie', say: 'Access tokens live 15 minutes. When one expires, the browser calls /auth/refresh. The cookie is sent automatically, a new pair is issued, and the old refresh token is deleted.',
        run: async (c) => {
          const r = await call('alice', 'POST', '/auth/refresh', { label: 'Refresh (cookie attached by the browser)' });
          c.status(r, 200, 'new access token, cookie rotated'); if (r.json?.accessToken) U('alice').token = r.json.accessToken;
        } },
      { title: 'Replay the OLD cookie', say: 'A refresh token works exactly once. Someone who copied the old cookie gets nothing.',
        run: async (c) => c.status(await call('alice', 'POST', '/auth/refresh', { cookie: 'previous', label: 'Attacker replays the previous cookie' }), 401, 'already used, it is gone') },
    ] },
    { id: 'attacks', title: 'Attacks', file: 'schema', hl: /z\.string|email|password/, steps: [
      { title: 'NoSQL injection on login', say: 'Send MongoDB operators instead of strings so the query matches the first user. Our zod schema only accepts strings, so it never reaches Mongo. sanitizeFilter is the second layer.',
        run: async (c) => c.status(await call('mallory', 'POST', '/auth/login', { body: { email: { $ne: null }, password: { $ne: null } }, label: 'Attacker: {"$ne": null}' }), 400, 'rejected by validation') },
      { title: 'Forged admin token (alg: none)', say: 'Forge a token that claims role=admin and says "no signature needed". The algorithm is pinned to HS256, so it is rejected.',
        run: async (c) => {
          const forged = `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({ sub: U('alice').id, role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 })}.`;
          c.status(await call('mallory', 'GET', '/auth/me', { token: forged, label: 'Attacker: unsigned token claiming role=admin' }), 401, 'algorithm is pinned, forgery rejected');
        } },
    ] },
    { id: 'logout', title: 'Logout everywhere', file: 'authroutes', hl: /logout/, steps: [
      { title: 'logout-all', say: 'Because refresh tokens live (hashed) in the database, we CAN revoke them. That is the whole point of the two-token design. (The access token already issued stays valid until it expires, at most 15 minutes. That is why it is short-lived.)',
        run: async (c) => {
          const r = await call('alice', 'POST', '/auth/refresh', { label: 'Refresh first, to get a valid access token' });
          if (r.json?.accessToken) U('alice').token = r.json.accessToken;
          c.status(await call('alice', 'POST', '/auth/logout-all', { token: U('alice').token, label: 'Log out of every device' }), 204, 'every session revoked');
        } },
      { title: 'Replay the cookie from before logout', say: 'The cookie we held a moment ago is dead too.',
        run: async (c) => c.status(await call('alice', 'POST', '/auth/refresh', { cookie: 'last', label: 'Replay the pre-logout cookie' }), 401, 'revoked') },
    ] },
    { id: 'roles', title: 'Roles (optional)', file: 'authorize', hl: /roles\.includes|403/, steps: [
      { title: 'Promote Alice to admin in the database', say: 'There is no API to become admin. Roles are set server-side, here directly in Mongo.',
        run: async (c) => {
          const r = await (await raw('/demo/promote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: U('alice').email }) })).json();
          st.promoted = !!r.ok; if (r.ok) c.check('role updated in Mongo', true, true); else c.skip(r.error || 'could not update the role');
        } },
      { title: 'Log in again and delete the post', say: 'The new token carries role=admin. The same DELETE that gave 403 earlier now works: 204.',
        run: async (c) => {
          if (!st.promoted) return c.skip('needs the previous step');
          const l = await call('alice', 'POST', '/auth/login', { body: { email: U('alice').email, password: PASS }, label: 'Log in again (token now has role=admin)' });
          U('alice').token = l.json?.accessToken;
          c.status(await call('alice', 'DELETE', `/posts/${st.postId}`, { token: U('alice').token, label: 'Same DELETE as before' }), 204, 'admin may delete (it was 403)');
        } },
    ] },
  ];

  const flat = scenes.flatMap((s, si) => s.steps.map((step, i) => ({ ...step, scene: s, si, i, key: `${s.id}.${i}` })));
  const results = {}; // key -> { status:'ok'|'fail'|'skip', checks:[...] }

  async function runStep(n) {
    const step = flat[n]; const checks = []; let skipped = null;
    const c = {
      check: (label, got, want) => checks.push({ label, got, want, ok: JSON.stringify(got) === JSON.stringify(want) }),
      status: (r, want, why) => checks.push({ label: `HTTP ${want}: ${why}`, got: r.status, want, ok: r.status === want, meaning: MEANING[r.status] }),
      skip: (why) => { skipped = why; },
    };
    results[step.key] = { status: 'running', checks }; onChange(st);
    try { await step.run(c); } catch (e) { checks.push({ label: 'Unexpected error', got: String(e.message || e), want: 'no error', ok: false }); }
    results[step.key] = { status: skipped ? 'skip' : checks.every((x) => x.ok) ? 'ok' : 'fail', checks, skipped };
    await refreshServer(); return results[step.key];
  }
  async function reset() {
    await raw('/demo/reset', { method: 'POST' }); resetUsers(); for (const k of Object.keys(results)) delete results[k]; await refreshServer();
  }
  return { st, scenes, steps: flat, results, runStep, reset, refreshServer, call, pace, sleep };
}
