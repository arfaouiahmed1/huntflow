# Settings audit

> Audit of 2026-12-18. Static read of the code by Antigravity (Gemini Helium, xhigh); Claude re-checked the claims marked **verified** against the code. Unmarked findings are unverified: confirm each in the fixing PR with a failing test first. Nothing was executed.
> **Verified:** google_client_secret is not masked (masking.ts); resetDatabase deletes the settings table although the UI says provider keys are never touched; HUNTFLOW_SEED_FILE was undocumented (fixed in a separate PR).

## 1. Wiring & Controls

Four disconnected stores exist: code defaults, env vars, SQLite `settings` KV rows (`src/lib/db/settings.ts:3-26`), and browser `localStorage`. `/api/data/settings` is served by `src/app/api/data/[collection]/route.ts` (no dedicated folder).

```mermaid
flowchart LR
  UI["settings/page.tsx (2278 LOC)"] --> AP["AppearanceContext.tsx"] --> LS1[("LS: huntflow_appearance")]
  UI --> WP["workspacePrefs.ts:saveWorkspacePrefs"] --> LS2[("LS: huntflow_workspace_prefs")]
  WP --> DOM["html data-thumbs / data-density"]
  UI --> PS["useProfileAndSettings.ts"] --> LS3[("LS: provider_chain / agent_routes")]
  PS --> P["usePersistence.ts:persistSettingsWithRollback"]
  P --> API["POST /api/data/[collection]"]
  API --> DB[("SQLite settings")]
  API --> R["llm/router.ts:invalidateLLMRouterCache"]
  API -. "unawaited" .-> SC["scrapling-agent/server.py /config"]
  UI --> LLM["/api/llm/test & /models"] --> R
  UI --> MAIL["/api/mail/test"] --> GA["gmailAuth.ts:resolveMailAuth"] --> DB
  UI --> GCFG["/api/auth/gmail/config"] --> GA
  UI --> ACFG["/api/agent/config"] --> SC
  SB["Sidebar.tsx"] --> HLTH["/api/agent/health"] --> SC
```

| Tab | Control | Store / Key | Effect (`LS`=localStorage, `DB`=SQLite) |
|---|---|---|---|
| Workspace | Theme, Compact nav | `LS huntflow_appearance` | Live: `AppearanceContext.tsx:80-81`, `Sidebar.tsx:124` |
| Workspace | Tracker view/sort, Jobs view, Limit | `LS huntflow_workspace_prefs` | Mount-only: `tracker/page.tsx:85,92`, `jobs/page.tsx:90,104` |
| Workspace | Thumbnails, Compact density | `LS huntflow_workspace_prefs` | Live: `workspacePrefs.ts:101-102`, `globals.css:292-300` |
| Workspace | Desktop notifications + test | `LS huntflow_workspace_prefs` | Live: `workspacePrefs.ts:127-151`, `jobs/page.tsx:224` |
| Workspace | 5 Experimental toggles | `LS ...features` | UI/nav gate only (`features.ts:8`); `layout.tsx:30` |
| Agents | Provider chain, Import, Test | `DB llm_providers` + `LS` | Live: `llm/router.ts:188-267` (`temperature` has no UI) |
| Agents | 12 Per-agent routes | `DB llm_agent_routes` + `LS` | Live: `llm/router.ts:165-185,318` (all 12 IDs matched) |
| Crawler | Cloudinary creds, Concurrency (1-12) | `DB cloudinary_settings` + sidecar | Live: `cloudinaryConfig.ts:50-63`, `jobs/page.tsx:165`, `server.py:348,1152` |
| Crawler | Test & Sync to Agent | `POST /api/agent/config` | Mutates sidecar memory; no Cloudinary API check |
| Connections | LinkedIn Login/Cookie/Out/Refresh | Sidecar session | Live: `useLinkedIn.ts`, `/api/linkedin/cookie` |
| Connections | Google Client ID/Secret | `DB google_client_id/secret` | Live: `gmailAuth.ts:30-50` |
| Connections | Gmail OAuth Connect/Disconnect | `DB gmail_oauth` | Live: `gmailAuth.ts:66-84,214-238` |
| Connections | IMAP/SMTP, From name/email | `DB mail_settings` | Live: `mail/send`, `mail/test`, `imapSync.ts:50`, `orchestrator.ts:218` |
| Data | JSON Backup Export/Restore | `/api/data/export`, `/import` | Live: `db/backup.ts:76-224` |
| Data | CSV Export/Import | `/api/data/csv` | Wired; route internals unverified |
| Data | Reset all data | `/api/data/reset` + 4 `LS` keys | Live; wipes `settings` too |

**Restart:** Env vars require process restart (`NEXT_PUBLIC_DISABLE_REACT_DEVTOOLS` needs rebuild). Sidecar `/config` overrides vanish on sidecar restart (`server.py:348-371`). DB/LS values are hot; default views apply on remount.

**Env/DB conflicts:** `cloudinaryConfig.ts:58-60` prefers DB over `CLOUDINARY_*`. `gmailAuth.ts:41-42` prefers `GOOGLE_CLIENT_ID`/`SECRET` over DB (inverted) and falls back per field, so env ID + DB secret can mix while `getGoogleClientStatus` (`:55-62`) requires both from one source. `llm/router.ts:212-251` appends missing env providers (`CEREBRAS_*`, `FIREWORKS_*`, `PERPLEXITY_*`, `NVIDIA_*` undocumented).

## 2. What Works

