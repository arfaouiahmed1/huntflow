import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clearCliBinaryCache, resolveCliBinary } from "@/lib/llm/cli";

const originalPath = process.env.PATH;
let dir = "";

afterEach(() => {
  process.env.PATH = originalPath;
  fs.rmSync(dir, { recursive: true, force: true });
  clearCliBinaryCache();
});

function install(files: Record<string, string>) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-shim-"));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body, { mode: 0o755 });
  }
  process.env.PATH = dir;
}

describe.runIf(process.platform === "win32")("Windows CLI resolution", () => {
  it("follows a WinGet style .cmd alias to its .exe", async () => {
    install({ "codex.cmd": "@echo off\r\ncodex-native.exe %*\r\n", "codex-native.exe": "" });
    expect(await resolveCliBinary("codex")).toBe(path.join(dir, "codex-native.exe"));
  });

  it("follows an npm global shim to its script", async () => {
    install({
      "codex.cmd": '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\codex\\bin\\codex.js" %*\r\n',
      "node_modules/codex/bin/codex.js": "",
    });
    expect(await resolveCliBinary("codex")).toBe(path.join(dir, "node_modules", "codex", "bin", "codex.js"));
  });

  it("ignores a .cmd that does anything else, and an extensionless shell script", async () => {
    install({ "codex.cmd": "@echo off\r\ndel important.txt\r\n", codex: "#!/bin/sh\n" });
    expect(await resolveCliBinary("codex")).toBeNull();
  });
});
