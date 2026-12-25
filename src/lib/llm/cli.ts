import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LLMError } from "./client";
import { isCliProviderId, type CliProviderId } from "./providers";

export const CLI_MODEL_RE = /^[A-Za-z0-9._:/-]{1,80}$/;
export const DEFAULT_CLI_TIMEOUT_MS = 120_000;
export const MIN_CLI_TIMEOUT_MS = 1_000;
export const MAX_CLI_TIMEOUT_MS = 600_000;
export const CLI_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
export const CLI_CONCURRENCY_LIMIT = 2;

const KILL_GRACE_MS = 1_000;
const MAX_ERROR_LEN = 240;
const BASE_ENV_KEYS = ["PATH", "HOME", "LANG", "TERM"] as const;

const NOT_LOGGED_IN_RE =
  /\bnot logged in\b|\bnot authenticated\b|\bunauthenticated\b|\blogin required\b|\bsign in required\b|\bno active session\b|\bauthentication required\b|\bplease (?:run\b[^.\n]{0,30}\blogin|sign in|log in)\b|\binvalid api key\b|\bmissing credentials\b/i;

export interface CliUsage {
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface CliCallResult {
  text: string;
  usage: CliUsage | null;
}

export interface CliCallOptions {
  model?: string;
  timeoutMs?: number;
}

interface CliSpec {
  readonly binary: CliProviderId;
  readonly envKeys: readonly string[];
  buildArgs(model?: string): string[];
}

/**
 * Fixed allowlist of unmodified vendor CLIs. User input never selects a binary
 * path, shell command, or arbitrary flag — only an optional validated model id.
 */
const CLI_SPECS: Record<CliProviderId, CliSpec> = {
  // Verified against `claude --help` and real calls (2026-12-19).
  // --tools "" disables every built-in tool; --setting-sources "" with --strict-mcp-config and
  // --disable-slash-commands keeps the user's global rules, plugins, hooks and MCP servers out of the
  // call (a one-word prompt cost ~2.7k input tokens with them off). Do NOT add --bare: it skips the
  // subscription login ("Not logged in"). Output JSON has { result, is_error, usage }.
  claude: {
    binary: "claude",
    envKeys: ["CLAUDE_CONFIG_DIR"],
    buildArgs(model?: string) {
      const args = [
        "-p",
        "--output-format",
        "json",
        "--tools",
        "",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
      ];
      if (model) args.push("--model", model);
      return args;
    },
  },
  // Verified against `codex exec --help` (codex-cli 0.179.0).
  // codex has no flag to disable all read-only tools completely; --sandbox read-only and
  // --no-subagents block writes/subagents, and execution happens in an empty temp cwd.
  // Trailing `-` explicitly reads the prompt from stdin.
  codex: {
    binary: "codex",
    envKeys: ["CODEX_HOME"],
    buildArgs(model?: string) {
      const args = [
        "exec",
        "--json",
        "--sandbox",
        "read-only",
        "--no-subagents",
        "--skip-git-repo-check",
        "--ephemeral",
        "--color",
        "never",
      ];
      if (model) args.push("-m", model);
      args.push("-");
      return args;
    },
  },
  // Flags verified against `agy --help` (1.6.1); stdin prompt delivery in print mode
  // could not be verified without running a live model call.
  // agy has no flag to disable all tools; --sandbox, --mode plan, and --disable-slash-commands
  // restrict execution, and --no-server avoids attaching to a shared user session server.
  agy: {
    binary: "agy",
    envKeys: ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"],
    buildArgs(model?: string) {
      const args = [
        "-p",
        "--output-format",
        "json",
        "--disable-slash-commands",
        "--no-server",
        "--sandbox",
        "--mode",
        "plan",
      ];
      if (model) args.push("--model", model);
      return args;
    },
  },
  // Flags verified against `opencode run --help` (v2.6.4); stdin prompt delivery
  // could not be verified without running a live model call.
  // opencode run has no flag to disable tools; do NOT pass --auto.
  // --archived keeps scripted runs out of session lists; --standalone avoids the background server.
  opencode: {
    binary: "opencode",
    envKeys: ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"],
    buildArgs(model?: string) {
      const args = ["run", "--format", "json", "--archived", "--standalone"];
      if (model) args.push("--model", model);
      return args;
    },
  },
};

function readEnv(name: string): string | undefined {
  return process.env[name];
}

export function assertCliProviderId(id: string | undefined): CliProviderId {
  if (!isCliProviderId(id) || !Object.hasOwn(CLI_SPECS, id)) {
    throw new LLMError(`Unsupported CLI provider "${id ?? ""}"`, id, "UNKNOWN_PROVIDER");
  }
  return id;
}

export function validateCliModel(model: string | undefined, cliId: CliProviderId): string | undefined {
  if (model === undefined || model === "") return undefined;
  // Reject leading `-` so a model id cannot be interpreted as a CLI flag.
  if (!CLI_MODEL_RE.test(model) || model.startsWith("-")) {
    throw new LLMError(`Invalid model id for ${cliId}`, cliId, "CLI_FAILED");
  }
  return model;
}

function clampTimeout(ms: number): number {
  return Math.min(MAX_CLI_TIMEOUT_MS, Math.max(MIN_CLI_TIMEOUT_MS, Math.round(ms)));
}

export function resolveCliTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === "number" && Number.isFinite(overrideMs) && overrideMs > 0) {
    return clampTimeout(overrideMs);
  }
  const rawEnv = readEnv("HUNTFLOW_CLI_TIMEOUT_MS");
  if (rawEnv) {
    const parsed = Number(rawEnv);
    if (Number.isFinite(parsed) && parsed > 0) return clampTimeout(parsed);
  }
  return DEFAULT_CLI_TIMEOUT_MS;
}

