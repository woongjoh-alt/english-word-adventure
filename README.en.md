# English Word Adventure

A vocabulary web app for Korean school kids (grades 3–12). Built for two real kids, used every day.

**한국어 문서: [README.md](README.md)**

The core loop is boring on purpose: **paste the wordlist your cram school gave you today, drill it three times, take the test, then let spaced repetition hold it.** Everything else — characters, bosses, leaderboard — exists only to get the kid to open the app tomorrow.

Runs entirely on Cloudflare Pages + KV. One Cloudflare account, no other services, no build step.

## Three layers

| | |
|---|---|
| **Cram-school set** | Paste ~80 words for the day → three read-throughs → after the test they graduate into the review queue |
| **Textbook track** | 3,560 words across 40 exam ranges (4 per grade), each split into bundles of 12. Background progress for days with no homework |
| **Characters** | 38 collectible partners. Pick a starter, beat bosses, grow the roster |

## What's actually interesting here

**The SRS is tuned for a kid with a test date, not a lifelong learner.** Cards carry `[streak, ease×10, interval, due, seen, wrong]` as a flat array rather than an object — 3,560 words × 8 kids has to fit in KV without pagination.

**Every session ends cleanly.** No dead ends: `ux-check.mjs` walks the state machine and asserts that from *any* state there is a visible next action. A kid who opens the app with 0 reviews and 0 new words still gets somewhere to go.

**Losing to a boss makes it weaker.** Bosses are never locked — the fight itself is the gate. Lose and it drops HP for the next attempt, so a kid can't get permanently stuck behind a wall.

**Data loss is treated as the real failure mode.** Two independent backups: one taken before the day's first write, one taken before any *shrinking* write, and the shrink backup refuses to overwrite a larger snapshot. A single backup slot loses good data when records shrink in a chain (100 → 51 → 26), because each step passes a "did it halve?" guard.

**Per-user KV keys, not one leaderboard blob.** Merging the leaderboard into one JSON meant concurrent writers clobbered each other under KV's eventual consistency. That actually broke in production; each user now owns their own key.

**ES5 only, enforced by a test.** `es5-check.mjs` fails the build on modern syntax — old iPhones in the house rendered a blank page otherwise.

## Test suite

`npm run check` runs 1,083 assertions plus a 3,560-word integrity pass:

| Suite | What it proves | Count |
|---|---|---|
| `check-words.mjs` | vocabulary integrity | 3,560 words |
| `api-check.mjs` | the **real** `progress.js` against an in-memory KV | 65 |
| `smoke.mjs` | pure logic — XP, stats, combat balance | 113 |
| `e2e.mjs` | jsdom boots the site and **clicks buttons** through signup → login → starter pick → gauntlet → study → 3 read-throughs → boss → dex → settings | 689 |
| `xss-check.mjs` | pasted text never escapes as markup | 34 |
| `robust-check.mjs` | corrupted records and a dead server never white-screen | 76 |
| `ux-check.mjs` | no dead ends — every state offers a next action | 106 |
| `es5-check.mjs` / `state-check.mjs` | syntax floor; client state survives server sanitize | — |

Any JS error during `e2e.mjs` fails the run.

## Layout

```
public/
  index.html      shell + bootstrap
  app.js          utils · sync · SRS · question generation · screens
  game.js         XP · levels · stats · combat · quests
  words/          vocabulary, 4 ranges per grade (static, committed)
  chars/          38 characters + art
functions/api/progress.js   Pages Function — signup, login, save, leaderboard
tools/            the test suite above, plus the content generators
```

## Run locally

```bash
npx serve public
```

Opening `index.html` by double-click fails — JSON fetches are blocked by the browser's file:// policy. Serve it. Locally there is no `/api/progress`, so server sync fails and everything else works.

## Deploy (Cloudflare Pages)

```bash
npx wrangler kv namespace create VOCAB     # paste the id into wrangler.toml
npx wrangler pages deploy public --project-name vocab5
npx wrangler pages secret put APP_TOKEN    # signup code, needed only to create accounts
```

Secrets apply from the next deploy on, and take ~30s to propagate — old and new versions answer simultaneously during that window.

## Characters are a swappable pack

`public/chars/index.json` is data, not code. Names, art, bosses, evolution stages and skill assignments all live there; swap the file and the app changes without touching JS. Gates reference characters by **id**, not name, so a replacement pack won't break progression.

Art in this repo is original — generated from the prompts in `tools/art-prompts.mjs`, which deliberately use only generic genre elements.

`tools/make-chars.mjs` rebuilds `index.json` from a table. It carries over the hand-maintained fields (`win`, `affix`, `roots`, `titles`) from the existing file, because those are edited directly and not derivable from the table.

## Content is Korean

The UI, vocabulary glosses, and character text are Korean — the users are Korean schoolchildren. The code and this document are the English surface.

## License

MIT — see [LICENSE](LICENSE).
