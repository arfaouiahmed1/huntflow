# Scraper sidecar audit

> Audit of 2026-12-18. Static read of the code by Antigravity (Gemini Helium, xhigh); Claude re-checked the claims marked **verified** against the code. Unmarked findings are unverified: confirm each in the fixing PR with a failing test first. Nothing was executed.
> **Verified:** the sidecar rate limiter is created but never used (server.py:37); the crawl route reports sidecar errors as offline (api/crawl/route.ts); no entry in sources.json has a token or url.

Static read-only audit of `scrapling-agent/` and its Next.js callers. Runtime behavior (live fetches, Chromium/patchright internals, Docker, test runs) is **unverified**.

## 1. What It Is and How It Is Wired

`scrapling-agent/server.py` is a single-user FastAPI sidecar (`:8001`) wrapping Scrapling (`Fetcher`, `DynamicFetcher`, `StealthyFetcher`), Playwright persistent Chromium (LinkedIn), and an async connector SDK (`connectors/`). Next.js routes call it through `src/lib/agentClient.ts` (`AGENT_BASE_URL`, `agentHeaders()`). `scripts/crawler-worker.mjs` calls only Next.js (`GET /api/worker/status`, `POST /api/crawl`).

All 17 endpoints and `/screenshots` called by Next.js exist in `server.py`: `GET /health`, `/config`, `/sources`, `/activity`, `/linkedin/session`, `/screenshots/*`; `POST /config`, `/scrape`, `/crawl`, `/ats/crawl`, `/ats/discover`, `/apply`, `/heal-selectors`, `/linkedin/{login,cookie,logout,profile,import,jobs}`. Shape mismatches are in Section 3.

```mermaid
flowchart LR
  Worker["scripts/crawler-worker.mjs"] -->|"GET /api/worker/status\nPOST /api/crawl"| CrawlAPI["src/app/api/crawl/route.ts"]
  JobsUI["src/app/(app)/jobs/page.tsx"] -->|"POST /api/crawl"| CrawlAPI
  BoardCard["BoardLiveCard.tsx"] -->|"EventSource /api/crawl/stream"| StreamAPI["src/app/api/crawl/stream/route.ts"]
  ApplyAPI["src/app/api/apply-agent/route.ts"] --> ExecApply["src/lib/agents/executeApply.ts"]
  ScrapeAPI["src/app/api/scrape/route.ts"] --> AgentClient["src/lib/agentClient.ts\n(agentHeaders)"]
  Tools["multiAgentTools.ts (5x)"] --> AgentClient
  LiAPI["src/app/api/linkedin/*/route.ts"] --> AgentClient
  AgentAPI["src/app/api/agent/*/route.ts"] --> AgentClient
  CrawlAPI --> AgentClient
  StreamAPI --> AgentClient
  ExecApply --> AgentClient
  AgentClient -->|"HTTP :8001 + X-Huntflow-Token"| Server["scrapling-agent/server.py"]
  HealthAPI["src/app/api/agent/health/route.ts"] -->|"GET /health (no token)"| Server
  Server -->|"crawl()"| FetchConn["_fetch_connector_jobs()"]
  FetchConn --> Reg["connectors/registry.py\n(get_connector)"]
  Reg --> ATS["connectors/ats.py"]
  Reg --> Agg["connectors/aggregators.py"]
  Reg --> Html["connectors/html.py"]
  Reg --> Dir["connectors/directory.py"]
  Server -.->|"unreachable when connector set"| CardScrape["_extract_cards / _extract_hiring_posts"]
  Server -->|"Dynamic/StealthyFetcher"| Scrapling["Scrapling / Playwright"]
  Server -->|"sync_playwright + _li_launch"| LinkedIn[".linkedin_session"]
  Server -.->|"uncalled"| DeadRL["_rate_limiter / adblock / stealth / cookies / ats_ingest"]
```

## 2. What Works