export function buildCliEnv(cliId: CliProviderId): Record<string, string> {
  const spec = CLI_SPECS[cliId];
  const env: Record<string, string> = {};
  for (const key of [...BASE_ENV_KEYS, ...spec.envKeys]) {
    const value = readEnv(key);
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export function isNotLoggedInMessage(text: string): boolean {
  return NOT_LOGGED_IN_RE.test(text);
}

export function redactCliError(raw: string, tempDir?: string): string {
  let cleaned = raw;
  if (tempDir) cleaned = cleaned.split(tempDir).join("<cwd>");
  cleaned = cleaned
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(/(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*["']?[^\s"',}]+/gi, "$1=[REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length > MAX_ERROR_LEN) {
    return `${cleaned.slice(0, MAX_ERROR_LEN - 1)}…`;
  }
  return cleaned;
}

const binaryCache = new Map<string, string | null>();

export function clearCliBinaryCache(): void {
  binaryCache.clear();
}

export async function resolveCliBinary(
  cliId: CliProviderId,
  options: { refresh?: boolean } = {},
): Promise<string | null> {
  const spec = CLI_SPECS[cliId];
  const pathValue = readEnv("PATH") ?? "";
  const cacheKey = `${cliId}\0${pathValue}`;
  if (!options.refresh && binaryCache.has(cacheKey)) {
    return binaryCache.get(cacheKey) ?? null;
  }
  const dirs = pathValue.split(path.delimiter).filter((dir) => dir.length > 0 && path.isAbsolute(dir));
  for (const dir of dirs) {
    const candidate = path.join(dir, spec.binary);
    try {
      await fs.promises.access(candidate, fs.constants.X_OK);
      const stat = await fs.promises.stat(candidate);
      if (!stat.isFile()) continue;
      binaryCache.set(cacheKey, candidate);
      return candidate;
    } catch {
      /* keep searching PATH */
    }
  }
  binaryCache.set(cacheKey, null);
  return null;
}

function killProcessGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      /* process already exited */
    }
  }
}

export interface SafeExecResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  tempDir: string;
}

export interface SafeExecOptions {
  cliId: CliProviderId;
  binaryPath: string;
  args: string[];
  stdin?: string;
  timeoutMs: number;
  maxOutputBytes: number;
}

/**
 * Shared spawn guard for both model calls and health probes: no shell, empty temp cwd
 * cleaned up afterwards, env whitelist, detached process group kill on timeout or cap.
 */
