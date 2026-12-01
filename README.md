# Authentication & Authorisation in MERN

Training session on authentication (who are you?) and authorisation (what may you do?) with Node, Express and MongoDB. It includes the slide decks and a small API you can run and attack on purpose.

| Path | What it is |
|---|---|
| [`demo-api/`](demo-api/) | Runnable Express 5 + MongoDB demo: JWT access tokens, rotating refresh cookies, roles, ownership checks (IDOR), 13 tests, and a browser UI for the live demo |
| [`SESSION.md`](SESSION.md) | Session notes and explanations |
| `Auth-in-MERN-Session-28min.pptx` | Short deck (15 slides, about 28 min) |
| `Auth-in-MERN-Session-20min.pptx` | Shortest deck (10 slides, about 20 min) |
| `Auth-in-MERN-Session.pptx` | Full deck (25 slides) |

## Run it in 2 minutes

You need Node 20+ and Docker.

```bash
cd demo-api
docker compose up -d && npm install && npm run setup
npm run dev          # terminal 1: API on :4000
npm test             # terminal 2: 13 tests should pass
npm run demo:ui      # terminal 2: live demo UI at http://127.0.0.1:4545
```

Full instructions, curl examples and troubleshooting: [`demo-api/README.md`](demo-api/README.md).
