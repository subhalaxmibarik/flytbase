# Security

Two things are protected: the shared watch (`/api/room`) and the model quota (`/api/ai`). Neither is user authentication. Read "What this is not" before relying on either.

## Shared watch: what is implemented
- **Server-issued identity.** `POST /api/room {action:'create'}` makes the room (12-character random id) and a random user id, and returns an HMAC-SHA256-signed member token. Every later request is judged by that token. The browser's `me`, `role` and `uid` fields are ignored (tested).
- **Roles.** `owner` (creator), `editor` (default invite link), `viewer` (read-only link). Viewers cannot change anything. Editors can work alerts, notes, trust, typed frames. Only the owner can change rules, add or drop drones, make links, revoke, and remove a person.
- **Invites.** Signed, room-specific, expire after 30 days. An invite is not a session and a session is not an invite (tested). Invites are **not single-use**: anyone holding one can join, many times.
- **Cancel every link (revoke).** The owner bumps the room's `epoch`; every older token and invite stops working at once, the owner gets a new token.
- **Remove one person (new in Phase E).** The owner's "Remove" button adds that person's id to the room's `revoked` list. Their token is refused on read, write and AI use from then on (tested). **Limit, stated plainly:** a token is per join, not per human. A removed person who still has an invite link can join again and gets a new id. Remove stops *this token*; only "Cancel every link" stops re-joining. Up to 100 removals are kept per room.
- **Reads need a token** too. A room id alone is not enough.
- **Validation.** Id format, body size cap (40 KB, 413), at most 80 ops per request, every op goes through the same `applyOp` reducer on the server that the browser uses (type checks, ceilings of 300 status/owner/trusted entries, 200 notes, 150 KB document). Refused ops return a short reason; unexpected errors return a generic message, never a stack trace or secret (tested).
- **Concurrency.** Compare-and-swap writes in Netlify Blobs with retry. Tested with 24 simultaneous edits from 4 people: all 24 survive and the version count is exact.
- **Rate limit.** 150 requests per 60 s per IP (Netlify config).
- **Signing secret.** If the environment variable `NIGHTJAR_SECRET` (32+ characters) is set in Netlify, it is used and **nothing is stored next to the rooms**. If it is not set, a secret is generated on first use and kept in the same Blobs store (key `__secret__`). Anyone with access to that store can then read both. Setting the variable is the stronger option and costs one line in Netlify's settings. Timing-safe signature compare.
- **Display names** are labels. Two people choosing "Ed" appear as `Ed` and `Ed #xyz` in the feed.

## `/api/ai`: what is implemented (new in Phase E)
The endpoint spends the owner's model quota, so it is guarded like money.

| Control | Behaviour | Setting (Netlify environment) |
|---|---|---|
| Kill switch | `AI_DISABLED=1` returns 503; the page falls back to rule answers | `AI_DISABLED` |
| Origin | Cross-origin browser calls are refused (403) | none |
| Content type and size | JSON only (415), body over 2 MB refused (413), image over 450 KB and audio over 1.5 MB refused (400) | none |
| Validation | role, text lengths, image and audio formats are checked **before** any quota is spent (400 with the field name) | none |
| Quota, anonymous | per visitor per UTC day, default 100 units | `AI_IP_DAILY` |
| Quota, room member | per **room** per day, default 400 units, separate from the visitor budget | `AI_ROOM_DAILY` |
| Quota, global | one daily ceiling for the whole deployment, default 1500 units | `AI_GLOBAL_DAILY` |
| Cost | text call = 1 unit, vision or audio = 3 units | none |
| Calls per request | at most 3 upstream model calls (retries and fallback providers), then give up | `AI_MAX_CALLS` |
| Output cap | `max_tokens` / `maxOutputTokens`, default 1200, clamped to 200 to 4000 | `AI_MAX_TOKENS` |
| Require a room token | `AI_AUTH=room` refuses anonymous callers (401) | `AI_AUTH` |
| Keys | Provider keys are read on the server only. They are never in the page, never in a response, never in an error (tested) | provider key variables |
| Errors | 429 `{reason:'quota', scope}`, 503 `disabled`, 401 `unauthorized`, 500 `server`. Never a stack, a prompt or a key | none |

