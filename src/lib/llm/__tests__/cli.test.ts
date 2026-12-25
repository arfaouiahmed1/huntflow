import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settingsRepo, usageRepo } from "@/lib/db";

const spawnMock = vi.hoisted(() => vi.fn());
// Mocked so that no test ever runs a real taskkill against a made-up pid.
const execFileMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: spawnMock,
  execFile: execFileMock,
}));

import {
  CLI_MAX_OUTPUT_BYTES,
  callCliProvider,
  clearCliBinaryCache,
  parseCliOutput,
  redactCliError,
} from "../cli";
import { estimateCost } from "../costs";
import { CLI_PROVIDER_IDS, toLLMProvider } from "../providers";
import { callLLM, callLLMJSON, invalidateLLMRouterCache, recordSuccess } from "../router";
import { extractDelta, generateTextStream } from "../stream";

interface MockChild extends EventEmitter {
  pid: number;
  stdout: EventEmitter;
  stderr: EventEmitter;
  stdin: {
    data: string;
    on: (event: string, cb: (...args: unknown[]) => void) => void;
    end: (chunk?: string | Buffer) => void;
  };
}

function createMockChild(pid = 4242): MockChild {
  const child = new EventEmitter() as MockChild;
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = {
    data: "",
    on: () => undefined,
    end: (chunk?: string | Buffer) => {
      if (chunk !== undefined) {
        child.stdin.data += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk;
      }
    },
  };
  return child;
}

function finishChild(child: MockChild, stdout: string, stderr = "", code: number | null = 0) {
  queueMicrotask(() => {
    if (stdout) child.stdout.emit("data", Buffer.from(stdout, "utf8"));
    if (stderr) child.stderr.emit("data", Buffer.from(stderr, "utf8"));
    child.emit("close", code, null);
  });
}

function queueSpawnResult(stdout: string, stderr = "", code: number | null = 0, pid = 4242): MockChild {
  const child = createMockChild(pid);
  spawnMock.mockImplementationOnce(() => {
    finishChild(child, stdout, stderr, code);
    return child;
  });
  return child;
}

/** Windows finds programs by extension. */
const exe = (id: string) => (process.platform === "win32" ? `${id}.exe` : id);

/** Windows has no process groups, so the tree is ended with taskkill instead of signals. */
function expectKilled(killSpy: unknown, pid: number, signal: NodeJS.Signals) {
  if (process.platform === "win32") {
    expect(execFileMock).toHaveBeenCalledWith(
      "taskkill",
      ["/pid", String(pid), "/T", "/F"],
      expect.anything(),
      expect.any(Function),
    );
  } else {
    expect(killSpy).toHaveBeenCalledWith(-pid, signal);
  }
}

let binDir = "";
const originalEnv = { ...process.env };