- **Auth header:** Every proxy route except `api/agent/health/route.ts:9` (public `/health`) uses `agentHeaders()`. `server.py` enforces `require_token` across endpoints and `protect_screenshots` (`server.py:2224-2234`) on `/screenshots`.
- **Registry v2:** `sources.json` (43 entries) satisfies `source-registry.schema.json`. All 25 connectors in `connectors/registry.py:41-71` are registered; 24 are used (`html_stealth` unused).
- **Apply error semantics:** `executeApply.ts:73-103` separates unreachable (`failed`) from timed-out/unreadable (`manual_required`) and always clears its 90s timer.
- **SSRF & CI:** `url_guard.py:25-47` blocks non-public/localhost/mapped-IPv6 targets on `/scrape`, `/apply`, `/linkedin/{profile,import,jobs}`. `.github/workflows/ci.yml:98-102` runs `ruff` and `pytest`.

## 3. Broken / Unreliable / Dead

- **`server.py:1150-1178`, `sources.json:9-141`, `connectors/ats.py:127,228,333,431,496,575,640` — High:** 7 of 13 enabled automatic sources are bare ATS catalog entries with no `token`; connectors fall back to `source["id"]`, querying literal slugs `"greenhouse"`..`"workable"`.
- **`server.py:1150-1178` — High:** `CrawlRequest.category` is never filtered; `/crawl` hits all enabled boards unless `source_ids` is passed.
- **`connectors/registry.py:74-84`, `connectors/html.py:43-82`, `server.py:1235-1253` — High:** `get_connector()` defaults to `StaticHtmlConnector` (never `None`), which always returns `items=[]`. All 43 `sources.json` entries set `connector` and omit `url`/`selectors`/`type`, making `_extract_cards`, `_extract_hiring_posts`, and stealth board scraping unreachable.
- **`server.py:37`, `rate_limiter.py:76`, `connectors/base.py:70-71` — High:** `_rate_limiter`, `CircuitBreaker`, `semaphore`, and `retry_after_s`/`rate_limit_remaining` are unused. Zero HTTP retries, backoff, or 429 handling exist despite `README.md:36`.
- **`src/app/api/crawl/route.ts:167,176-178,193,204-223` — High:** Non-2xx responses (401/422/500) and 30s timeouts collapse into HTTP 200 `{ success: true, offline: true }`, misleading UI and `crawler-worker.mjs:129-131`.
- **`server.py:2147,2152-2185,2197-2217` — High:** `/ats/crawl` and `/ats/discover` ignore `page.status`, turning connector errors into `ok: true, count: 0`. `/ats/crawl` also loops sequentially despite its "parallel" docstring.
- **`api/crawl/sources/[id]/route.ts:26`, `api/crawl/sources/route.ts:30-43`, `src/lib/db/crawler.ts:49` — Medium:** Source toggles write SQLite only, never sidecar `/config`; `GET /sources` ignores SQLite `enabled` for sidecar rows. `crawlerSourceStateRepo`/`canRunSource()` are never updated.
- **`api/crawl/route.ts:78-85,200`, `server.py:1158,1301-1309,1343-1352` — Medium:** `source_results` mismatch (`id`/`name` vs `source_id`/`source_name`); `/ats/crawl` drops `runId`; `/crawl` reports `status: "success"` when all boards fail and HTTP 200 when `sources.json` fails to load.
- **`server.py:1813-1838,1868-1894,2028-2043,2064-2085,2099-2134` — Medium:** `with _linkedin_lock, sync_playwright() as p:` closes Playwright before `finally: context.close()`. `linkedin_login` holds `_linkedin_lock` up to 480s, blocking other `/linkedin/*` calls.
- **`api/linkedin/profile/route.ts:28-34`, `login/route.ts:18-45`, `api/linkedin/{import,jobs,login,logout,profile,session}/route.ts` — Medium:** `profile` reads `data.name` instead of `data.profile.name` and writes memory when unauthenticated. `login` drops `reason`/`recovery`/`method`/`checkedAt` used by `useLinkedIn.ts:31-35`. All six mask 4xx/5xx as 502.
- **`src/app/(app)/jobs/page.tsx:166-197` — Medium:** `setLiveRunId` runs after `POST /api/crawl` finishes, so SSE replays completed runs instead of streaming live progress.
- **`server.py:807,1568,2095` — Medium:** `/apply` catches only `RuntimeError`; Playwright failures, `/scrape` exhaustion, and invalid LinkedIn URLs raise raw `RuntimeError` (500).
- **`server.py:1128`, `connectors/aggregators.py:112,180,464,525,581,642` — Medium:** `_fetch_connector_jobs` passes `state={}` (ETag/cursor unused) and runs `asyncio.run()` per thread; keywords aren't URL-encoded.
- **Dead code — Low:** `ats_ingest.py`, `stealth.py`, `cookies.py`, `adblock.py` (`setup_adblock_routes`, `inject_cosmetic_adblock`) are unused by `server.py`.
- **`server.py:130,255,1402-1404,1946-1949,2232`, `api/agent/{config,heal-selectors}/route.ts` — Low:** Token checks use `!=` not `hmac.compare_digest`; `config`/`heal-selectors` lack fetch timeouts; `_runs` eviction sorts `"HH:MM:SS"` strings; logout returns 200 on failure; `_profile_value` fills placeholder `"linkedin.com/in/"` and generic cover text.