export async function runSafeCliProcess(opts: SafeExecOptions): Promise<SafeExecResult> {
  const { cliId, binaryPath, args, stdin, timeoutMs, maxOutputBytes } = opts;
  const spec = CLI_SPECS[cliId];
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "huntflow-cli-"));
  const env = buildCliEnv(cliId);

  try {
    return await new Promise<SafeExecResult>((resolve, reject) => {
      let settled = false;
      let timedOut = false;
      let outputTooLarge: "stdout" | "stderr" | null = null;
      let stdoutBytes = 0;
      let stderrBytes = 0;
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let killTimer: ReturnType<typeof setTimeout> | undefined;

      let child;
      try {
        child = spawn(binaryPath, args, {
          cwd: tempDir,
          env: env as NodeJS.ProcessEnv,
          shell: false,
          detached: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        const errno = (err as NodeJS.ErrnoException)?.code;
        if (errno === "ENOENT") {
          reject(new LLMError(`${spec.binary} CLI is not installed`, cliId, "CLI_NOT_INSTALLED"));
          return;
        }
        const detail = redactCliError(err instanceof Error ? err.message : String(err), tempDir);
        reject(new LLMError(`${spec.binary} failed to start${detail ? `: ${detail}` : ""}`, cliId, "CLI_FAILED"));
        return;
      }

      const cleanupTimers = () => {
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
      };

      const terminateGroup = () => {
        killProcessGroup(child.pid, "SIGTERM");
        if (!killTimer) {
          killTimer = setTimeout(() => {
            killProcessGroup(child.pid, "SIGKILL");
          }, KILL_GRACE_MS);
          killTimer.unref?.();
        }
      };

      const timeoutTimer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        terminateGroup();
      }, timeoutMs);

      const finishError = (err: LLMError) => {
        if (settled) return;
        settled = true;
        cleanupTimers();
        reject(err);
      };

      const appendChunk = (target: "stdout" | "stderr", chunk: Buffer | string) => {
        if (outputTooLarge) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (target === "stdout") {
          stdoutBytes += buf.length;
          if (stdoutBytes > maxOutputBytes) {
            outputTooLarge = "stdout";
            terminateGroup();
            return;
          }
          stdoutChunks.push(buf);
        } else {
          stderrBytes += buf.length;
          if (stderrBytes > maxOutputBytes) {
            outputTooLarge = "stderr";
            terminateGroup();
            return;
          }
          stderrChunks.push(buf);
        }
      };

      child.stdout?.on("data", (chunk: Buffer | string) => appendChunk("stdout", chunk));
      child.stderr?.on("data", (chunk: Buffer | string) => appendChunk("stderr", chunk));

      child.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") {
          finishError(new LLMError(`${spec.binary} CLI is not installed`, cliId, "CLI_NOT_INSTALLED"));
          return;
        }
        const detail = redactCliError(err.message, tempDir);
        finishError(new LLMError(`${spec.binary} failed to run${detail ? `: ${detail}` : ""}`, cliId, "CLI_FAILED"));
      });

      child.on("close", (exitCode: number | null, signal: NodeJS.Signals | null) => {
        if (settled) return;
        settled = true;
        cleanupTimers();

        if (timedOut) {
          reject(new LLMError(`${spec.binary} timed out after ${Math.round(timeoutMs / 1000)}s`, cliId, "CLI_TIMEOUT"));
          return;
        }
        if (outputTooLarge) {
          reject(
            new LLMError(
              `${spec.binary} ${outputTooLarge} exceeded ${maxOutputBytes} bytes`,
              cliId,
              "CLI_OUTPUT_TOO_LARGE",
            ),
          );
          return;
        }

        resolve({
          exitCode,
          signal,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          tempDir,
        });
      });

      if (child.stdin) {
        // Ignore EPIPE when the child exits before reading stdin; `close` reports the real error.
        child.stdin.on("error", () => undefined);
        if (stdin !== undefined) {
          child.stdin.end(stdin, "utf8");
        } else {
          child.stdin.end();
        }
      }
    });
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

interface SemaphoreState {
  active: number;
  queue: Array<() => void>;
}

const semaphores = new Map<CliProviderId, SemaphoreState>();

function acquireCliSlot(cliId: CliProviderId): Promise<() => void> {
  let state = semaphores.get(cliId);
  if (!state) {
    state = { active: 0, queue: [] };
    semaphores.set(cliId, state);
  }

  const release = () => {
    const current = semaphores.get(cliId);
    if (!current) return;
    const next = current.queue.shift();
    if (next) {
      next();
    } else {
      current.active = Math.max(0, current.active - 1);
    }
  };

  if (state.active < CLI_CONCURRENCY_LIMIT) {
    state.active += 1;
    return Promise.resolve(release);
  }

  return new Promise<() => void>((resolve) => {
    state!.queue.push(() => resolve(release));
  });
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function extractUsage(raw: unknown): CliUsage | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const promptTokens =
    asTokenCount(obj.input_tokens) ??
    asTokenCount(obj.prompt_tokens) ??
    asTokenCount(obj.promptTokens) ??
    asTokenCount(obj.input);
  const completionTokens =
    asTokenCount(obj.output_tokens) ??
    asTokenCount(obj.completion_tokens) ??
    asTokenCount(obj.completionTokens) ??
    asTokenCount(obj.output);
  if (promptTokens === null && completionTokens === null) return null;
  return { promptTokens, completionTokens };
}

function extractContentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        const obj = asObject(part);
        return typeof obj?.text === "string" ? obj.text : "";
      })
      .join("");
  }
  return "";
}

function classifyCliErrorText(cliId: CliProviderId, message: string): LLMError {
  const detail = redactCliError(message);
  if (isNotLoggedInMessage(message)) {
    return new LLMError(
      `${cliId} CLI is not logged in${detail ? `: ${detail}` : ""}`,
      cliId,
      "CLI_NOT_LOGGED_IN",
    );
  }
  return new LLMError(
    `${cliId} CLI failed${detail ? `: ${detail}` : ""}`,
    cliId,
    "CLI_FAILED",
  );
}

/**
 * Parse raw JSON/JSONL stdout from a supported CLI into `{ text, usage }`.
 * Token counts are populated only when reported by the CLI; never estimated.
 */
export function parseCliOutput(cliId: CliProviderId, stdout: string): CliCallResult {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new LLMError(`${cliId} returned empty output`, cliId, "CLI_FAILED");
  }

  if (cliId === "claude") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new LLMError("claude returned unparsable JSON output", cliId, "CLI_PARSE_ERROR");
    }
    const obj = asObject(parsed);
    if (!obj) {
      throw new LLMError("claude returned unexpected JSON shape", cliId, "CLI_PARSE_ERROR");
    }
    const text =
      typeof obj.result === "string"
        ? obj.result
        : typeof obj.text === "string"
          ? obj.text
          : "";
    if (obj.is_error === true) {
      throw classifyCliErrorText(cliId, text || "CLI reported an error");
    }
    if (!text.trim()) {
      throw new LLMError("claude JSON output contained no reply text", cliId, "CLI_PARSE_ERROR");
    }
    return { text, usage: extractUsage(obj.usage) };
  }

  if (cliId === "codex") {
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    let parsedAny = false;
    let lastText = "";
    let usage: CliUsage | null = null;
    let eventError = "";

    for (const line of lines) {
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      const obj = asObject(event);
      if (!obj) continue;
      parsedAny = true;

      if (obj.type === "item.completed") {
        const item = asObject(obj.item);
        if (item && (item.type === "agent_message" || item.type === "message")) {
          const text = extractContentText(item.text ?? item.content);
          if (text.trim()) lastText = text;
        }
      } else if (obj.type === "agent_message") {
        const text = extractContentText(obj.text ?? obj.content);
        if (text.trim()) lastText = text;
      } else if (obj.type === "message" && obj.role === "assistant") {
        const text = extractContentText(obj.content ?? obj.text);
        if (text.trim()) lastText = text;
      } else if (obj.type === "turn.completed") {
        usage = extractUsage(obj.usage) ?? usage;
      } else if (obj.type === "error" || obj.type === "turn.failed") {
        const errObj = asObject(obj.error);
        const msg =
          typeof obj.message === "string"
            ? obj.message
            : typeof errObj?.message === "string"
              ? errObj.message
              : "";
        if (msg) eventError = msg;
      }
    }

    if (!parsedAny) {
      throw new LLMError("codex returned unparsable JSONL output", cliId, "CLI_PARSE_ERROR");
    }
    if (!lastText.trim()) {
      if (eventError) throw classifyCliErrorText(cliId, eventError);
      throw new LLMError("codex JSONL output contained no agent message", cliId, "CLI_PARSE_ERROR");
    }
    return { text: lastText, usage };
  }

  if (cliId === "agy") {
    // Exact JSON output shape could not be verified without running a live model call.
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new LLMError("agy returned unparsable JSON output", cliId, "CLI_PARSE_ERROR");
    }
    const obj = asObject(parsed);
    if (!obj) {
      throw new LLMError("agy returned unexpected JSON shape", cliId, "CLI_PARSE_ERROR");
    }
    const text =
      [obj.result, obj.response, obj.text, obj.content].find(
        (candidate): candidate is string => typeof candidate === "string" && candidate.trim().length > 0,
      ) ?? "";
    if (obj.is_error === true) {
      throw classifyCliErrorText(cliId, text || "CLI reported an error");
    }
    if (!text) {
      throw new LLMError("agy JSON output contained no reply text", cliId, "CLI_PARSE_ERROR");
    }
    return { text, usage: extractUsage(obj.usage) };
  }

  // opencode: exact v2.6.4 JSON output shape could not be verified without running a live model call.
  // Accept either a single JSON object or JSONL events (`type: "text"` / `type: "step_finish"`).
  let single: unknown = undefined;
  try {
    single = JSON.parse(trimmed);
  } catch {
    single = undefined;
  }
  const singleObj = asObject(single);
  if (singleObj) {
    if (singleObj.is_error === true || singleObj.type === "error") {
      const errObj = asObject(singleObj.error);
      const msg =
        typeof singleObj.message === "string"
          ? singleObj.message
          : typeof errObj?.message === "string"
            ? errObj.message
            : typeof singleObj.text === "string"
              ? singleObj.text
              : "CLI reported an error";
      throw classifyCliErrorText(cliId, msg);
    }
    const direct =
      [singleObj.result, singleObj.response, singleObj.text, singleObj.content].find(
        (candidate): candidate is string => typeof candidate === "string" && candidate.trim().length > 0,
      ) ?? extractContentText(singleObj.parts);
    if (direct.trim()) {
      const partObj = asObject(singleObj.part);
      return {
        text: direct,
        usage: extractUsage(singleObj.usage ?? singleObj.tokens ?? partObj?.tokens),
      };
    }
    throw new LLMError("opencode JSON output contained no reply text", cliId, "CLI_PARSE_ERROR");
  }

  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let parsedAny = false;
  let textBuffer = "";
  let usage: CliUsage | null = null;
  let eventError = "";

  for (const line of lines) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const obj = asObject(event);
    if (!obj) continue;
    parsedAny = true;

    const part = asObject(obj.part);
    if (obj.type === "text") {
      const chunk = typeof part?.text === "string" ? part.text : typeof obj.text === "string" ? obj.text : "";
      textBuffer += chunk;
    } else if (obj.type === "step_finish") {
      usage = extractUsage(part?.tokens ?? obj.usage ?? obj.tokens) ?? usage;
    } else if (obj.type === "error") {
      const errObj = asObject(obj.error);
      const msg =
        typeof obj.message === "string"
          ? obj.message
          : typeof errObj?.message === "string"
            ? errObj.message
            : "";
      if (msg) eventError = msg;
    }
  }

  if (!parsedAny) {
    throw new LLMError("opencode returned unparsable JSON output", cliId, "CLI_PARSE_ERROR");
  }
  if (!textBuffer.trim()) {
    if (eventError) throw classifyCliErrorText(cliId, eventError);
    throw new LLMError("opencode JSON output contained no reply text", cliId, "CLI_PARSE_ERROR");
  }
  return { text: textBuffer, usage };
}