How the quota is kept honest:
- Netlify Blobs has no atomic increment, so counters use a compare-and-swap loop. If the loop cannot settle (heavy contention) the request is **refused**, not allowed ("fail closed"). A test fires a concurrent burst and checks the budget is never overshot.
- Visitors are counted by a keyed hash of their IP. **Raw IPs are never stored.** A spoofed `x-forwarded-for` is ignored; only Netlify's own client-IP value counts (tested).
- A forged, expired or revoked token is treated as anonymous and gets the visitor budget, not the room budget.

**Not tested against live providers.** No model keys were available in the build environment, so the token cap on real Anthropic and Gemini calls is untested. The request shapes follow the providers' documented fields. Check it once with a real key before relying on it.

## Phase F additions
What changed in `/api/ai` and why (all covered by `tests/ai-failure.test.mjs` and `tests/ai-security.test.mjs`, which use a **fake provider**; see the last bullet):
- **Room-multiplication bypass closed.** Rooms are free to create, so an attacker could mint rooms and get a fresh 400-unit room budget each time. Member traffic is now also charged to a per-address bucket (hashed IP, same day) at the room ceiling (`AI_ROOM_DAILY`), so one address cannot spend more than that per day however many rooms it makes. Over the limit: 429 with scope `visitor`. Limit: many addresses still multiply the budget, which the global ceiling caps.
- **Keys.** Netlify environment variables (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) now win over `netlify/keys.mjs`. The file is a fallback and must stay empty in any repository others can read; a key committed once stays in git history. Gemini keys travel in a request header, never in a URL; tests assert no key, prompt or provider body appears in any response or log line, including for upstream 4xx/5xx and malformed provider output.
- **Provider failures.** A 400/401/403 caused by the key is classified as `bad_key` and the next provider is tried; a 400 about the input is `bad_input` and stops (no fallback, no waste). A missing key skips that provider. A timeout stops that provider and moves on. 429 falls back. Total upstream calls per request never exceed `AI_MAX_CALLS`. The provider response body is read only to classify the error and is never logged or returned.
- **Deadline (changed in Phase G).** `AI_DEADLINE_MS` now defaults to **8000** (clamped 1000-25000); each upstream call gets `min(12000 ms, time left)`. It used to be 22000, which was only safe if the site's synchronous function limit is above 22 s. **The real limit of your site is not verified.** Netlify's own configuration page, as fetched on 2026-12-21, lists the synchronous limit as 60 s and not configurable, while several 2026 forum threads report 10 s by default and a 26 s limit that Netlify support has to switch on even when `timeout = 26` is in `netlify.toml`. These conflict, and this repo has no timeout setting in `netlify.toml`. Until you have measured it (deploy, point a provider at a sleeping endpoint, see where the 504 appears), 8 s is the setting that cannot be cut off by a 10 s platform limit; raise `AI_DEADLINE_MS` only after you know the limit is higher. A test (`ai-failure`) checks that a hung provider gets a clean JSON `timeout` answer inside 9.5 s with the default.
- **Media checks before any spend (strict since Phase G, `netlify/media.mjs`).** The data URL must parse exactly (lower-case MIME, `;base64,`), the payload must be canonical base64 (alphabet, padding, re-encodes to itself), not empty. Images are walked structurally: PNG chunks with CRC, IHDR first, IDAT, IEND last with nothing after; JPEG markers to a real EOI at the very end with non-zero dimensions; WebP RIFF size equal to the length and an image chunk. Audio is checked per container (WebM/Matroska with an audio track and a cluster, Ogg pages with CRC and a codec header, MP4 boxes with `moov` and `soun`, MP3/ADTS frames chained to the end, WAV, FLAC). The declared MIME must match the content. Phase G.1 tightened the containers further: WebP (RIFF length, even length, padding present, printable chunk ids, VP8 frame tag / partition fits / non-zero size, VP8L version), WAV (RIFF size equals the file, chunk padding, fmt numbers consistent with each other, whole samples, a streamed WAV with 0xFFFFFFFF sizes is refused on purpose) and MP4 (boxes tile every level, the audio track is read from moov > trak > mdia > hdlr instead of searching the bytes for the text `soun`, non-empty mdat). Seeded random corruption of every fixture (4800 variants) never makes a validator throw. All of it runs before quota is charged or a provider is called: junk is a 400 and costs nothing (tested at the endpoint: 8 refusals, no provider call, no quota spent).
  **What this does not prove.** Nothing is decoded, so a structurally valid file can still contain garbage samples or pixels. A recording cut exactly on an Ogg page, a fragmented-MP4 box or an MP3/AAC frame boundary is still a well-formed file; so is a live WebM cut inside a cluster, and a FLAC cut inside its audio frames (that gap is asserted in the tests, not hidden). A MIME check is not proof of valid audio.
