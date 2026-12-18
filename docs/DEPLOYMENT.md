# Docker and deployment

## Supported shape

The provided Compose configuration is intended for local evaluation, portfolio demonstrations, and trusted single-user operation.

```text
localhost:3000 → Next.js standalone container → /app/data volume
                                      └──────→ optional Scrapling agent
```

The web image contains the Next.js standalone server and LaTeX packages needed by the current resume templates. The optional agent is a separate Python image and is disabled unless the `agent` profile is selected.

## Start the web workspace — from source (today)

```bash
git clone https://github.com/arfaouiahmed1/huntflow.git
cd huntflow
cp .env.example .env   # set HUNTFLOW_AGENT_TOKEN + any LLM keys you use
docker compose up --build
```

Open `http://localhost:3000`. The published port is explicitly bound to `127.0.0.1` (`127.0.0.1:3000->3000/tcp`, `healthcheck GET /api/health`). Data lives in the `huntflow-data` volume (SQLite WAL at `data/huntflow.db`).

> **GHCR pull path:** GitHub Actions builds and publishes `ghcr.io/arfaouiahmed1/huntflow-web:main` and `ghcr.io/arfaouiahmed1/huntflow-agent:main`. Use the pull-based Compose file below instead of building on a constrained workstation.

## Start with the optional agent

The agent image (`huntflow-agent:local` 2.74GB) is `profiles: ["agent"]` — it **does not** start with plain `up`. Generate a long random shared token in `.env`, then:

```bash
docker compose --profile agent up --build   # first run builds + starts both web + agent
docker compose --profile agent ps            # verify huntflow-agent-1 Up (health: starting → healthy)
curl http://127.0.0.1:8001/health            # {"status":"ok","sources":{"total":30,...}}
```

Or use the GHCR pull path below: `docker compose -f docker-compose.images.yml --profile agent pull && docker compose -f docker-compose.images.yml --profile agent up -d`.

The agent port is also bound to loopback. Agent screenshots remain in the named run volume unless Cloudinary is deliberately configured.
## Start the optional continuous crawler worker

The worker (`profiles: ["worker"]`) polls `GET /api/worker/status` for due saved searches (default 180-minute cadence + ±20% jitter, server-computed) and triggers at most one `POST /api/crawl` per poll at concurrency 1. It never opens the SQLite file — all persistence goes through web-side routes — and discoveries land in the Discovery Inbox (`/jobs`), never directly in the tracker.

Local (web running):

```bash
npm run worker:crawler
HUNTFLOW_WORKER_DRY_RUN=1 npm run worker:crawler  # log due searches without crawling
```

Detached alongside the stack (source build or GHCR pull file):

```bash
docker compose --profile worker up -d worker
docker compose -f docker-compose.images.yml --profile worker up -d worker
```

Tuning (see `.env.example`): `HUNTFLOW_WORKER_POLL_SECONDS` (15–3600, default 60), `HUNTFLOW_WORKER_CONCURRENCY` (1–4, default 1), `HUNTFLOW_WORKER_LIMIT` (1–200, default 50). The worker requires the web container healthy (`depends_on: web healthy`) and the sidecar for actual crawls (`--profile agent`); when the sidecar is offline it logs and retries on the next poll.
## Build in GitHub Actions and pull locally

The repository workflow `.github/workflows/container-images.yml` builds both images on a hosted GitHub runner. It publishes a stable `main` tag and an immutable commit-SHA tag to GitHub Container Registry (GHCR). The workflow does not require Docker Desktop on the developer machine.

Trigger and monitor the build with the GitHub CLI after the source has been pushed to `main`:

```bash
gh workflow run container-images.yml --ref main
gh run list --workflow container-images.yml --limit 3
gh run watch <run-id> --exit-status
```

For private GHCR packages, authenticate Docker with a GitHub token that has `read:packages`:

```bash
echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u arfaouiahmed1 --password-stdin
docker compose -f docker-compose.images.yml --profile agent pull
docker compose -f docker-compose.images.yml --profile agent up -d
docker compose -f docker-compose.images.yml --profile agent ps
```

The pull-based file keeps the same loopback-only ports and named volumes as the source build. `huntflow-data` remains the SQLite/application volume and `huntflow-agent-runs` stores sidecar artifacts.

