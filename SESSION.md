# Authentication & Authorisation in MERN (Backend-first)

**Audience:** interns / junior developers · **Duration:** ~90 min (60 talk + demo, 30 hands-on) · **Stack:** Node 20+, Express 5, MongoDB/Mongoose, JWT, bcrypt, zod

> Goal: everyone leaves able to build **register → login → protected route → refresh → logout → role/ownership checks** in their next project, and knows the 10 mistakes that cause real breaches.

---

## 0. Agenda (use as slide order)

| Min | Topic |
|---|---|
| 0–5 | Hook: "How does the server know it's *you*?" (HTTP is stateless) |
| 5–15 | AuthN vs AuthZ, 401 vs 403, the full flow on one diagram |
| 15–25 | Passwords: hashing, salting, bcrypt/argon2, gotchas |
| 25–35 | Session vs JWT, access + refresh tokens, where to store what |
| 35–65 | **Live code** (sections 4–7) |
| 65–75 | Attacks & the security checklist |
| 75–90 | Hands-on exercises + Q&A |

---

## 1. The mental model

**Analogy — office building.**
- **Authentication (AuthN)** = security desk checks your ID → *"Who are you?"* → gives you a badge.
- **Authorisation (AuthZ)** = the badge opens only some doors → *"What are you allowed to do?"*

| | Authentication | Authorisation |
|---|---|---|
| Question | Who are you? | What can you do? |
| Happens | First (login / token check) | After AuthN, on **every** protected action |
| Failure code | **401 Unauthorized** (really "unauthenticated") | **403 Forbidden** |
| Our code | `authenticate` middleware | `authorize(...roles)` + ownership checks |
| Fails when | Bad/expired/missing credentials | Valid user, wrong permission |

**Why this is a problem at all:** HTTP is stateless. Request #2 has no memory of request #1. So after login the server must hand the client *something* (session id or token) that the client sends back every time as proof.

```
Client                                   Server                    DB
  | POST /auth/register {email,pw} ------->| hash(pw) ---------------> save user
  | POST /auth/login    {email,pw} ------->| find user, bcrypt.compare
  |<-- accessToken (JSON, 15m)             | create refresh token ---> save HASH of it
  |<-- Set-Cookie: rt=...; HttpOnly (7d)   |
  | GET /posts  Authorization: Bearer AT ->| verify JWT → req.user → authorize → handler
  | ... AT expires → 401                   |
  | POST /auth/refresh (cookie auto-sent)->| rotate: delete old RT, issue new AT + RT
  | POST /auth/logout ---------------------| delete RT, clear cookie
```

**Rule to repeat 3 times:** *Never trust the client.* The frontend hiding a button is UX, **not** security. Every check that matters lives in the backend.

---

## 2. Passwords (the part everyone gets wrong)

