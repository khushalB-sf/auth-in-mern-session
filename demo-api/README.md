# Auth demo API (Express 5 + MongoDB)

Register → login → protected routes → refresh (rotation) → logout → roles + ownership.
Companion to the "Authentication & Authorisation in MERN" session. Explanations live in `../SESSION.md`.

## Run it

```bash
docker compose up -d            # MongoDB on :27017 (or use your own Mongo / Atlas URI)
cp .env.example .env            # then paste a secret into JWT_ACCESS_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm install
npm run dev                     # http://localhost:4000  (port busy? change PORT in .env)
npm test                        # 13 tests, uses DB `authdemo_test`, wipes it
```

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