## 4. Gaps Against Best Practice

- **Logging:** `server.py:72` is plain text; connector loggers (`ats.py:19`, `aggregators.py:18`, `directory.py:14`, `html.py:18`) emit nothing. Crawl/apply/LinkedIn logs live only in the 600-event in-memory list (`server.py:83,103`).
- **Tests:** `tests/test_connectors.py` mocks `httpx.AsyncClient` and covers 4/10 ATS, 3/10 aggregators, 0 HTML/directory connectors, and no `throttle`. `test_stealth.py` checks script substrings; `test_sources_contract.py` skips schema and `_CONNECTORS` checks. Zero `TestClient` tests cover `/crawl`, `/ats/*`, `/apply`, auth, or LinkedIn.
- **Browser lifecycle:** No FastAPI `lifespan` cleanup, no `tini` PID-1 reaper in `Dockerfile`, new Chromium per LinkedIn call. Scrapling timeout leak behavior is **unverified**. `/health` (`server.py:1595-1661`) checks imports only, not browser binaries.
- **Security:** LinkedIn URL checks use substring matching (`server.py:2021,2057,2094`, `api/linkedin/{import,jobs,profile}/route.ts`). `url_guard` skips redirects and `StaticHtmlConnector`. `PersonioConnector` (`ats.py:509`) uses stdlib `ElementTree`. `resp.json()` lacks `try/except` in 14 connectors.

## 5. Recommended Fixes (One PR Each)

1. Filter `POST /crawl` by `req.category`; skip bare ATS sources lacking `token`; check `page.status` in `/ats/crawl` and `/ats/discover`.
2. Return honest sidecar errors in `api/crawl/route.ts` (stop masking 4xx/5xx/timeouts as `offline: true`) and `api/linkedin/*`; unify `source_results` keys.
3. Wire `_rate_limiter` (`throttle`, `CircuitBreaker`, 429/`Retry-After` retries) and shared `httpx.AsyncClient` in `async /crawl`; URL-encode keywords via `params=`.
4. Fix LinkedIn teardown (`try/finally` inside `sync_playwright`), non-blocking locks, `profile` parsing, and `login` diagnostics passthrough.
5. Sync `PATCH /api/crawl/sources/[id]` with sidecar config (or SQLite) and persist `crawlerSourceStateRepo` per crawl.
6. Add structured JSON logs (`run_id`, `source_id`, `status`, `duration_ms`), `hmac.compare_digest`, proxy timeouts, and `TestClient` contract tests.
7. Integrate or delete dead modules (`ats_ingest.py`, `stealth.py`, `cookies.py`, `adblock.py`, `server.py:885-1113`).