- **Fails closed.** If the quota store is unreachable or cannot settle, the request is refused (tested), not allowed.
- **Origin check is a browser control only.** It refuses cross-origin *browser* calls. A request with no `Origin` header (curl, a server) is not blocked by it; it is held back by the quotas, not by the origin check. Do not describe it as authentication.
- **Not validated against live providers.** No provider key existed in the build environment and no real API call was made. What is tested is our code's behaviour against a fake `fetch` that imitates the documented success and error shapes. Real latency, real error bodies, real token accounting and the effect of `max_tokens` on live Gemini/Groq/OpenRouter calls are unverified. Do one real call with a real key before trusting any of it, and watch the provider's own usage dashboard for the first days.

### Deployment checklist (Netlify environment variables)
| Variable | Needed | Notes |
|---|---|---|
| `NIGHTJAR_SECRET` | strongly advised | 32+ characters, random. Without it a secret is generated and stored in the same Blobs store as the rooms. Changing it signs everyone out. |
| `GEMINI_API_KEY` (or `GROQ_API_KEY`, `OPENROUTER_API_KEY`) | for AI | One is enough. Server side only. A page search for these names or for key-shaped strings in `public/` finds nothing (checked on this commit). |
| `AI_DISABLED=1` | optional | kill switch, 503 |
| `AI_AUTH=room` | recommended for a public site | only holders of a room token can spend quota |
| `AI_IP_DAILY`, `AI_ROOM_DAILY`, `AI_GLOBAL_DAILY` | optional | 100 / 400 / 1500 units per UTC day |
| `AI_MAX_CALLS`, `AI_MAX_TOKENS`, `AI_DEADLINE_MS` | optional | 3 / 1200 / 8000 (see the timeout note below) |

### Shared-room authorization, what is and is not true
- Revoke-all (epoch bump) and remove-one (token id on a revoked list) are both tested, including that a removed person is refused on read, write and AI. Two people editing at once keep all edits (compare-and-swap, tested with 24 concurrent writes).
- **Pseudonymous link, not identity.** An invite link is a bearer credential: forward it and the new holder has the same role. Invites are not single-use. "Remove" bans one token, not one human; that person can rejoin with any invite still valid. To lock them out for real, revoke all links and re-share. Roles are enforced by the server, but nothing here proves who a person is, and there is no production-grade authentication. For that, put a real identity provider in front (see below).

## What this is not
- **Not user authentication.** This is *pseudonymous shared-link authorization*: whoever holds an edit link can edit, like a shared-document link. The token proves "same holder as before" and "allowed by the owner", not who a person is. Anonymous visitors cannot be authenticated at all, so for them the **quotas are the protection**, not identity. With the defaults one visitor can cost at most 100 units a day and the whole site at most 1500, whatever an attacker does.
- A determined attacker with many IP addresses can use up the global ceiling (a denial of service on AI, not a bill). The page keeps working with rule answers. If that matters, set `AI_AUTH=room` so only people holding a room link can use the model.
- Tokens live in browser `localStorage`. Anyone with access to that browser profile has the session.
- Remove is per token, not per human (see above).
- No audit trail beyond the room's activity feed (last entries only) and the one-line request log.
- Unit-tested against the handlers directly; **not penetration-tested.**

## If real authentication is needed
Do not build it by hand. Put an identity provider in front (Netlify Identity, Auth0, Clerk, or the company SSO via OIDC). Verify the provider's JWT in `room.mjs` and `ai.mjs` (replace `who()` and `identify()` with a JWT check using the provider's public keys), map the provider's `sub` to the room `uid`, and keep roles in the room document. The reducer, roles, epoch and quota logic stay as they are. It was not added because it needs an external account and keys that were not available, and a fake login screen would be worse than none.
