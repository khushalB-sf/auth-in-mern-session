#!/usr/bin/env bash
# Live demo walkthrough. Start the API first (npm run dev), then: ./demo.sh
# Press Enter between steps. Needs curl + jq. Step 8 also needs `docker compose up -d`.
# Rate limit: register/login are capped at 10 per 15 min per IP, a run uses 3. Restart the API to reset.
set -u
cd "$(dirname "$0")"

PORT=$(grep -E "^PORT=" .env | cut -d= -f2); API=${API:-http://localhost:${PORT:-4000}/api}
EMAIL="demo$RANDOM@a.com"   # fresh user each run → re-runnable
PASS='supersecret1'
JAR=$(mktemp); OLD=$(mktemp)
trap 'rm -f "$JAR" "$OLD"' EXIT

B=$'\e[1m'; C=$'\e[36m'; R=$'\e[0m'
step() { printf '\n%s━━ %s%s\n' "$B$C" "$1" "$R"; read -r -p "   ↵ to run " _; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

curl -s -o /dev/null "$API/auth/me" || { echo "API not reachable at $API — is 'npm run dev' running?"; exit 1; }

step "1. Register ($EMAIL) — accessToken in body, refresh token in HttpOnly cookie"
RES=$(curl -s -i -c "$JAR" -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" "$API/auth/register")
echo "$RES" | grep -i -E '^HTTP|^set-cookie' | sed 's/^/   /'
AT=$(echo "$RES" | tail -1 | jq -r .accessToken)
echo "   body: $(echo "$RES" | tail -1 | jq -c '{accessToken: (.accessToken[0:20] + "…"), user}')"

step "2. Authentication — no token → 401, with token → 200"
echo "   no token:   $(code "$API/auth/me")"
echo "   with token: $(code -H "Authorization: Bearer $AT" "$API/auth/me")"

step "3. Ownership — create a post, list MY posts"
POST_ID=$(curl -s -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"title":"hello"}' "$API/posts" | jq -r ._id)
echo "   created post $POST_ID"
curl -s -H "Authorization: Bearer $AT" "$API/posts" | jq -c . | sed 's/^/   /'

step "4. Authorisation — normal user DELETE → 403"
echo "   DELETE /posts/$POST_ID → $(code -X DELETE -H "Authorization: Bearer $AT" "$API/posts/$POST_ID")"

step "5. Refresh-token rotation — replaying the old cookie → 401"
cp "$JAR" "$OLD"
echo "   refresh (fresh cookie): $(code -b "$JAR" -c "$JAR" -X POST "$API/auth/refresh")"
echo "   refresh (OLD cookie):   $(code -b "$OLD" -X POST "$API/auth/refresh")"

step "6. Attack — NoSQL injection on login → 400"
echo "   login {\"email\":{\"\$ne\":null},...} → $(code -H 'Content-Type: application/json' -d '{"email":{"$ne":null},"password":{"$ne":null}}' "$API/auth/login")"

step "7. Logout everywhere — refresh cookie dies"
AT=$(curl -s -b "$JAR" -c "$JAR" -X POST "$API/auth/refresh" | jq -r .accessToken)   # new access token (cookie was rotated in 5)
cp "$JAR" "$OLD"
echo "   logout-all: $(code -H "Authorization: Bearer $AT" -X POST "$API/auth/logout-all")"
echo "   refresh with the pre-logout cookie → $(code -b "$OLD" -X POST "$API/auth/refresh")"

step "8. (optional) Promote to admin in Mongo, log in again, DELETE → 204"
if docker compose exec -T mongo mongosh authdemo --quiet --eval "db.users.updateOne({email:'$EMAIL'},{\$set:{role:'admin'}})" >/dev/null 2>&1; then
  AT=$(curl -s -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" "$API/auth/login" | jq -r .accessToken)
  echo "   DELETE /posts/$POST_ID as admin → $(code -X DELETE -H "Authorization: Bearer $AT" "$API/posts/$POST_ID")"
else
  echo "   skipped (docker compose / mongo container not available)"
fi

printf '\n%sDone.%s\n' "$B" "$R"
