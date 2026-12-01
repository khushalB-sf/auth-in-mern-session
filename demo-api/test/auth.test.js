// Runs the real app against a real MongoDB (docker compose up -d). No test framework: node:test + fetch.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/authdemo_test';
process.env.CLIENT_URL ??= 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123456';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/user.model.js');

let server, base;
before(async () => {
  mongoose.set('sanitizeFilter', true);
  await mongoose.connect(process.env.MONGO_URI);
  await mongoose.connection.dropDatabase();
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api`;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

// tiny helper: JSON request, optional bearer token / refresh cookie
const call = async (method, path, { body, token, rt } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(rt && { Cookie: `rt=${rt}` }),
    },
    body: body && JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie().find((c) => c.startsWith('rt='));
  return {
    status: res.status,
    json: res.status === 204 ? null : await res.json(),
    cookie: setCookie,
    rt: setCookie?.split(';')[0].slice(3),
  };
};
const signup = (email) => call('POST', '/auth/register', { body: { email, password: 'supersecret1' } });

test('register: returns token, sets HttpOnly refresh cookie, never leaks the password', async () => {
  const r = await signup('a@test.com');
  assert.equal(r.status, 201);
  assert.ok(r.json.accessToken);
  assert.match(r.cookie, /HttpOnly/i);
  assert.match(r.cookie, /Path=\/api\/auth/);
  assert.equal(r.json.user.password, undefined);
});

test('register: duplicate email → 409', async () => {
  assert.equal((await signup('a@test.com')).status, 409);
});

test('register: weak password → 400; password > 72 chars → 400 (bcrypt limit)', async () => {
  assert.equal((await call('POST', '/auth/register', { body: { email: 'w@test.com', password: 'short' } })).status, 400);
  assert.equal((await call('POST', '/auth/register', { body: { email: 'w@test.com', password: 'x'.repeat(73) } })).status, 400);
});

test('mass assignment: role in body is ignored', async () => {
  const r = await call('POST', '/auth/register', { body: { email: 'm@test.com', password: 'supersecret1', role: 'admin' } });
  assert.equal(r.json.user.role, 'user');
});

test('login: same generic error for wrong password and unknown email', async () => {
  const wrongPw = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'nope-nope-1' } });
  const noUser = await call('POST', '/auth/login', { body: { email: 'ghost@test.com', password: 'nope-nope-1' } });
  assert.equal(wrongPw.status, 401);
  assert.equal(noUser.status, 401);
  assert.equal(wrongPw.json.message, noUser.json.message);
});

test('NoSQL injection on login → 400 (never reaches Mongo)', async () => {
  const r = await call('POST', '/auth/login', { body: { email: { $ne: null }, password: { $ne: null } } });
  assert.equal(r.status, 400);
});

test('authenticate: no token / garbage / expired / alg:none → 401; valid → 200', async () => {
  const { json } = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'supersecret1' } });
  assert.equal((await call('GET', '/auth/me')).status, 401);
  assert.equal((await call('GET', '/auth/me', { token: 'garbage' })).status, 401);
  const expired = jwt.sign({ sub: json.user.id, role: 'user' }, process.env.JWT_ACCESS_SECRET, { expiresIn: -10 });
  assert.equal((await call('GET', '/auth/me', { token: expired })).status, 401);
  const none = jwt.sign({ sub: json.user.id, role: 'admin' }, null, { algorithm: 'none' });
  assert.equal((await call('GET', '/auth/me', { token: none })).status, 401);
  const ok = await call('GET', '/auth/me', { token: json.accessToken });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.email, 'a@test.com');
});

test('refresh: rotates — new token works, old token is dead', async () => {
  const login = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'supersecret1' } });
  const first = await call('POST', '/auth/refresh', { rt: login.rt });
  assert.equal(first.status, 200);
  assert.ok(first.json.accessToken);
  assert.notEqual(first.rt, login.rt);
  assert.equal((await call('POST', '/auth/refresh', { rt: login.rt })).status, 401); // reuse → rejected
  assert.equal((await call('POST', '/auth/refresh', { rt: first.rt })).status, 200);
});

test('logout: refresh token stops working', async () => {
  const login = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'supersecret1' } });
  assert.equal((await call('POST', '/auth/logout', { rt: login.rt })).status, 204);
  assert.equal((await call('POST', '/auth/refresh', { rt: login.rt })).status, 401);
});

test('logout-all: kills every session of the user', async () => {
  const s1 = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'supersecret1' } });
  const s2 = await call('POST', '/auth/login', { body: { email: 'a@test.com', password: 'supersecret1' } });
  assert.equal((await call('POST', '/auth/logout-all', { token: s1.json.accessToken })).status, 204);
  assert.equal((await call('POST', '/auth/refresh', { rt: s1.rt })).status, 401);
  assert.equal((await call('POST', '/auth/refresh', { rt: s2.rt })).status, 401);
});

test('posts: ownership (IDOR) → other user gets 404, owner gets 200', async () => {
  const alice = (await signup('alice@test.com')).json.accessToken;
  const bob = (await signup('bob@test.com')).json.accessToken;
  const post = (await call('POST', '/posts', { token: alice, body: { title: 'mine' } })).json;
  assert.equal((await call('PATCH', `/posts/${post._id}`, { token: bob, body: { title: 'hacked' } })).status, 404);
  assert.equal((await call('PATCH', `/posts/${post._id}`, { token: alice, body: { title: 'edited' } })).json.title, 'edited');
  assert.deepEqual((await call('GET', '/posts', { token: bob })).json, []); // lists are scoped too
  assert.equal((await call('GET', '/posts')).status, 401);                  // default deny
});

test('posts: RBAC → user 403, admin 204', async () => {
  const user = (await signup('u@test.com')).json.accessToken;
  const post = (await call('POST', '/posts', { token: user, body: { title: 'x' } })).json;
  assert.equal((await call('DELETE', `/posts/${post._id}`, { token: user })).status, 403);

  await User.updateOne({ email: 'u@test.com' }, { role: 'admin' }); // promote server-side only
  const admin = (await call('POST', '/auth/login', { body: { email: 'u@test.com', password: 'supersecret1' } })).json.accessToken;
  assert.equal((await call('DELETE', `/posts/${post._id}`, { token: admin })).status, 204);
});

test('posts: malformed id → 400, not a 500 crash', async () => {
  const t = (await signup('c@test.com')).json.accessToken;
  assert.equal((await call('PATCH', '/posts/not-an-id', { token: t, body: { title: 'x' } })).status, 400);
});
