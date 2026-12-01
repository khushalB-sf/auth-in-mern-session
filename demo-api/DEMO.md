# Live demo: Authentication & Authorisation (Express 5 + MongoDB)

Everything needed to set up, run and present the demo. Needs Node 20+, Docker, `curl`, `jq`.

---

## 1. One-time setup

```bash
cd "/Users/khushal/Documents/sessions/authentication-&-authorisation/demo-api"

docker compose up -d                 # MongoDB on :27017 (start Docker Desktop first)
npm install
cp .env.example .env                 # skip if .env already exists
```

Put a secret (32+ chars) in `.env`, or the app refuses to boot:

```bash
S=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
sed -i '' "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$S|" .env      # macOS sed
```

**Port:** `.env` has `PORT=4000`. Port 4000 is used by another project on this machine. If 4001 is also taken, change `PORT` in `.env`; `demo.sh` reads it from there.

## 2. Pre-flight (do this before the audience arrives)

```bash
npm test          # 13 tests should pass (uses a separate DB, authdemo_test)
npm run dev       # terminal 1 → "API on http://localhost:4001". Leave it running.
```

Keep these open in the editor so you can jump from each result to the code behind it: `src/modules/auth/tokens.js`, `src/middlewares/authenticate.js`, `src/middlewares/authorize.js`, `src/modules/posts/posts.routes.js`.

---

## 3. Run the demo, Option A: scripted (recommended)

```bash
./demo.sh         # terminal 2 — press Enter to advance each step
```

It runs steps 1–8 below, prints status codes, and uses a fresh random email on every run.
Register/login are rate-limited to 10 per 15 min per IP and one run uses 3, so **restart `npm run dev` after about 3 runs**.

## 3. Run the demo, Option B: manual curl

Run these in the `demo-api` folder, in a second terminal.

```bash
API=http://localhost:4001/api
EMAIL="demo$RANDOM@a.com"
```

**Step 1. Register.** The accessToken comes in the body and the refresh token as an HttpOnly cookie, saved to `jar.txt`.

```bash
curl -i -c jar.txt -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"supersecret1\"}" $API/auth/register | tee resp.txt
AT=$(tail -1 resp.txt | jq -r .accessToken)     # capture the token, no copy and paste
```

Point out the `Set-Cookie: rt=...; HttpOnly; SameSite=Lax; Path=/api/auth` line.
(To set the token by hand, use **quotes and no `<>`**: `AT='eyJhbGciOi...'`)

**Step 2. Authentication: 401 vs 200**

```bash
curl -i $API/auth/me                                   # 401, who are you?
curl -i -H "Authorization: Bearer $AT" $API/auth/me    # 200
```

**Step 3. Ownership: create and list my posts**

```bash
curl -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"title":"hello"}' $API/posts
curl -H "Authorization: Bearer $AT" $API/posts
```

Copy the `_id` into `POST_ID='...'`.

**Step 4. Authorisation: a normal user gets 403 on delete**

```bash
curl -i -X DELETE -H "Authorization: Bearer $AT" $API/posts/$POST_ID     # 403, I know who you are, and no
```

**Step 5. Refresh-token rotation: the old cookie dies**

```bash
cp jar.txt old.txt
curl -i -b jar.txt -c jar.txt -X POST $API/auth/refresh     # 200, new access token, cookie rotated
curl -i -b old.txt -X POST $API/auth/refresh                # 401, old token is one-time use
```

**Step 6. Attack: NoSQL injection is blocked**

```bash
curl -i -H 'Content-Type: application/json' \
  -d '{"email":{"$ne":null},"password":{"$ne":null}}' $API/auth/login      # 400
```

**Step 7. Logout everywhere: all refresh cookies die**

```bash
AT=$(curl -s -b jar.txt -c jar.txt -X POST $API/auth/refresh | jq -r .accessToken)
cp jar.txt old.txt
curl -i -H "Authorization: Bearer $AT" -X POST $API/auth/logout-all   # 204
curl -i -b old.txt -X POST $API/auth/refresh                          # 401
```

**Step 8. (Optional) Admin: roles are set server-side only, there is no API for it**

```bash
docker compose exec mongo mongosh authdemo --eval "db.users.updateOne({email:'$EMAIL'},{\$set:{role:'admin'}})"
AT=$(curl -s -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"supersecret1\"}" $API/auth/login | jq -r .accessToken)
curl -i -X DELETE -H "Authorization: Bearer $AT" $API/posts/$POST_ID  # 204, the token now carries role=admin
```

(In Option B, step 7 logs the user out everywhere, so step 8 logs in fresh, which is what you want.)

---

## 3. Run the demo, Option C: browser UI (best for a projector)

```bash
npm run dev          # terminal 1 (must be `dev`, so the code toggle can reload the API)
npm run demo:ui      # terminal 2 → open http://127.0.0.1:4545
```

Two users (Alice, Bob) side by side with their tokens and cookie jars, a live network log, the real source on screen, and a
**Next step ▶** button (or → / Space). The "Break it: IDOR" steps edit `posts.routes.js` for you and restore it afterwards (also on Ctrl+C).
Reloading the page resets everything. Step 9 (admin) needs `docker compose up -d`; without it those two steps show as skipped.

---

## 4. "Break it" segment (live code changes)

For each one: edit, show the failure, then **restore the change**.

| # | Exercise | Change | What you show |
|---|---|---|---|
| 1 | IDOR | In `src/modules/posts/posts.routes.js`, change `{ _id: req.params.id, owner: req.user.id }` → `{ _id: req.params.id }` | `npm test`: test 11 fails, Bob can edit Alice's post |
| 2 | NoSQL injection | In `auth.routes.js` remove `validate(loginSchema)` from `/login` **and** delete `mongoose.set('sanitizeFilter', true)` in `server.js` (two layers; both must go). Restart. | Run the step 6 curl: you're logged in as the first user. `npm test` won't catch this one, so use curl. |
| 3 | Mass assignment | Let `registerSchema` accept `role: z.string()` and spread it into `User.create` | Register with `"role":"admin"`: anyone becomes admin |
| 4 | Token theft | None | Log in twice, call `/auth/logout-all`, and both refresh cookies die |

## 5. Where each concept lives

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

## 6. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `ZodError … JWT_ACCESS_SECRET must be at least 32 chars` | Secret is empty in `.env`. Generate one (see setup), then **restart** `npm run dev` (`--watch` doesn't reload `.env`). |
| Everything returns 404 with an `X-Request-Id` header | You're hitting a different app on the port. Check `lsof -nP -iTCP:4001 -sTCP:LISTEN` and make sure `API` matches `PORT` in `.env`. |
| `EADDRINUSE` | Port busy. Change `PORT` in `.env`. |
| Mongo connection error | `docker compose up -d`, and make sure Docker Desktop is running. |
| `zsh: parse error near '\n'` | A placeholder like `AT=<paste token>` was typed literally. Use quotes and no `<>`, or the `jq` capture. |
| `429 Too Many Requests` | Auth rate limit (10 per 15 min). Restart `npm run dev`. |
| `409 Email already registered` | Use a new email (`$RANDOM`), or log in instead. |

## 7. Cleanup

```bash
rm -f jar.txt old.txt resp.txt              # if you used Option B
docker compose down                         # stop Mongo (add -v to wipe data)
```