beforeEach(() => {
  spawnMock.mockReset();
  execFileMock.mockReset();
  clearCliBinaryCache();
  binDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-cli-bin-"));
  for (const id of CLI_PROVIDER_IDS) {
    const file = path.join(binDir, exe(id));
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  process.env.PATH = binDir;
  process.env.HOME = "/home/tester";
  process.env.LANG = "en_US.UTF-8";
  process.env.TERM = "xterm-256color";
  process.env.CLAUDE_CONFIG_DIR = "/cfg/claude";
  process.env.CODEX_HOME = "/cfg/codex";
  process.env.XDG_CONFIG_HOME = "/cfg/xdg";
  process.env.XDG_DATA_HOME = "/data/xdg";
  process.env.OPENAI_API_KEY = "fake-openai-env-value";
  process.env.ANTHROPIC_API_KEY = "fake-anthropic-env-value";
  process.env.HUNTFLOW_AGENT_TOKEN = "agent-secret-token";
  settingsRepo.set("llm_providers", "[]");
  settingsRepo.set("llm_agent_routes", "[]");
  invalidateLLMRouterCache();
  for (const id of CLI_PROVIDER_IDS) recordSuccess(id);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fs.rmSync(binDir, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
  clearCliBinaryCache();
});

describe("CLI allowlist and model validation", () => {
  it("rejects unknown CLI ids and prototype keys", async () => {
    for (const bad of ["bash", "/usr/bin/codex", "", "__proto__", "constructor"]) {
      await expect(callCliProvider(bad, "sys", "usr")).rejects.toMatchObject({
        code: "UNKNOWN_PROVIDER",
      });
    }
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("rejects invalid model ids including leading dashes", async () => {
    for (const bad of ["--sandbox", "-m", "model;rm -rf /", "has space", "x".repeat(81)]) {
      await expect(callCliProvider("codex", "sys", "usr", { model: bad })).rejects.toMatchObject({
        code: "CLI_FAILED",
      });
    }
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("accepts valid model ids as a separate argv item", async () => {
    queueSpawnResult(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "ok" } }));

    await callCliProvider("codex", "sys", "usr", { model: "openai/gpt-5.1:mini-2" });
    const [, args] = spawnMock.mock.calls[0];
    expect(args).toContain("-m");
    expect(args).toContain("openai/gpt-5.1:mini-2");
    expect(args.at(-1)).toBe("-");
  });
});

describe("CLI spawn contract", () => {
  it("uses absolute PATH binary, shell:false, detached:true, stdin prompt, env whitelist, and cleans up temp cwd", async () => {
    // Non-executable file earlier in PATH must be skipped.
    const shadowDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-cli-shadow-"));
    fs.writeFileSync(path.join(shadowDir, "codex"), "nope", { mode: 0o644 });
    // Directory named claude must also be skipped.
    fs.mkdirSync(path.join(shadowDir, exe("claude")));
    process.env.PATH = `${shadowDir}${path.delimiter}${binDir}`;

    const child = queueSpawnResult(
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "hello" } }),
    );

    try {
      const secretPrompt = "UNIQUE_USER_PROMPT_TEXT_9876";
      const secretSystem = "UNIQUE_SYSTEM_TEXT_5432";
      const res = await callCliProvider("codex", secretSystem, secretPrompt);
      expect(res.text).toBe("hello");

      expect(spawnMock).toHaveBeenCalledTimes(1);
      const [binaryPath, args, opts] = spawnMock.mock.calls[0];
      expect(binaryPath).toBe(path.join(binDir, exe("codex")));
      expect(path.isAbsolute(binaryPath)).toBe(true);
      expect(opts.shell).toBe(false);
      expect(opts.detached).toBe(process.platform !== "win32");

      // Prompt goes only on stdin, never in argv.
      expect(args.join(" ")).not.toContain(secretPrompt);
      expect(args.join(" ")).not.toContain(secretSystem);
      expect(child.stdin.data).toContain(secretSystem);
      expect(child.stdin.data).toContain(secretPrompt);

      // Stripped env contains only base keys + CLI's own config dir key.
      // Windows programs also need these to start and to find their sign-in.
      const windowsKeys = ["SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"];
      const windowsEnv = Object.fromEntries(
        windowsKeys.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]),
      );
      expect(opts.env).toEqual({
        ...windowsEnv,
        PATH: process.env.PATH,
        HOME: "/home/tester",
        LANG: "en_US.UTF-8",
        TERM: "xterm-256color",
        CODEX_HOME: "/cfg/codex",
      });
      expect(opts.env.OPENAI_API_KEY).toBeUndefined();
      expect(opts.env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(opts.env.HUNTFLOW_AGENT_TOKEN).toBeUndefined();
      expect(opts.env.CLAUDE_CONFIG_DIR).toBeUndefined();

      // Temp cwd is cleaned up after exit.
      expect(fs.existsSync(opts.cwd)).toBe(false);
    } finally {
      fs.rmSync(shadowDir, { recursive: true, force: true });
    }
  });

  it("passes CLAUDE_CONFIG_DIR only to claude and XDG dirs to opencode/agy", async () => {
    for (const [id, expectedKey, forbiddenKey] of [
      ["claude", "CLAUDE_CONFIG_DIR", "CODEX_HOME"],
      ["agy", "XDG_CONFIG_HOME", "CLAUDE_CONFIG_DIR"],
      ["opencode", "XDG_DATA_HOME", "CODEX_HOME"],
    ] as const) {
      queueSpawnResult(JSON.stringify({ result: "ok" }));
      await callCliProvider(id, "sys", "usr");
      const opts = spawnMock.mock.calls.at(-1)![2];
      expect(opts.env[expectedKey]).toBeDefined();
      expect(opts.env[forbiddenKey]).toBeUndefined();
      expect(opts.env.OPENAI_API_KEY).toBeUndefined();
    }
  });

  it("kills the process group on timeout and cleans up temp cwd", async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const child = createMockChild(7777);
    let onSpawn!: () => void;
    const spawned = new Promise<void>((resolve) => {
      onSpawn = resolve;
    });
    spawnMock.mockImplementationOnce(() => {
      onSpawn();
      return child;
    });

    const promise = callCliProvider("claude", "sys", "usr", { timeoutMs: 2_000 });
    await spawned;
    const cwd = spawnMock.mock.calls[0][2].cwd as string;
    const rejection = expect(promise).rejects.toMatchObject({ code: "CLI_TIMEOUT" });

    await vi.advanceTimersByTimeAsync(2_000);
    expectKilled(killSpy, 7777, "SIGTERM");

    await vi.advanceTimersByTimeAsync(1_000);
    expectKilled(killSpy, 7777, "SIGKILL");

    child.emit("close", null, "SIGKILL");
    await rejection;
    expect(fs.existsSync(cwd)).toBe(false);
  });

  it("kills the process group when stdout or stderr exceeds the output cap", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);

    for (const stream of ["stdout", "stderr"] as const) {
      const child = createMockChild(8888);
      let onSpawn!: () => void;
      const spawned = new Promise<void>((resolve) => {
        onSpawn = resolve;
      });
      spawnMock.mockImplementationOnce(() => {
        onSpawn();
        return child;
      });
      const promise = callCliProvider("agy", "sys", "usr");
      await spawned;
      child[stream].emit("data", Buffer.alloc(CLI_MAX_OUTPUT_BYTES + 1, 0x61));
      child.emit("close", null, "SIGTERM");
      await expect(promise).rejects.toMatchObject({ code: "CLI_OUTPUT_TOO_LARGE" });
      expectKilled(killSpy, 8888, "SIGTERM");
      killSpy.mockClear();
      execFileMock.mockClear();
    }
  });

  it("queues concurrent calls so at most 2 run at once per CLI", async () => {
    const children: MockChild[] = [];
    let active = 0;
    let maxActive = 0;

    spawnMock.mockImplementation(() => {
      const child = createMockChild(9000 + children.length);
      children.push(child);
      active += 1;
      maxActive = Math.max(maxActive, active);
      child.on("close", () => {
        active -= 1;
      });
      return child;
    });

    const calls = [0, 1, 2, 3].map((idx) => callCliProvider("claude", "sys", `u-${idx}`));
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(2));
    expect(maxActive).toBe(2);

    finishChild(children[0], JSON.stringify({ result: "r0" }));
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(3));
    expect(maxActive).toBe(2);

    finishChild(children[1], JSON.stringify({ result: "r1" }));
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(4));
    finishChild(children[2], JSON.stringify({ result: "r2" }));
    finishChild(children[3], JSON.stringify({ result: "r3" }));

    const results = await Promise.all(calls);
    expect(results.map((r) => r.text).sort()).toEqual(["r0", "r1", "r2", "r3"]);
    expect(maxActive).toBe(2);
  });
});

