# Auth demo API (Express 5 + MongoDB)

Register → login → protected routes → refresh (rotation) → logout → roles + ownership.
Companion to the "Authentication & Authorisation in MERN" session. Explanations live in `../SESSION.md`.

## Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node.js | 20 or newer | `node -v` |
| Docker (runs MongoDB) | any recent | `docker compose version` |
| curl + jq | only for `demo.sh` | `jq --version` |

No Docker? Any MongoDB works (local install or Atlas): set `MONGO_URI` in `.env` and skip the `docker compose` step.

## Quick start

```bash
git clone https://github.com/khushalB-sf/auth-in-mern-session.git
cd auth-in-mern-session/demo-api

docker compose up -d     # MongoDB on :27017
npm install
npm run setup            # creates .env with a random JWT secret (never overwrites an existing .env)
npm run dev              # API on http://localhost:4000
```

## Verify it works

In a second terminal:

```bash
curl http://localhost:4000/health        # → {"ok":true}
npm test                                 # 13 tests, all should pass
```

`npm test` uses its own database (`authdemo_test`) and wipes it, so it never touches your demo data.

## Run the live demo

Pick one. All three need the API running (`npm run dev`).

| Option | Command | What you get |
|---|---|---|
| Browser UI (best for presenting) | `npm run demo:ui` → open http://127.0.0.1:4545 | Step-by-step UI: two users, cookie jars, decoded tokens, network log, code panel. Press → or Space for the next step. |
| Terminal walkthrough | `./live-demo.sh` | Presenter script with talking points. Press Enter between steps. |
| Quick curl run | `./demo.sh` | Short version of the same flow. |

The UI and `live-demo.sh` temporarily switch the IDOR bug on and off by editing one line in `src/modules/posts/posts.routes.js`, and restore it when they exit. Details are in [DEMO.md](DEMO.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `EADDRINUSE` / port already in use | Change `PORT` in `.env` (the demo scripts read it from there). |
| `MongooseServerSelectionError` | MongoDB isn't running: `docker compose up -d`, or fix `MONGO_URI`. |
| App exits with "must be at least 32 chars" | Run `npm run setup`, or put a 32+ character `JWT_ACCESS_SECRET` in `.env`. |
| Register/login returns 429 | Rate limit is 10 per 15 min per IP. Restart the API to reset it. |
| `git status` shows `posts.routes.js` modified | A demo run was killed mid-bug. Run `git checkout src/modules/posts/posts.routes.js`. |

## Try it (curl)

```bash
API=http://localhost:4000/api

# 1. register — response has accessToken; refresh token arrives as HttpOnly cookie (saved to jar.txt)
curl -i -c jar.txt -H 'Content-Type: application/json' \
  -d '{"email":"a@a.com","password":"supersecret1"}' $API/auth/register

AT=<paste accessToken here>

# 2. protected route: without token → 401, with token → 200
curl -i $API/auth/me
curl -i -H "Authorization: Bearer $AT" $API/auth/me

# 3. posts (ownership): create, list
curl -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"title":"hello"}' $API/posts
curl -H "Authorization: Bearer $AT" $API/posts

# 4. roles: normal user DELETE → 403
curl -i -X DELETE -H "Authorization: Bearer $AT" $API/posts/<postId>

# 5. refresh: cookie sent from jar, token ROTATES (run twice with the same OLD jar → second is 401)
cp jar.txt old.txt
curl -i -b jar.txt -c jar.txt -X POST $API/auth/refresh
curl -i -b old.txt -X POST $API/auth/refresh        # 401 → rotation works

# 6. attack: NoSQL injection → 400
curl -i -H 'Content-Type: application/json' -d '{"email":{"$ne":null},"password":{"$ne":null}}' $API/auth/login
```

Make someone an admin (only possible server-side — there is no API for it on purpose):
`docker compose exec mongo mongosh authdemo --eval 'db.users.updateOne({email:"a@a.com"},{$set:{role:"admin"}})'` → log in again to get a token with the new role.

## Map: where is each concept?

| Concept | File |
|---|---|
| Fail-fast config / secrets | `src/config/env.js` |
| Hashing, generic errors, timing-safe login | `src/modules/auth/auth.controller.js` |
| Access JWT + refresh rotation + cookie flags | `src/modules/auth/tokens.js` |
| Input validation (NoSQL injection, mass assignment, bcrypt 72-byte limit) | `src/modules/auth/auth.schema.js`, `src/middlewares/validate.js` |
| AuthN middleware (401) | `src/middlewares/authenticate.js` |
| AuthZ middleware (403) | `src/middlewares/authorize.js` |
| Ownership / IDOR (404) + default deny | `src/modules/posts/posts.routes.js` |
| Helmet, CORS, body limit, error handler | `src/app.js`, `src/middlewares/errorHandler.js` |
| Rate limiting | `src/modules/auth/auth.routes.js` |

## Break it (live-demo exercises) — `npm test` tells you what you broke

1. **IDOR:** in `posts.routes.js` change `{ _id: req.params.id, owner: req.user.id }` → `{ _id: req.params.id }`. Test 11 fails: Bob can edit Alice's post. Restore.
2. **NoSQL injection:** in `auth.routes.js` remove `validate(loginSchema)` from `/login` AND delete the `mongoose.set('sanitizeFilter', true)` line in `server.js` (two layers of defence — both must go). Restart, send the `$ne` curl payload → you are logged in as the first user. (The test suite won't catch this one: it sets `sanitizeFilter` itself. Use curl.) Restore.
3. **Mass assignment:** make `registerSchema` accept `role: z.string()` and spread it into `User.create` → anyone registers as admin. Restore.
4. **Token theft:** log in twice, call `/auth/logout-all`, show both refresh cookies die.

## Stretch goals

- `PATCH /auth/password` (needs current password) → `revokeAll` + fresh tokens.
- Refresh-token reuse detection (token families): replaying a rotated-out token revokes the whole family.
- A `moderator` role. Move rate-limit store to Redis.

## Deliberately NOT included (add when needed)

Email verification, password reset, MFA, account lockout, OAuth/social login, audit log, Redis, Docker image for the API.