- `redactSettings`/`restoreRedactedSetting` (`src/lib/masking.ts:16-133`) masks `llm_providers`, `mail_settings`, `cloudinary_settings`, `gmail_oauth`, and connector keys on reads/exports.
- `/api/llm/test` (`:20-23,44-52`) pings providers using real DB keys for masked inputs; `/api/llm/models` (`:39-45`) fetches real catalogs.
- `GET /api/agent/health` hits real `server.py:1595` (unauthenticated; checks scrapling imports). Polled by `Sidebar.tsx:56`, `/agent`, `/jobs` — no button on Settings.
- `useFeatures` uses `useSyncExternalStore`; all 12 route IDs match `callLLM` callers.

## 3. Broken / Unreliable / Dead

1. **High — `google_client_secret` unmasked:** `masking.ts:16-77` omits `google_client_id`/`google_client_secret` (`gmailAuth.ts:27-28`), leaking secrets via `GET /api/data`, `/api/data/settings`, and `/api/data/export`.
2. **High — Reset wipes keys:** `settings/page.tsx:1962,1967` promises keys stay intact, but `backup.ts:28-30` wipes `settings` (`tables.ts:30`). `page.tsx:288-294` clears `localStorage` and reloads even on reset failure.
3. **High — Write guard bypass:** `src/app/api/data/[collection]/[id]/route.ts:62-74` (`PUT`/`PATCH`) skips mask-restore, `invalidateLLMRouterCache()`, and sidecar sync. `POST` (`[collection]/route.ts:157-170`) skips `restoreRedactedSetting` for `gmail_oauth` and `connector_key*`.
4. **High — `mailForm` unhydrated + race:** `settings/page.tsx:189` never syncs `mailSettings` after hydration (unlike `cloudForm`, `:194-197`), risking blank-password overwrites. `page.tsx:1773-1774` calls `saveMailSettings` unawaited before `/api/mail/test`.
5. **High — Plaintext keys in `localStorage`:** `useProfileAndSettings.ts:51` writes raw `chain` keys to `huntflow_provider_chain` per keystroke and fires a DB POST per keystroke.
6. **Medium — Dishonest UI/checks:** `saveCloudinarySettings` (`useProfileAndSettings.ts:101-113`) discards `persistSettingsWithRollback`'s boolean, so `onSaveCloudinary` (`page.tsx:457-464`) always syncs and toasts success. `onTestCloudinary` (`:424-438`) mutates sidecar memory (no Cloudinary check) and shows `|| 4`. `/api/mail/test:26-34` tests OAuth instead of entered IMAP/SMTP when Gmail is connected. Badge (`page.tsx:1614,1620`) always shows "Email connected" via default `smtpHost`.
7. **Medium — Dead validation & import gaps:** `MailSettingsSchema`, `GoogleOAuthConfigSchema`, `LinkedInCookieSchema`, `SettingsProfileSchema` (`validation.ts:180-243`) have zero production callers. `/api/data/import:44` skips `invalidateLLMRouterCache()`, and `SAFE_SETTING_KEY` (`:7`) drops `connector_key:*`.
8. **Medium — Duplicate provider & env drift:** `ollama` is duplicated (`providers.ts:18-28,165-175`; second unreachable). `HUNTFLOW_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `LANGCHAIN_TRACING_V2`, `LANGSMITH_PROJECT`, `OTEL_EXPORTER_OTLP_ENDPOINT` have zero runtime readers in `src/`/`scrapling-agent/`. `check-env-examples.mjs:64` misses `process.env[e.keyVar]` (`router.ts:240,246`); `HUNTFLOW_SEED_FILE` (`seed.ts:15`) is undocumented; `.env.docker.example` (`AGENTS.md:38,69`) is missing.
9. **Low — Minor drift:** `agent/health/route.ts:3` duplicates `SCRAPLING_AGENT_URL`. `imapSync.ts:57` defaults `imapSecure` to `true`, breaking port `143`. `resetAllData` leaves 5 other `LS` keys (`huntflow_llm_settings`, `huntflow_provider_chain`, `huntflow_llm_agent_routes`, `huntflow_workspace_prefs`, `huntflow_appearance`). `browser_session:*` redaction is unverified.

## 4. Gaps & Proposed Structure

Today's layers (`defaults -> env <-> DB -> LS -> UI`) suffer inconsistent precedence, no single resolver, secrets mixed into `settings` and `localStorage`, no explicit restart flags, and unvalidated export/import. Keep the SQLite `settings` table; add:
- `src/lib/config/schema.ts`: key registry `{ default, env?, secret, scope, restartRequired, zod }`
- `src/lib/config/resolve.ts`: single `getConfig(key)` (`DB > env > default`, paired creds atomic)
- Drive `masking.ts` and `/api/data/[collection]` directly from `schema.ts`
- Split `settings/page.tsx` per tab under `src/components/settings/`

## 5. Recommended Fixes (One PR Each)

1. Redact `google_client_id`/`secret`; route `PUT`/`PATCH`/`POST` through `restoreRedactedSetting`, cache invalidation, and `SAFE_SETTING_KEY` allowing `:`.
2. Preserve `settings` (or fix copy) in `resetDatabase()`; abort reload on failure.
3. Sync `mailForm` on hydration, return/await `saveMailSettings`, pass form creds to `/api/mail/test`, fix "Email connected" badge.
4. Return `saveCloudinarySettings` boolean before syncing/toasting; relabel "Test & Sync" or check Cloudinary API; drop plaintext keys from `localStorage`.
5. Deduplicate `ollama`, wire unused Zod schemas, make `gmailEnv` fallback atomic.
6. Update `check-env-examples.mjs` for dynamic keys; prune/document dead env vars and missing `.env.docker.example`.
7. Add `src/lib/config/schema.ts` + `resolve.ts` starting with Cloudinary, Gmail, and LLM.