describe("CLI error mapping and redaction", () => {
  it("maps missing binary on PATH to CLI_NOT_INSTALLED", async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-empty-path-"));
    process.env.PATH = emptyDir;
    try {
      await expect(callCliProvider("claude", "sys", "usr")).rejects.toMatchObject({
        code: "CLI_NOT_INSTALLED",
      });
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("maps spawn ENOENT to CLI_NOT_INSTALLED", async () => {
    const child = createMockChild();
    spawnMock.mockImplementationOnce(() => {
      queueMicrotask(() => {
        const err = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
        child.emit("error", err);
      });
      return child;
    });
    await expect(callCliProvider("codex", "sys", "usr")).rejects.toMatchObject({
      code: "CLI_NOT_INSTALLED",
    });
  });

  it("maps auth failures to CLI_NOT_LOGGED_IN and redacts secrets/paths", async () => {
    queueSpawnResult("", "Not logged in. Please run codex login. token=supersecret Bearer abc123", 1);
    await expect(callCliProvider("codex", "sys", "usr")).rejects.toMatchObject({
      code: "CLI_NOT_LOGGED_IN",
    });

    queueSpawnResult("", "Not logged in. sk-1234567890abcdef token=xyz", 1);
    try {
      await callCliProvider("codex", "sys", "usr");
      expect.unreachable("expected CLI_NOT_LOGGED_IN");
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain("sk-1234567890abcdef");
      expect(msg).not.toContain("xyz");
      expect(msg).toContain("[REDACTED]");
    }
  });

  it("maps non-zero exit and empty stdout to CLI_FAILED, invalid JSON to CLI_PARSE_ERROR", async () => {
    queueSpawnResult("", "boom", 2);
    await expect(callCliProvider("claude", "sys", "usr")).rejects.toMatchObject({ code: "CLI_FAILED" });

    queueSpawnResult("   \n  ", "", 0);
    await expect(callCliProvider("claude", "sys", "usr")).rejects.toMatchObject({ code: "CLI_FAILED" });

    queueSpawnResult("not json at all", "", 0);
    await expect(callCliProvider("claude", "sys", "usr")).rejects.toMatchObject({ code: "CLI_PARSE_ERROR" });
  });

  it("redacts temp dirs, tokens, and truncates long errors", () => {
    const text = redactCliError(`/tmp/huntflow-cli-abc/file api_key=secret ${"x".repeat(400)}`, "/tmp/huntflow-cli-abc");
    expect(text).toContain("<cwd>/file");
    expect(text).toContain("api_key=[REDACTED]");
    expect(text.length).toBeLessThanOrEqual(240);
  });
});

describe("CLI JSON output parsing", () => {
  it("parses claude JSON with and without usage and ignores total_cost_usd", () => {
    expect(
      parseCliOutput(
        "claude",
        JSON.stringify({
          type: "result",
          is_error: false,
          result: "Hello from Claude",
          usage: { input_tokens: 12, output_tokens: 5 },
          total_cost_usd: 0.42,
        }),
      ),
    ).toEqual({
      text: "Hello from Claude",
      usage: { promptTokens: 12, completionTokens: 5 },
    });

    expect(parseCliOutput("claude", JSON.stringify({ result: "No usage" }))).toEqual({
      text: "No usage",
      usage: null,
    });

    expect(() =>
      parseCliOutput("claude", JSON.stringify({ is_error: true, result: "Not logged in" })),
    ).toThrowError(/not logged in/i);
  });

  it("parses codex JSONL selecting the final agent message and turn usage", () => {
    const stdout = [
      JSON.stringify({ type: "thread.started", thread_id: "t1" }),
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "draft" } }),
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "final answer" } }),
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 20, output_tokens: 7 } }),
    ].join("\n");
    expect(parseCliOutput("codex", stdout)).toEqual({
      text: "final answer",
      usage: { promptTokens: 20, completionTokens: 7 },
    });

    expect(
      parseCliOutput(
        "codex",
        JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "only text" } }),
      ),
    ).toEqual({ text: "only text", usage: null });

    expect(() =>
      parseCliOutput("codex", JSON.stringify({ type: "turn.failed", error: { message: "authentication required" } })),
    ).toThrowError(/not logged in/i);
  });

  it("parses agy JSON object with optional usage", () => {
    expect(
      parseCliOutput(
        "agy",
        JSON.stringify({ response: "Hi from agy", usage: { prompt_tokens: 9, completion_tokens: 4 } }),
      ),
    ).toEqual({
      text: "Hi from agy",
      usage: { promptTokens: 9, completionTokens: 4 },
    });

    expect(parseCliOutput("agy", JSON.stringify({ result: "No tokens" }))).toEqual({
      text: "No tokens",
      usage: null,
    });
  });

  it("reads the reply from the last agy stream-json event and reports its errors", () => {
    const stream = (result: object) =>
      [{ event: "init" }, { event: "step_update" }, { event: "result", result }]
        .map((event) => JSON.stringify(event))
        .join("\n");

    expect(
      parseCliOutput("agy", stream({ status: "SUCCESS", response: "OK", usage: { input_tokens: 3, output_tokens: 1 } })),
    ).toEqual({ text: "OK", usage: { promptTokens: 3, completionTokens: 1 } });
    expect(() => parseCliOutput("agy", stream({ status: "ERROR", response: "", error: "quota reached" }))).toThrow();
  });

  it("parses opencode single JSON and JSONL events", () => {
    expect(parseCliOutput("opencode", JSON.stringify({ text: "single reply" }))).toEqual({
      text: "single reply",
      usage: null,
    });

    const jsonl = [
      JSON.stringify({ type: "text", part: { text: "Hel" } }),
      JSON.stringify({ type: "text", part: { text: "lo" } }),
      JSON.stringify({ type: "step_finish", part: { tokens: { input: 15, output: 3 } } }),
    ].join("\n");
    expect(parseCliOutput("opencode", jsonl)).toEqual({
      text: "Hello",
      usage: { promptTokens: 15, completionTokens: 3 },
    });
  });
});