`ghcr.io` is the selected registry because this project already uses GitHub Actions and GitHub identity. Docker Hub would require separate `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets.

The image registry is not a hosted runtime. To run HUNTFLOW on a cloud host, use a provider with persistent storage for SQLite and sufficient memory for the Playwright sidecar; pull the same GHCR tags there.

The agent port is also bound to loopback. Agent screenshots remain in the named run volume unless Cloudinary is deliberately configured.
## Persistence

| Volume | Contents |
| --- | --- |
| `huntflow-data` | SQLite database, uploaded vault files, and application runtime data |
| `huntflow-agent-runs` | Optional Scrapling run artifacts and screenshots |

`docker compose down` preserves named volumes. `docker compose down -v` deletes them and therefore removes persisted local application data; use it only when that loss is intended.

## Environment variables

Copy `.env.example` and set only the providers in use. Do not commit `.env`.

- `HUNTFLOW_AGENT_TOKEN` authenticates web-to-agent requests.
- `HUNTFLOW_CRAWL_CONCURRENCY` limits optional agent concurrency.
- `HUNTFLOW_CLI_TIMEOUT_MS` sets the default hard timeout in milliseconds for CLI subscription providers (default `120000`, clamped to `1000`–`600000`).
- Provider API keys enable their corresponding LLM or embedding routes.
- Cloudinary variables opt agent screenshots into external storage.

Application-level provider settings may also be stored through the UI. Those local secrets are not encrypted at rest in the current product.

## CLI subscription providers (optional)

HUNTFLOW can route model calls through the unmodified official vendor CLIs (`claude`, `codex`, `agy`, `opencode`) configured as `Coding CLI (subscription)` entries in **Settings → Agents**.

- **Host mode:** Run Next.js directly on your machine. Each CLI keeps and uses its own existing login; HUNTFLOW never reads, copies, parses, or forwards credential files.
- **Container mode:** Log in once inside the web container with each CLI's own login command, storing the CLI's config directory in its own named Docker volume so logins persist across restarts. **Never copy a host login into a container.** Codex refresh tokens rotate, so two environments sharing one `auth.json` log each other out.
- **Terms:** Anthropic's terms forbid using subscription tokens outside its own tools, which is why HUNTFLOW only spawns the official unmodified CLI and never calls vendor APIs with subscription tokens.
- **Runtime guardrails:** Each call runs with `shell: false`, an allowlisted binary resolved from `PATH`, a fixed argument list with the prompt sent on `stdin`, a fresh empty temporary working directory, a stripped environment (`PATH`, `HOME`, `LANG`, `TERM`, plus that CLI's own config directory variables), a hard timeout killing the process group, capped output (2 MB per stream), and a concurrency limit of 2 per CLI.
- **Cost ledger:** CLI calls run on a subscription, not per-token billing, so cost is unknown (`null`) rather than estimated. Because `usage_log.cost_est` is `NOT NULL`, rows store `0`.
- **Flag verification:** flags were checked against each CLI's `--help` on 2026-12-19: `claude` 2.1.353 (including a real call and `claude auth status`), `codex` 0.179.0, `agy` 1.6.1, `opencode` v2.6.4. Prompt delivery on stdin for `agy` and `opencode` has not been confirmed with a live model call. `claude` runs with its tools, global settings, MCP servers and slash commands switched off, so a call costs a few thousand tokens instead of loading your whole personal setup; `--bare` is not used because it skips the subscription login.

## Health checks

The web container calls `/api/health`, which performs a lightweight SQLite query. The optional agent exposes its own `/health` endpoint.

A passing health check confirms that the process and database respond. It does not validate every configured external provider.

## Public deployment warning

Do not expose the current container directly to the internet. A hosted mode needs, at minimum:

- authenticated sessions and authorization on every data/action route;
- encrypted secret storage and rotation;
- CSRF and abuse controls;
- rate, concurrency, and resource limits;
- hardened OAuth token verification;
- isolated LaTeX and document-processing workloads;
- tenant-specific storage and deletion guarantees;
- TLS termination, backups, observability, and incident procedures.

Changing the port binding from loopback is a security decision, not a deployment convenience.

## Troubleshooting

- **PDF compilation fails:** inspect container logs and confirm the selected template only uses installed LaTeX packages.
- **Data disappears after recreation:** verify the `huntflow-data` volume is mounted and was not removed with `-v`.
- **Agent is unavailable:** start with `--profile agent`, confirm the shared token matches, and inspect the agent health check.
- **A provider is unavailable:** confirm its key and model settings; the vault can fall back to local embeddings, but chat workflows still require a compatible configured model.