- **Never** store plain text. **Never** use MD5/SHA-1/SHA-256 alone (too fast → brute-forced in seconds).
- Use a **slow, salted, adaptive hash**: **bcrypt** (cost 12) or **argon2id** (modern best).
- **Salt** = random value per password, built into bcrypt's output → same password ≠ same hash, rainbow tables useless.
- Hashing is **one-way**; you *compare*, never "decrypt".
- **Gotcha:** bcrypt silently truncates at **72 bytes** → validate `max(72)`.
- **Policy (NIST-style):** min 8 (better 12), allow long passphrases, *don't* force "1 uppercase + 1 symbol" rules; block common passwords if you can.
- **Never** log passwords, never return them (`select: false` on the schema).
- Login error must be **generic**: "Invalid email or password" (don't reveal which one was wrong).

```js
const hash = await bcrypt.hash(password, 12);        // store this
const ok   = await bcrypt.compare(password, hash);   // true/false
```

---

## 3. Session vs JWT — and what we'll build

| | Server session (cookie + session store) | JWT (stateless token) |
|---|---|---|
| State | On server (Mongo/Redis) | In the token (signed) |
| Revoke / force logout | Easy (delete session) | Hard (valid until it expires) |
| Scale across servers | Needs shared store | Works naturally |
| Mobile / 3rd-party API clients | Awkward | Natural (`Authorization` header) |
| Size | Tiny cookie | Bigger |

**Honest senior advice:** for a single web app with one backend, plain **sessions** (`express-session` + `connect-mongo`) are simpler and safer. JWT earns its keep for **mobile clients, multiple services, public APIs**. Most MERN projects/clients still ask for JWT, so we build the pattern that fixes JWT's weaknesses:

> **Short-lived access token (JWT, 15 min)** + **long-lived opaque refresh token (7 days, stored hashed in DB, rotated on use)**

**JWT facts to teach:**
- 3 parts: `header.payload.signature`. Payload is **base64, NOT encrypted** → anyone can read it (try jwt.io). Never put passwords/PII in it.
- Signature = tamper proof, not secret.
- Always: strong secret (≥32 random bytes), **short expiry**, pin the algorithm on verify (`algorithms: ['HS256']`).

**Where does the frontend keep tokens?**

| Token | Storage | Why |
|---|---|---|
| Access token | **JS memory** (variable/state) | Gone on refresh page → recovered via refresh cookie. XSS can't read it from storage. |
| Refresh token | **`HttpOnly; Secure; SameSite` cookie** | JS can't read it → XSS can't steal it. |
| ❌ `localStorage` for tokens | Any XSS = account takeover. Avoid. |

---

## 4. Project setup

```bash
npm i express@5 mongoose jsonwebtoken bcrypt zod cookie-parser cors helmet express-rate-limit dotenv
npm i -D nodemon
```
`package.json` → `"type": "module"`, `"scripts": { "dev": "nodemon src/server.js" }`

```
src/
  config/env.js
  models/{user,refreshToken,post}.model.js
  middlewares/{authenticate,authorize,validate,errorHandler}.js
  modules/auth/{auth.routes,auth.controller,auth.schema,tokens}.js
  modules/posts/posts.routes.js
  utils/AppError.js
  app.js
  server.js
```

**`.env`** (never commit; commit `.env.example` instead)
```
NODE_ENV=development
PORT=4000
MONGO_URI=mongodb://127.0.0.1:27017/authdemo
CLIENT_URL=http://localhost:5173
JWT_ACCESS_SECRET=<generate below>
```
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### `config/env.js` — fail fast if config is wrong
```js
import 'dotenv/config';
import { z } from 'zod';

export const env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGO_URI: z.string().min(1),
  CLIENT_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
}).parse(process.env); // app refuses to boot with a missing/weak secret
```

### `utils/AppError.js`
```js
export class AppError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
```

---

## 5. Authentication — live code

### Models
```js
// models/user.model.js
import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  email:    { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false }, // never returned by default
  role:     { type: String, enum: ['user', 'admin'], default: 'user' },
}, { timestamps: true });

export const User = mongoose.model('User', userSchema);
```
```js
// models/refreshToken.model.js
import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }, // Mongo auto-deletes expired docs (TTL)
});

export const RefreshToken = mongoose.model('RefreshToken', schema);
```

### Validation (blocks bad input AND NoSQL injection)
```js
// modules/auth/auth.schema.js
import { z } from 'zod';

const email = z.string().trim().toLowerCase().email().max(254);

export const registerSchema = z.object({
  email,
  password: z.string().min(8).max(72), // 72 = bcrypt limit
});
export const loginSchema = z.object({ email, password: z.string().min(1).max(72) });
// zod drops unknown keys → a client sending {"role":"admin"} is ignored (mass-assignment protection)
```
```js
// middlewares/validate.js
import { AppError } from '../utils/AppError.js';

export const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success)
    return next(new AppError(400, 'Validation failed',
      r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
  req.body = r.data; // use the cleaned data from here on
  next();
};
```
> 🗣 **Demo the attack:** without validation, `POST /login {"email":{"$ne":null},"password":{"$ne":null}}` logs you in as the first user. `z.string()` rejects objects → attack dead. (Also: `mongoose.set('sanitizeFilter', true)` as a second layer.)

### Token helpers
```js
// modules/auth/tokens.js
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { RefreshToken } from '../../models/refreshToken.model.js';

const REFRESH_DAYS = 7;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const cookieOpts = {
  httpOnly: true,                              // JS can't read it (XSS)
  secure: env.NODE_ENV === 'production',       // HTTPS only in prod
  sameSite: 'lax',                             // CSRF mitigation. FE & BE on different sites? → 'none' + secure
  path: '/api/auth',                           // browser sends it ONLY to auth routes
  maxAge: REFRESH_DAYS * 24 * 60 * 60 * 1000,
};

export const signAccess = (user) =>
  jwt.sign({ sub: user.id, role: user.role }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' });

export async function issueTokens(res, user) {
  const refresh = crypto.randomBytes(48).toString('base64url'); // opaque random string, not a JWT
  await RefreshToken.create({
    user: user.id,
    tokenHash: sha256(refresh),                 // DB leak ≠ usable tokens (same idea as password hashing)
    expiresAt: new Date(Date.now() + cookieOpts.maxAge),
  });
  res.cookie('rt', refresh, cookieOpts);
  return signAccess(user);
}

export const findAndConsumeRefresh = (raw) => RefreshToken.findOneAndDelete({ tokenHash: sha256(raw) }); // atomic → one-time use
export const revokeRefresh = (raw) => RefreshToken.deleteOne({ tokenHash: sha256(raw) });
export const revokeAll = (userId) => RefreshToken.deleteMany({ user: userId });
```

### Controller
```js
// modules/auth/auth.controller.js
import bcrypt from 'bcrypt';
import { User } from '../../models/user.model.js';
import { AppError } from '../../utils/AppError.js';
import { cookieOpts, issueTokens, findAndConsumeRefresh, revokeRefresh, revokeAll } from './tokens.js';

const COST = 12;
const DUMMY_HASH = await bcrypt.hash('dummy-password', COST); // equalises timing when email doesn't exist
const publicUser = (u) => ({ id: u.id, email: u.email, role: u.role });

export const register = async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.create({ email, password: await bcrypt.hash(password, COST) }); // role = default 'user'
    res.status(201).json({ accessToken: await issueTokens(res, user), user: publicUser(user) });
  } catch (e) {
    if (e.code === 11000) throw new AppError(409, 'Email already registered'); // unique index = source of truth, avoids race
    throw e;
  }
};

export const login = async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+password');
  const ok = await bcrypt.compare(password, user?.password ?? DUMMY_HASH); // always do the work
  if (!user || !ok) throw new AppError(401, 'Invalid email or password');   // generic message
  res.json({ accessToken: await issueTokens(res, user), user: publicUser(user) });
};

export const refresh = async (req, res) => {
  const raw = req.cookies.rt;
  if (!raw) throw new AppError(401, 'No refresh token');
  const doc = await findAndConsumeRefresh(raw);                 // rotation: old one is now dead
  if (!doc || doc.expiresAt < new Date()) throw new AppError(401, 'Session expired, please log in');
  const user = await User.findById(doc.user);
  if (!user) throw new AppError(401, 'User no longer exists');
  res.json({ accessToken: await issueTokens(res, user) });
};

export const logout = async (req, res) => {
  if (req.cookies.rt) await revokeRefresh(req.cookies.rt);
  res.clearCookie('rt', cookieOpts); // path must match or the browser won't delete it
  res.status(204).end();
};

export const logoutAll = async (req, res) => {   // "log me out everywhere" / after password change
  await revokeAll(req.user.id);
  res.clearCookie('rt', cookieOpts);
  res.status(204).end();
};

export const me = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw new AppError(401, 'User no longer exists');
  res.json({ user: publicUser(user) });
};
```

### The `authenticate` middleware (the heart of AuthN)
```js
// middlewares/authenticate.js
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

export const authenticate = (req, res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(new AppError(401, 'Missing token'));
  try {
    const p = jwt.verify(h.slice(7), env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }); // pin alg → blocks "alg: none" trick
    req.user = { id: p.sub, role: p.role };
    next();
  } catch {
    next(new AppError(401, 'Invalid or expired token')); // FE reacts to 401 by calling /refresh
  }
};
```

### Routes + app
```js
// modules/auth/auth.routes.js
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validate } from '../../middlewares/validate.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { registerSchema, loginSchema } from './auth.schema.js';
import * as c from './auth.controller.js';

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }); // 10 tries / 15 min / IP → brute-force brake
const r = Router();

r.post('/register', authLimiter, validate(registerSchema), c.register);
r.post('/login',    authLimiter, validate(loginSchema),    c.login);
r.post('/refresh',  c.refresh);
r.post('/logout',   c.logout);
r.post('/logout-all', authenticate, c.logoutAll);
r.get('/me',        authenticate, c.me);
export default r;
```
```js
// middlewares/errorHandler.js
import { AppError } from '../utils/AppError.js';

export const errorHandler = (err, req, res, next) => {
  if (err.name === 'CastError') err = new AppError(400, 'Invalid id');   // bad ObjectId
  if (!err.status) console.error(err);                                    // log unexpected errors server-side only
  res.status(err.status ?? 500).json({
    message: err.status ? err.message : 'Internal server error',          // never leak stack traces / DB errors
    details: err.details,
  });
};
```
```js
// app.js
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import authRoutes from './modules/auth/auth.routes.js';
import postRoutes from './modules/posts/posts.routes.js';
import { errorHandler } from './middlewares/errorHandler.js';

const app = express();
app.use(helmet());                                                     // secure headers
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));          // NEVER origin:'*' with credentials
app.use(express.json({ limit: '10kb' }));                              // small body limit
app.use(cookieParser());
app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use(errorHandler);                                                 // always last
export default app;
```
```js
// server.js
import mongoose from 'mongoose';
import { env } from './config/env.js';
import app from './app.js';

mongoose.set('sanitizeFilter', true);
await mongoose.connect(env.MONGO_URI);
app.listen(env.PORT, () => console.log(`API on :${env.PORT}`));
```
> Express 5 forwards errors from `async` handlers automatically — no `try/catch` or `asyncHandler` wrapper needed. (On Express 4 you need `express-async-errors` or a wrapper.)

---

## 6. Authorisation — live code

Three levels, simplest first:

### Level 1 — Role-based (RBAC): "what type of user are you?"
```js
// middlewares/authorize.js
import { AppError } from '../utils/AppError.js';

export const authorize = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : next(new AppError(403, 'Forbidden'));
```
Order matters: `authenticate` **before** `authorize`.

### Level 2 — Ownership: "is this *your* data?" (most real bugs live here)
```js
// models/post.model.js
import mongoose from 'mongoose';
export const Post = mongoose.model('Post', new mongoose.Schema({
  title: { type: String, required: true, maxlength: 200 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
}, { timestamps: true }));
```
```js
// modules/posts/posts.routes.js
import { Router } from 'express';
import { z } from 'zod';
import { Post } from '../../models/post.model.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { AppError } from '../../utils/AppError.js';

const postSchema = z.object({ title: z.string().trim().min(1).max(200) });
const r = Router();
r.use(authenticate);                                  // everything below needs a logged-in user

r.get('/', async (req, res) => res.json(await Post.find({ owner: req.user.id })));  // scope list to the user

r.post('/', validate(postSchema), async (req, res) =>
  res.status(201).json(await Post.create({ ...req.body, owner: req.user.id })));    // owner from TOKEN, never from body

r.patch('/:id', validate(postSchema), async (req, res) => {
  // ownership is part of the QUERY → someone else's post simply "doesn't exist" for you
  const post = await Post.findOneAndUpdate({ _id: req.params.id, owner: req.user.id }, req.body, { new: true });
  if (!post) throw new AppError(404, 'Post not found');
  res.json(post);
});

// Level 1 in action: only admins can delete anything
r.delete('/:id', authorize('admin'), async (req, res) => {
  const post = await Post.findByIdAndDelete(req.params.id);
  if (!post) throw new AppError(404, 'Post not found');
  res.status(204).end();
});
export default r;
```
> 🗣 **IDOR / BOLA** (Broken Object Level Authorization — #1 in OWASP API Top 10): if `PATCH /posts/:id` only checked "logged in", user A edits user B's post by changing the id in the URL. Fix = put `owner: req.user.id` in the query. Return **404** (not 403) so you don't confirm the resource exists.

### Level 3 — Permissions / policies (mention only; build when needed)
When roles explode (`editor`, `moderator`, `billing-admin`…), switch to permission strings (`post:delete`, `user:invite`) mapped from roles, or a lib like CASL. Don't start here.

### Stale-role trade-off (good discussion point)
Role lives inside the JWT → if you demote a user, the old token still says `admin` for ≤15 min. That's *why* access tokens are short. For very sensitive actions, re-read the user from DB inside the handler.

---

## 7. Frontend contract (so BE and FE agree)

```js
// api.js — axios instance
import axios from 'axios';
export const api = axios.create({ baseURL: 'http://localhost:4000/api', withCredentials: true }); // sends the cookie

let accessToken = null;                           // in memory only
export const setToken = (t) => { accessToken = t; };

api.interceptors.request.use((cfg) => {
  if (accessToken) cfg.headers.Authorization = `Bearer ${accessToken}`;
  return cfg;
});

let refreshing = null;                            // single-flight: 5 parallel 401s → ONE refresh call
api.interceptors.response.use(null, async (err) => {
  const { config, response } = err;
  if (response?.status !== 401 || config._retry || config.url.includes('/auth/')) throw err;
  config._retry = true;
  refreshing ??= api.post('/auth/refresh').finally(() => (refreshing = null));
  const { data } = await refreshing;
  setToken(data.accessToken);
  return api(config);
});
```
- On app load call `/auth/refresh` once → if OK you're logged in (this is how "stay logged in after F5" works with memory-only tokens).
- Route guards in React Router are **UX only**; the API is the real gate.

---

## 8. Test it (curl, 2 minutes)

```bash
# register (stores cookie in jar.txt)
curl -i -c jar.txt -H 'Content-Type: application/json' \
  -d '{"email":"a@a.com","password":"supersecret1"}' localhost:4000/api/auth/register

# use access token
curl -H "Authorization: Bearer $AT" localhost:4000/api/auth/me

# refresh (cookie sent from jar, token rotates)
curl -i -b jar.txt -c jar.txt -X POST localhost:4000/api/auth/refresh

# reuse the OLD cookie → 401 (rotation works)
# NoSQL injection attempt → 400
curl -H 'Content-Type: application/json' -d '{"email":{"$ne":null},"password":{"$ne":null}}' localhost:4000/api/auth/login
# someone else's post id → 404
# user role on DELETE → 403 ; no token → 401
```

---

## 9. Attacks & defences (one slide each, 30 sec)

| Attack | What happens | Defence (in our code) |
|---|---|---|
| Brute force / credential stuffing | Bots try passwords | `express-rate-limit`, bcrypt cost, (add lockout/MFA later) |
| NoSQL injection | `{ "$ne": null }` bypasses login | zod `z.string()`, `sanitizeFilter` |
| XSS | Injected JS steals tokens | HttpOnly refresh cookie, access token in memory, `helmet`, escape output on FE |
| CSRF | Other site makes browser send your cookie | `SameSite`, cookie `path` limited to `/api/auth`, state-changing calls need `Authorization` header (not auto-sent) |
| Token theft / replay | Stolen refresh token | Hashed in DB, rotation (one-time use), short access life, logout-all |
| JWT `alg: none` / weak secret | Forged tokens | Pin `algorithms`, 32+ byte secret from env |
| IDOR / BOLA | Change `:id` to read others' data | Ownership in query, 404 |
| Mass assignment | Client sends `role: "admin"` | zod strips unknown fields; role only set server-side |
| User enumeration | "Email not found" vs "wrong password" | Generic login error + dummy hash for equal timing |
| Data leak via errors/logs | Stack traces, passwords in logs | Central error handler, `select:false`, never log req.body of auth routes |
| MITM | Sniffed traffic | HTTPS everywhere, `secure` cookie, HSTS (helmet) |

---

## 10. Pre-merge checklist (paste in your PR template)

- [ ] Passwords hashed with bcrypt(≥12)/argon2; `password` has `select: false`
- [ ] All inputs validated (zod/joi) incl. params & query, unknown keys stripped
- [ ] Secrets only in env; app fails to boot if missing; `.env` in `.gitignore`
- [ ] Access token ≤15 min; algorithm pinned; no sensitive data in payload
- [ ] Refresh token: HttpOnly + Secure + SameSite, hashed in DB, rotated, revocable
- [ ] Every non-public route has `authenticate`; default is **deny** (put `router.use(authenticate)` first, open routes are the exception)
- [ ] Every resource route checks **ownership or role**, not just "logged in"
- [ ] Rate limit on login/register/forgot-password
- [ ] CORS: explicit origin + `credentials: true`, never `*`
- [ ] `helmet`, body size limit, HTTPS in prod
- [ ] Generic auth errors; no stack traces to client; no tokens/passwords in logs
- [ ] 401 vs 403 vs 404 used correctly
- [ ] `npm audit` clean-ish; dependencies pinned

---

## 11. Beyond the basics (name-drop, don't teach)

- **Password reset:** random token → email link → store **hash** with 15-min expiry, single use → on success `revokeAll(userId)`. Same response whether email exists or not.
- **Email verification**, **MFA/TOTP**, **account lockout**, **audit log** of logins.
- **OAuth 2.0 / OIDC ("Login with Google")**: Passport.js, Auth.js, or a provider.
- **Don't roll your own in a serious product?** Managed (Auth0, Clerk, Cognito, Firebase Auth) or self-hosted (Keycloak) buy you MFA, social login, breach monitoring. Rolling your own is great for *learning* and for simple apps; know the cost.
- **Refresh-token reuse detection** (token families): if a rotated-out token is replayed, revoke all that user's sessions. Add when threat model needs it.
- **Asymmetric JWT (RS256/ES256)** when other services must verify tokens without holding the signing secret.

---

## 12. Hands-on (15–20 min)

1. **Easy:** Add `GET /api/auth/me` protected route and call it with/without a token → observe 401.
2. **Medium:** Add `PATCH /api/auth/password` (needs current password) → on success call `revokeAll`, issue fresh tokens.
3. **Medium:** Add a `moderator` role that can delete posts but not users. Write the `authorize('admin','moderator')` route.
4. **Break it:** Remove `owner: req.user.id` from the PATCH query. With two users, prove the IDOR. Fix it.
5. **Break it:** Remove zod from login, send the `$ne` payload, watch it succeed. Restore.
6. **Stretch:** Implement refresh-token reuse detection.

## 13. Quick quiz (ask live)

1. 401 or 403: valid token, but a normal user hits an admin route? → **403**
2. Why not store the JWT in `localStorage`? → **XSS can read it**
3. Why hash the refresh token in the DB? → **DB leak shouldn't give usable sessions**
4. Is JWT payload encrypted? → **No, just signed**
5. Why return 404 instead of 403 on someone else's post? → **Don't leak existence**
6. Why the same error for wrong email / wrong password? → **Prevent user enumeration**
7. Hiding the Admin button in React — secure? → **No, UX only; BE enforces**
8. How do you "log out" a JWT? → **You can't kill an access token; revoke the refresh token and keep access life short**
9. Why `bcrypt` instead of SHA-256? → **Intentionally slow + salted**
10. Why `max(72)` on password? → **bcrypt truncates at 72 bytes**

## 14. Common interview questions this session covers

Session vs JWT · access vs refresh token · where to store tokens · what is CSRF/XSS and how cookies help · RBAC vs ownership · 401 vs 403 · how to revoke JWT · hashing vs encryption vs encoding · salt · what is IDOR · how to secure an Express app (helmet, cors, rate-limit, validation).

## 15. One-slide cheat sheet

```
AuthN  = who are you      → login → bcrypt.compare → issue tokens → authenticate middleware (401)
AuthZ  = what can you do  → authorize(role) + ownership in query (403 / 404)
Access token  : JWT, 15 min, memory, Authorization header
Refresh token : random opaque, 7 d, HttpOnly cookie, hashed in DB, rotated
Always: validate input · hash passwords · env secrets · rate limit · generic errors · HTTPS · default deny
Never : trust the client · log secrets · localStorage tokens · CORS * with credentials · role from req.body
```

## 16. Presenter tips

- Live-code sections 5 & 6 in this order: register → login → `authenticate` → protected route → break IDOR → fix. Seeing the bug first makes the fix stick.
- Keep jwt.io open to show the payload is readable.
- Keep Postman/curl ready; show the cookie with `HttpOnly` in browser DevTools → Application → Cookies, and show `document.cookie` can't see it.
- Share the finished repo + the checklist (section 10) after the session.
