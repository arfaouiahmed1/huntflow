import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: spawnMock,
}));

import { clearCliBinaryCache } from "../cli";
import { probeCli } from "../cliProbe";
import { CLI_PROVIDER_IDS } from "../providers";

function queueMockProcess(stdout: string, stderr = "", code: number | null = 0) {
  spawnMock.mockImplementationOnce(() => {
    const child = new EventEmitter() as EventEmitter & {
      pid: number;
      stdout: EventEmitter;
      stderr: EventEmitter;
      stdin: { on: () => void; end: () => void };
    };
    child.pid = 5151;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { on: () => undefined, end: () => undefined };
    queueMicrotask(() => {
      if (stdout) child.stdout.emit("data", Buffer.from(stdout, "utf8"));
      if (stderr) child.stderr.emit("data", Buffer.from(stderr, "utf8"));
      child.emit("close", code, null);
    });
    return child;
  });
}

/** Windows finds programs by extension. */
const exe = (id: string) => (process.platform === "win32" ? `${id}.exe` : id);

let binDir = "";
const originalPath = process.env.PATH;

beforeEach(() => {
  spawnMock.mockReset();
  clearCliBinaryCache();
  binDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-probe-bin-"));
  for (const id of CLI_PROVIDER_IDS) {
    fs.writeFileSync(path.join(binDir, exe(id)), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  process.env.PATH = binDir;
});

afterEach(() => {
  fs.rmSync(binDir, { recursive: true, force: true });
  process.env.PATH = originalPath;
  clearCliBinaryCache();
});

describe("probeCli", () => {
  it("rejects unknown CLI ids", async () => {
    await expect(probeCli("bash")).rejects.toMatchObject({ code: "UNKNOWN_PROVIDER" });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("reports not installed without spawning", async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-probe-empty-"));
    process.env.PATH = emptyDir;
    try {
      await expect(probeCli("codex")).resolves.toEqual({
        cli: "codex",
        installed: false,
        path: null,
        version: null,
        loggedIn: null,
      });
      expect(spawnMock).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("reports codex installed with loggedIn true and false", async () => {
    queueMockProcess("codex-cli 0.179.0\n");
    queueMockProcess("Logged in using ChatGPT\n", "", 0);
    await expect(probeCli("codex")).resolves.toEqual({
      cli: "codex",
      installed: true,
      path: path.join(binDir, exe("codex")),
      version: "codex-cli 0.179.0",
      loggedIn: true,
    });

    queueMockProcess("codex-cli 0.179.0\n");
    queueMockProcess("", "Not logged in\n", 1);
    await expect(probeCli("codex")).resolves.toEqual({
      cli: "codex",
      installed: true,
      path: path.join(binDir, exe("codex")),
      version: "codex-cli 0.179.0",
      loggedIn: false,
    });
  });

  it("reports agy login status from exit code", async () => {
    queueMockProcess("1.6.1\n");
    queueMockProcess("", "", 0);
    await expect(probeCli("agy")).resolves.toEqual({
      cli: "agy",
      installed: true,
      path: path.join(binDir, exe("agy")),
      version: "1.6.1",
      loggedIn: true,
    });

    queueMockProcess("1.6.1\n");
    queueMockProcess("", "", 1);
    await expect(probeCli("agy")).resolves.toEqual({
      cli: "agy",
      installed: true,
      path: path.join(binDir, exe("agy")),
      version: "1.6.1",
      loggedIn: false,
    });
  });

  it("reports opencode loggedIn from JSON emptiness without exposing output", async () => {
    queueMockProcess("opencode v2.6.4\n");
    queueMockProcess(JSON.stringify([{ id: "openai", secret: "never-leak" }]), "", 0);
    const loggedInResult = await probeCli("opencode");
    expect(loggedInResult).toEqual({
      cli: "opencode",
      installed: true,
      path: path.join(binDir, exe("opencode")),
      version: "opencode v2.6.4",
      loggedIn: true,
    });
    expect(JSON.stringify(loggedInResult)).not.toContain("never-leak");

    queueMockProcess("opencode v2.6.4\n");
    queueMockProcess("[]", "", 0);
    await expect(probeCli("opencode")).resolves.toMatchObject({ loggedIn: false });
  });

  it("reports claude loggedIn from the auth status JSON without exposing account details", async () => {
    queueMockProcess("2.1.353 (Claude Code)\n");
    queueMockProcess(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "never-leak@example.com" }), "", 0);
    const loggedInResult = await probeCli("claude");
    expect(loggedInResult).toEqual({
      cli: "claude",
      installed: true,
      path: path.join(binDir, exe("claude")),
      version: "2.1.353 (Claude Code)",
      loggedIn: true,
    });
    expect(JSON.stringify(loggedInResult)).not.toContain("never-leak");

    queueMockProcess("2.1.353 (Claude Code)\n");
    queueMockProcess(JSON.stringify({ loggedIn: false }), "", 1);
    await expect(probeCli("claude")).resolves.toMatchObject({ loggedIn: false });

    queueMockProcess("2.1.353 (Claude Code)\n");
    queueMockProcess("unexpected output", "", 0);
    await expect(probeCli("claude")).resolves.toMatchObject({ loggedIn: null });
  });
});
