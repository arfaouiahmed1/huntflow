# Environment & Configuration Guide

HUNTFLOW uses a canonical `.env.example` file located at the repository root.

## Setup

```bash
# Copy template to active environment file
cp .env.example .env

# Verify environment configuration integrity
npm run check:env
npm run doctor
```

## Variable Reference

### Core Storage & Database
- `HUNTFLOW_DATA_DIR`: Directory where SQLite files and evidence chunks are stored (default: `data`).
- `HUNTFLOW_DB_PATH`: Specific path override for the SQLite database (default: `data/huntflow.db`).
- `HUNTFLOW_SEED_FILE`: Optional JSON file of jobs loaded once into an empty database (default: `seed-jobs.json` in the data directory; kept out of git).

### Python Sidecar & Crawler
- `SCRAPLING_AGENT_URL`: URL where the Python FastAPI sidecar runs (default: `http://127.0.0.1:8001`).
- `HUNTFLOW_AGENT_TOKEN`: Shared secret token for sidecar endpoints. Sent as `X-Huntflow-Token`.
- `HUNTFLOW_CRAWL_CONCURRENCY`: Concurrency limit for background crawl tasks (1-16, default: 1).

### Continuous Crawler Worker (Opt-In)
- `HUNTFLOW_WEB_URL`: Base URL the worker polls for due saved searches (default: `http://127.0.0.1:3000`).
- `HUNTFLOW_WORKER_POLL_SECONDS`: Seconds between due-schedule polls (clamped 15-3600, default: `60`).
- `HUNTFLOW_WORKER_CONCURRENCY`: Crawl concurrency per triggered run (clamped 1-4, default: `1`).
- `HUNTFLOW_WORKER_LIMIT`: Max roles accepted per triggered crawl (clamped 1-200, default: `50`).
- `HUNTFLOW_WORKER_DRY_RUN`: Set to `1` to log due searches without triggering crawls (default: off).
Worker discoveries land in the Discovery Inbox (`/jobs`); nothing is written directly to the tracker.

### Optional Crawler API Keys
- `THEMUSE_API_KEY`: API key for The Muse developer API.
- `ADZUNA_APP_ID` & `ADZUNA_APP_KEY`: Application ID and key for Adzuna jobs API.
- `JOOBLE_API_KEY`: Developer key for Jooble search API.
- `FINDWORK_API_KEY`: Authorization token for Findwork.dev API.
- `USAJOBS_AUTH_KEY` & `USAJOBS_USER_AGENT`: Authorization key and contact email for USAJobs API.

### LLM Providers
- `OPENROUTER_API_KEY` & `OPENROUTER_MODEL`: OpenRouter gateway.
- `GEMINI_API_KEY` & `GEMINI_MODEL`: Google Gemini API.
- `ANTHROPIC_API_KEY` & `ANTHROPIC_MODEL`: Anthropic Claude API.
- `OPENAI_API_KEY` & `OPENAI_MODEL`: OpenAI API.
- `GROQ_API_KEY` & `GROQ_MODEL`: Groq fast inference API.
- `DEEPSEEK_API_KEY` & `DEEPSEEK_MODEL`: DeepSeek API.
- Ollama needs no variables: pick it in Settings (default `http://127.0.0.1:11434`).
- `HUNTFLOW_ALLOW_BROWSER_SUBMIT`, `HUNTFLOW_UPLOAD_SCREENSHOTS`: opt-ins (`1`) for auto-apply submit and screenshot upload.
- `HUNTFLOW_ALLOWED_INTERNAL_HOSTS`: internal hostnames the web app accepts with a valid agent token (Docker).

### Gmail OAuth & Notifications
- `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET`: OAuth credentials for Gmail integration.
- `GOOGLE_REDIRECT_URI`: OAuth callback URI (default: `http://localhost:3000/api/auth/gmail/callback`).

### Image Storage & Tracing
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Cloudinary CDN for screenshots. If left unset, screenshots are stored locally in `.agent_runs/`.
- `LANGCHAIN_TRACING_V2`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`: LangSmith tracing.