describe("cost, router, and streaming integration for CLI providers", () => {
  it("returns null cost for all CLI providers", () => {
    for (const id of CLI_PROVIDER_IDS) {
      expect(estimateCost(id, 1_000_000, 1_000_000)).toBeNull();
    }
  });

  it("hops immediately from a failing CLI provider to the next provider without retrying", async () => {
    queueSpawnResult("", "Not logged in", 1);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "from groq" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await callLLM(
      { system: "sys", user: "usr", agent: "t-cli-hop" },
      [
        toLLMProvider({ providerId: "codex", apiKey: "", model: "" }),
        toLLMProvider({ providerId: "groq", apiKey: "k-groq", model: "llama-3.3-70b-versatile" }),
      ],
    );
    expect(res.providerId).toBe("groq");
    expect(res.text).toBe("from groq");
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("appends JSON instruction on stdin, hops on prose reply, and never estimates tokens or cost", async () => {
    const cliChild = queueSpawnResult(JSON.stringify({ result: '{"ok":true}' }));

    const out = await callLLMJSON<{ ok: boolean }>(
      { system: "Return object", user: "ping", agent: "t-cli-json" },
      [toLLMProvider({ providerId: "claude", apiKey: "", model: "" })],
    );
    expect(out).toEqual({ ok: true });
    expect(cliChild.stdin.data).toContain("Respond with valid JSON only");

    const entry = usageRepo.recent(1)[0];
    expect(entry).toMatchObject({
      agent: "t-cli-json",
      provider: "claude",
      promptTokens: 0,
      completionTokens: 0,
      costEst: 0,
      status: "ok",
    });

    // Prose JSON reply hops to next provider.
    queueSpawnResult(JSON.stringify({ result: "plain prose" }));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: '{"fallback":true}' } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const out2 = await callLLMJSON<{ fallback: boolean }>(
      { system: "sys", user: "usr", agent: "t-cli-json-hop" },
      [
        toLLMProvider({ providerId: "claude", apiKey: "", model: "" }),
        toLLMProvider({ providerId: "openai", apiKey: "k-oa", model: "gpt-4o-mini" }),
      ],
    );
    expect(out2).toEqual({ fallback: true });
  });

  it("records reported CLI tokens with zero stored cost and null LLMResult costEst", async () => {
    queueSpawnResult(
      JSON.stringify({ result: "hi", usage: { input_tokens: 33, output_tokens: 11 }, total_cost_usd: 9.99 }),
    );

    const res = await callLLM(
      { system: "sys", user: "usr", agent: "t-cli-usage" },
      [toLLMProvider({ providerId: "claude", apiKey: "", model: "" })],
    );
    expect(res.usage).toEqual({ promptTokens: 33, completionTokens: 11 });
    expect(res.costEst).toBeNull();

    const entry = usageRepo.recent(1)[0];
    expect(entry).toMatchObject({
      agent: "t-cli-usage",
      provider: "claude",
      promptTokens: 33,
      completionTokens: 11,
      costEst: 0,
      status: "ok",
    });
  });

  it("falls back to a single non-streaming chunk in stream.ts for kind cli", async () => {
    expect(extractDelta("cli", { text: "ignored" })).toBe("");
    settingsRepo.set("llm_providers", JSON.stringify([toLLMProvider({ providerId: "agy", apiKey: "", model: "" })]));
    invalidateLLMRouterCache();
    queueSpawnResult(JSON.stringify({ response: "single chunk", usage: { prompt_tokens: 7, completion_tokens: 2 } }));

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const chunks: string[] = [];
    for await (const chunk of generateTextStream(undefined, "sys", "usr", "t-cli-stream")) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["single chunk"]);
    expect(fetchMock).not.toHaveBeenCalled();
    const entry = usageRepo.recent(1)[0];
    expect(entry).toMatchObject({
      agent: "t-cli-stream",
      provider: "agy",
      promptTokens: 7,
      completionTokens: 2,
      costEst: 0,
      status: "ok",
    });
  });
});
