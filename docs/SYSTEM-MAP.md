# System map and design rules

[ARCHITECTURE.md](ARCHITECTURE.md) describes what HUNTFLOW is. This page says how the parts must fit together, which rules keep them that way, and where the design is heading. Each rule is marked **today** (true in the code now) or **target** (agreed direction, not built yet). Findings behind the targets are in [audits/](audits/README.md).

## 1. Layers and the one allowed direction

```mermaid
flowchart TD
  subgraph Browser
    P["Pages and components<br/>src/app/(app), src/components"] --> C["Context hooks<br/>src/context"]
  end
  C -->|"fetch /api/*"| G["Request guard<br/>src/proxy.ts"]
  G --> R["Route handlers<br/>src/app/api<br/>validate with zod"]
  R --> D["Domain libraries<br/>src/lib, src/agents"]
  D --> DB[("SQLite repos<br/>src/lib/db")]
  D --> L["LLM router<br/>src/lib/llm"]
  D --> A["agentClient.ts"]
  L --> HTTP["Provider HTTP APIs"]
  L -.->|"target"| CLI["Official coding CLIs<br/>claude, codex, agy, opencode"]
  A -->|"HTTP + token"| S["Scraper sidecar<br/>scrapling-agent/"]
```

| Rule | Status |
|---|---|
| Pages and components talk to the server only through context hooks, which call `/api/*`. | today |
| Every `/api/*` request passes the guard: loopback Host only, no cross-site writes. | today |
| Routes validate request bodies (zod, `src/lib/validation`) and return 400 with the failing field. Data routes do; the remaining routes are target. | partly |
| Only `src/lib/db` runs SQL. Everything else uses the repos from its `index.ts`. | today |
| Only `src/lib/llm` calls a model. Agents and routes go through the router, so circuit breaking, routing and the usage ledger apply everywhere. | today, streaming fixed in #33 |
| Only `src/lib/agentClient.ts` talks to the sidecar. | today after #34 |
| `src/lib` and `src/agents` never import from `src/app`. No violations today; an ESLint `no-restricted-imports` rule should keep it that way. | today, rule is target |
| Secrets are masked on every read and never overwritten by a masked value on write. One shared write path. | today after #35 |
| Anything an agent does in the outside world (apply, send mail) needs a server-checked human approval, not only a button. | today after #36 |

## 2. Two ways to run it

```mermaid
flowchart LR
  subgraph Host mode - simplest
    H1["Next.js on your machine"] --- H2["claude, codex, agy<br/>use your existing logins"]
    H1 -->|"127.0.0.1:8001"| H3["Sidecar in Docker"]
  end
  subgraph Container mode - isolated
    C1["web container"] --- C2["each CLI logged in once<br/>inside its own named volume"]
    C1 --> C3["agent container"]
  end
```

- Both modes use the same code. The only differences are where the CLI binaries run and where their login files live.
- **Never copy a host login into a container.** Codex refresh tokens rotate, so two places sharing one `auth.json` log each other out. Each container logs in for itself.
- Ports bind to `127.0.0.1` only. The app has no accounts and must not face the internet.

## 3. Target: subscription providers (official CLIs only)

Add `ProviderKind: "cli"` to the LLM router. A CLI provider is a catalog entry, like an HTTP provider, so routing, fallback, the circuit breaker and the ledger need no special cases.

```mermaid
sequenceDiagram
  participant Agent
  participant Router as LLM router
  participant CLI as CLI provider
  participant Bin as claude / codex / agy
  Agent->>Router: callLLM(system, user)
  Router->>CLI: next provider in chain
  CLI->>Bin: spawn, prompt on stdin, fixed flags
  Bin-->>CLI: JSON output, exit code
  CLI-->>Router: text, tokens if reported, or a typed error
  Router-->>Agent: result with real provider and model
```

Contract for the spawn (non-negotiable):
- binary from a fixed allowlist, absolute path, no shell;
- argument list fixed in code, never built from user text; the prompt goes on stdin;
- empty working directory, tools off, stripped environment;
- hard timeout with process-group kill and an output size cap;
- errors redacted; a missing or logged-out CLI is reported as that, not as a model failure.

Only the unmodified vendor CLIs are used. Extracting subscription tokens to call vendor APIs directly is out: Anthropic's terms forbid it and it has led to account blocks. Cost for these providers is unknown, not zero, in the ledger.

## 4. Target: one place for settings

Today settings live in four places (code defaults, env, SQLite rows, browser storage) with inconsistent precedence. Target, without rewriting the page:

1. `src/lib/config/schema.ts`: one entry per setting with type, default, env name, `secret`, `restartRequired`.
2. `src/lib/config/resolve.ts`: one `getConfig(key)`; precedence database, then env, then default; paired credentials resolve together.
3. Masking, validation, export and the Settings page read the schema instead of keeping their own key lists.
4. The page splits per tab under `src/components/settings/`.

## 5. Target: runs you can trace

- `usage_log` gains `run_id` and `thread_id`; every agent writes `agent_run_history`, including errors and interrupted runs.
- The sidecar logs one JSON line per crawl step with `run_id`, `source_id`, `status`, `duration_ms`.
- One page lists recent runs with their steps and cost, so a bad result can be traced to the prompt, the provider and the sources that produced it.

## 6. Order of work

1. Merge the audit fixes (#33 to #36). **Working baseline:** both containers start, the health checks pass, and the core flow runs end to end.
2. CLI provider, then the Settings screen for it, then the Docker setup for logins.
3. Config schema and resolver, one setting group at a time (Cloudinary, Gmail, LLM).
4. Scraper reliability: rate limiter, LinkedIn cleanup, structured logs.
5. Run tracing and the prompt registry.
