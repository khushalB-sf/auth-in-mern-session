#!/usr/bin/env bash
# LIVE DEMO, start to finish (~6-7 min). Talking points are printed as "SAY:" lines.
#
#   Terminal 1:  npm run dev                 (leave running)
#   Terminal 2:  ./live-demo.sh              (press Enter to advance each step)
#
#   BREAK=manual (default)  you edit posts.routes.js live in the editor
#   BREAK=auto              the script makes and reverts the one-line edit for you (safe fallback)
#   AUTO=1                  no Enter prompts (dry run)
#
# Needs: curl, jq. Step 9 (admin) also needs `docker compose up -d`.
# Rate limit: register/login = 10 per 15 min per IP. One run uses 4-5. Restart `npm run dev` to reset.
set -u
cd "$(dirname "$0")"

PORT=$(grep -E "^PORT=" .env | cut -d= -f2)
API=${API:-http://localhost:${PORT:-4000}/api}
BREAK=${BREAK:-manual}; AUTO=${AUTO:-0}
ROUTES=src/modules/posts/posts.routes.js
SAFE='{ _id: req.params.id, owner: req.user.id }'; BUGGY='{ _id: req.params.id }'
PASS='supersecret1'
ALICE="alice$RANDOM@a.com"; BOB="bob$RANDOM@a.com"
AJAR=$(mktemp); BJAR=$(mktemp); OLD=$(mktemp)

B=$'\e[1m'; C=$'\e[36m'; Y=$'\e[33m'; G=$'\e[32m'; RD=$'\e[31m'; D=$'\e[2m'; R=$'\e[0m'
step()  { printf '\n%s━━ %s%s\n' "$B$C" "$1" "$R"; }
say()   { printf '   %s%s%s\n' "$Y" "$1" "$R"; }
show()  { printf '   %s$ %s%s\n' "$D" "$1" "$R"; }
note()  { printf '   %s%s%s\n' "$D" "$1" "$R"; }
pause() { [ "$AUTO" = 1 ] || read -r -p "   ↵ " _; }
code()  { curl -s -o /dev/null -w '%{http_code}' "$@"; }
verdict() { # $1 got, $2 expected, $3 meaning
  if [ "$1" = "$2" ]; then printf '   → %s%s%s  %s\n' "$G" "$1" "$R" "$3"; else printf '   → %s%s (expected %s)%s  %s\n' "$RD" "$1" "$2" "$R" "$3"; fi; }

restore() { sed -i.bak "s|$(printf '%s' "$BUGGY" | sed 's/[][\.*^$/]/\\&/g')|$(printf '%s' "$SAFE" | sed 's/[&|]/\\&/g')|" "$ROUTES" 2>/dev/null; rm -f "$ROUTES.bak"; }
cleanup() { rm -f "$AJAR" "$BJAR" "$OLD"; grep -qF "$BUGGY" "$ROUTES" 2>/dev/null && restore && echo "   (restored $ROUTES)"; }
trap cleanup EXIT

register() { # jar email -> prints access token
  curl -s -c "$1" -H 'Content-Type: application/json' -d "{\"email\":\"$2\",\"password\":\"$PASS\"}" "$API/auth/register" | jq -r .accessToken; }
bob_patch() { curl -s -w '\n%{http_code}' -X PATCH -H "Authorization: Bearer $BT" -H 'Content-Type: application/json' -d '{"title":"HACKED by Bob"}' "$API/posts/$POST_ID"; }
wait_for() { # expected-status, tries: re-run Bob's PATCH until the dev server has reloaded
  local want=$1 tries=${2:-8} out
  for _ in $(seq "$tries"); do out=$(bob_patch); [ "$(echo "$out" | tail -1)" = "$want" ] && break; sleep 1; done; echo "$out"; }

curl -s -o /dev/null "$API/auth/me" || { echo "API not reachable at $API. Is 'npm run dev' running?"; exit 1; }
command -v jq >/dev/null || { echo "jq is required"; exit 1; }

printf '%sLIVE DEMO%s  API=%s  alice=%s  bob=%s\n' "$B" "$R" "$API" "$ALICE" "$BOB"

# ─────────────────────────────────────────────────────────────────────────────
step "1. Register: the two tokens arrive in two different places   [~45s]"
say "Registering. Look at the response: the ACCESS token is in the body, the REFRESH token is a cookie."
say "The cookie is HttpOnly, SameSite=Lax, and only scoped to /api/auth. JavaScript can't read it."
pause
show "curl -i -c jar.txt -d '{\"email\":\"$ALICE\",...}' \$API/auth/register"
RES=$(curl -s -i -c "$AJAR" -H 'Content-Type: application/json' -d "{\"email\":\"$ALICE\",\"password\":\"$PASS\"}" "$API/auth/register")
echo "$RES" | grep -i -E '^HTTP|^set-cookie' | sed 's/^/   /'
AT=$(echo "$RES" | tail -1 | jq -r .accessToken)
echo "   body: $(echo "$RES" | tail -1 | jq -c '{accessToken: (.accessToken[0:24] + "…"), user}')"
note "(open jwt.io if you want to show the payload is readable: sub, role, exp ~15 min. No password in it.)"

# ─────────────────────────────────────────────────────────────────────────────
step "2. Authentication: 401 vs 200   [~30s]"
say "Same endpoint, two calls. No token: the server doesn't know who I am, so 401."
pause
show "curl -i \$API/auth/me"
verdict "$(code "$API/auth/me")" 401 "Unauthorized = unauthenticated"
show "curl -i -H \"Authorization: Bearer \$AT\" \$API/auth/me"
verdict "$(code -H "Authorization: Bearer $AT" "$API/auth/me")" 200 "token verified, req.user is set"

# ─────────────────────────────────────────────────────────────────────────────
step "3. Ownership: Alice has a post, Bob does not   [~45s]"
say "Alice creates a post. The owner comes from her TOKEN, never from the request body."
pause
show "curl -H \"Authorization: Bearer \$AT\" -d '{\"title\":\"Alice private post\"}' \$API/posts"
POST_ID=$(curl -s -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"title":"Alice private post"}' "$API/posts" | jq -r ._id)
echo "   created post $POST_ID"
BT=$(register "$BJAR" "$BOB")
say "Now Bob, a completely different logged-in user, tries to edit Alice's post by its id."
show "curl -X PATCH -H \"Authorization: Bearer \$BOB_TOKEN\" -d '{\"title\":\"HACKED by Bob\"}' \$API/posts/$POST_ID"
OUT=$(bob_patch); verdict "$(echo "$OUT" | tail -1)" 404 "not yours. 404 (not 403) so we don't even confirm the post exists"
say "Why? Look at the query: { _id, owner: req.user.id }. Ownership is part of the query."
note "(editor: show src/modules/posts/posts.routes.js, the PATCH handler)"

# ─────────────────────────────────────────────────────────────────────────────
step "4. Authorisation: a normal user can't delete   [~20s]"
say "Different question: I know who you are (authenticated), and the answer is still no. That's 403."
pause
show "curl -i -X DELETE -H \"Authorization: Bearer \$AT\" \$API/posts/$POST_ID"
verdict "$(code -X DELETE -H "Authorization: Bearer $AT" "$API/posts/$POST_ID")" 403 "Forbidden = authenticated but not allowed"

# ─────────────────────────────────────────────────────────────────────────────
step "5. BREAK IT: the IDOR bug   [~90s]"
say "Let's remove one thing: the owner check. This is exactly what 'findByIdAndUpdate(req.params.id)' looks like."
if [ "$BREAK" = auto ]; then
  note "BREAK=auto: editing $ROUTES for you"
  sed -i.bak "s|$(printf '%s' "$SAFE" | sed 's/[][\.*^$/]/\\&/g')|$(printf '%s' "$BUGGY" | sed 's/[&|]/\\&/g')|" "$ROUTES"; rm -f "$ROUTES.bak"
else
  printf '   %sIN THE EDITOR, %s, PATCH handler:%s\n' "$B" "$ROUTES" "$R"
  printf '     change   %s\n     to       %s\n' "$SAFE" "$BUGGY"
  say "Save the file. node --watch restarts the server by itself."
  pause
fi
show "curl -X PATCH -H \"Authorization: Bearer \$BOB_TOKEN\" -d '{\"title\":\"HACKED by Bob\"}' \$API/posts/$POST_ID"
OUT=$(wait_for 200); verdict "$(echo "$OUT" | tail -1)" 200 "Bob just edited Alice's post"
echo "   $(echo "$OUT" | head -1 | jq -c '{_id, title, owner}')"
say "Bob is logged in, the token is valid, and he changed someone else's data. Authenticated is not authorised."
say "That's IDOR, or BOLA in OWASP API terms: the #1 API risk. The test suite catches it: run 'npm test', test 11 fails."
if [ "${RUN_TESTS:-0}" = 1 ]; then npm test --silent 2>&1 | grep -E '^(not ok|# (pass|fail))' | sed 's/^/   /'; fi
pause
say "Now fix it: put the owner back into the query."
if [ "$BREAK" = auto ]; then restore; note "BREAK=auto: restored"; else
  printf '   %sRESTORE in the editor:%s  %s  →  %s\n' "$B" "$R" "$BUGGY" "$SAFE"; pause; fi
OUT=$(wait_for 404); verdict "$(echo "$OUT" | tail -1)" 404 "fixed: Bob gets 404 again"

# ─────────────────────────────────────────────────────────────────────────────
step "6. Refresh tokens rotate: a replayed cookie is dead   [~45s]"
say "Access tokens live 15 minutes. When it expires the browser calls /auth/refresh with the cookie."
say "Every use ROTATES the token: new one issued, old one deleted. So a stolen old cookie is useless."
pause
cp "$AJAR" "$OLD"
show "curl -b jar.txt -c jar.txt -X POST \$API/auth/refresh      # fresh cookie"
verdict "$(code -b "$AJAR" -c "$AJAR" -X POST "$API/auth/refresh")" 200 "new access token, cookie rotated"
show "curl -b old.txt -X POST \$API/auth/refresh                 # the OLD cookie"
verdict "$(code -b "$OLD" -X POST "$API/auth/refresh")" 401 "already used, it is gone"

# ─────────────────────────────────────────────────────────────────────────────
step "7. Attack: NoSQL injection on login   [~30s]"
say "Classic attack: send MongoDB operators instead of strings, so the query matches the first user."
say "Our zod schema only accepts strings, so it never reaches Mongo. mongoose sanitizeFilter is the second layer."
pause
show "curl -d '{\"email\":{\"\$ne\":null},\"password\":{\"\$ne\":null}}' \$API/auth/login"
verdict "$(code -H 'Content-Type: application/json' -d '{"email":{"$ne":null},"password":{"$ne":null}}' "$API/auth/login")" 400 "rejected at validation"

# ─────────────────────────────────────────────────────────────────────────────
step "8. Logout everywhere: every refresh cookie dies   [~30s]"
say "Because refresh tokens are stored (hashed) in the DB, we CAN revoke them. That's the point of the two-token design."
pause
AT=$(curl -s -b "$AJAR" -c "$AJAR" -X POST "$API/auth/refresh" | jq -r .accessToken); cp "$AJAR" "$OLD"
show "curl -H \"Authorization: Bearer \$AT\" -X POST \$API/auth/logout-all"
verdict "$(code -H "Authorization: Bearer $AT" -X POST "$API/auth/logout-all")" 204 "all sessions revoked"
show "curl -b old.txt -X POST \$API/auth/refresh"
verdict "$(code -b "$OLD" -X POST "$API/auth/refresh")" 401 "the pre-logout cookie no longer works"

# ─────────────────────────────────────────────────────────────────────────────
step "9. (optional) Roles are server-side only: promote in Mongo   [~30s]"
say "There is no API to become admin. I change the role in the database, log in again, and the token now carries role=admin."
pause
if docker compose exec -T mongo mongosh authdemo --quiet --eval "db.users.updateOne({email:'$ALICE'},{\$set:{role:'admin'}})" >/dev/null 2>&1; then
  AT=$(curl -s -H 'Content-Type: application/json' -d "{\"email\":\"$ALICE\",\"password\":\"$PASS\"}" "$API/auth/login" | jq -r .accessToken)
  show "curl -i -X DELETE -H \"Authorization: Bearer \$ADMIN_TOKEN\" \$API/posts/$POST_ID"
  verdict "$(code -X DELETE -H "Authorization: Bearer $AT" "$API/posts/$POST_ID")" 204 "admin may delete (it was 403 in step 4)"
else
  note "skipped (docker compose / mongo container not available)"
fi

printf '\n%sDone.%s  Recap: 401 = who are you? · 403 = not allowed · 404 = not yours · tokens rotate · ownership lives in the query.\n' "$B" "$R"