function formatCliPrompt(system: string, user: string): string {
  const sys = system.trim();
  return sys ? `${sys}\n\n${user}` : user;
}

export async function callCliProvider(
  rawCliId: string | undefined,
  system: string,
  user: string,
  options: CliCallOptions = {},
): Promise<CliCallResult> {
  const cliId = assertCliProviderId(rawCliId);
  const model = validateCliModel(options.model, cliId);
  const spec = CLI_SPECS[cliId];
  const binaryPath = await resolveCliBinary(cliId);
  if (!binaryPath) {
    throw new LLMError(`${spec.binary} CLI is not installed`, cliId, "CLI_NOT_INSTALLED");
  }

  const timeoutMs = resolveCliTimeoutMs(options.timeoutMs);
  const args = spec.buildArgs(model);
  const prompt = formatCliPrompt(system, user);
  const release = await acquireCliSlot(cliId);

  try {
    const res = await runSafeCliProcess({
      cliId,
      binaryPath,
      args,
      stdin: prompt,
      timeoutMs,
      maxOutputBytes: CLI_MAX_OUTPUT_BYTES,
    });

    if (res.exitCode !== 0) {
      const combined = `${res.stderr}\n${res.stdout}`;
      if (isNotLoggedInMessage(combined)) {
        const detail = redactCliError(res.stderr || res.stdout, res.tempDir);
        throw new LLMError(
          `${spec.binary} CLI is not logged in${detail ? `: ${detail}` : ""}`,
          cliId,
          "CLI_NOT_LOGGED_IN",
        );
      }
      const detail = redactCliError(res.stderr || res.stdout, res.tempDir);
      const exitLabel = res.exitCode !== null ? `exit code ${res.exitCode}` : `signal ${res.signal ?? "unknown"}`;
      throw new LLMError(
        `${spec.binary} failed (${exitLabel})${detail ? `: ${detail}` : ""}`,
        cliId,
        "CLI_FAILED",
      );
    }

    return parseCliOutput(cliId, res.stdout);
  } finally {
    release();
  }
}
