import {
  assertCliProviderId,
  isNotLoggedInMessage,
  redactCliError,
  resolveCliBinary,
  runSafeCliProcess,
} from "./cli";
import { LLMError } from "./client";
import type { CliProviderId } from "./providers";

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_VERSION_LEN = 80;

export interface CliProbeResult {
  cli: CliProviderId;
  installed: boolean;
  path: string | null;
  version: string | null;
  loggedIn: boolean | null;
}

interface ProbeSpec {
  readonly versionArgs: readonly string[];
  /** Returns true/false when status can be verified without starting a model call, or null if unknown. */
  readonly statusArgs: readonly string[] | null;
  parseLoggedIn?(exitCode: number | null, stdout: string, stderr: string): boolean | null;
}

const PROBE_SPECS: Record<CliProviderId, ProbeSpec> = {
  // Verified against `claude --version` (2.1.353) and `claude auth status` (JSON with a loggedIn boolean).
  // Only that one field is read; the rest of the output (account details) is never returned or logged.
  claude: {
    versionArgs: ["--version"],
    statusArgs: ["auth", "status"],
    parseLoggedIn(exitCode, stdout, stderr) {
      if (isNotLoggedInMessage(`${stdout}\n${stderr}`)) return false;
      try {
        const parsed: unknown = JSON.parse(stdout.trim());
        if (typeof parsed === "object" && parsed !== null && typeof (parsed as { loggedIn?: unknown }).loggedIn === "boolean") {
          return (parsed as { loggedIn: boolean }).loggedIn;
        }
      } catch {
        /* fall through to the exit code */
      }
      return exitCode === 1 ? false : null;
    },
  },
  // Verified against `codex --version` (codex-cli 0.179.0) and `codex login status --help`.
  codex: {
    versionArgs: ["--version"],
    statusArgs: ["login", "status"],
    parseLoggedIn(exitCode, stdout, stderr) {
      const combined = `${stdout}\n${stderr}`;
      if (isNotLoggedInMessage(combined)) return false;
      if (exitCode === 0) return true;
      return exitCode === 1 ? false : null;
    },
  },
  // Verified against `agy --version` (1.6.1) and `agy login --help` (`--status` exits 0 if signed in, 1 otherwise).
  agy: {
    versionArgs: ["--version"],
    statusArgs: ["login", "--status"],
    parseLoggedIn(exitCode) {
      if (exitCode === 0) return true;
      if (exitCode === 1) return false;
      return null;
    },
  },
  // Verified against `opencode --version` (opencode v2.6.4) and `opencode auth list --help`.
  // Output of `auth list` is inspected strictly for emptiness and never returned or logged.
  opencode: {
    versionArgs: ["--version"],
    statusArgs: ["auth", "list", "--format", "json"],
    parseLoggedIn(exitCode, stdout, stderr) {
      if (isNotLoggedInMessage(`${stdout}\n${stderr}`)) return false;
      if (exitCode !== 0) return null;
      const trimmed = stdout.trim();
      if (!trimmed) return false;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.length > 0;
        if (typeof parsed === "object" && parsed !== null) {
          return Object.keys(parsed).length > 0;
        }
        return null;
      } catch {
        return null;
      }
    },
  },
};

function extractVersion(stdout: string, stderr: string): string | null {
  const firstLine = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return null;
  const cleaned = redactCliError(firstLine);
  if (!cleaned) return null;
  return cleaned.length > MAX_VERSION_LEN ? `${cleaned.slice(0, MAX_VERSION_LEN - 1)}…` : cleaned;
}

/**
 * Fast non-interactive availability and login probe for a vendor CLI.
 * Never starts a model call and never returns credential or status output.
 */
export async function probeCli(rawCliId: string | undefined): Promise<CliProbeResult> {
  const cli = assertCliProviderId(rawCliId);
  const spec = PROBE_SPECS[cli];
  const binaryPath = await resolveCliBinary(cli, { refresh: true });
  if (!binaryPath) {
    return { cli, installed: false, path: null, version: null, loggedIn: null };
  }

  let version: string | null = null;
  try {
    const versionRes = await runSafeCliProcess({
      cliId: cli,
      binaryPath,
      args: [...spec.versionArgs],
      timeoutMs: PROBE_TIMEOUT_MS,
      maxOutputBytes: PROBE_MAX_OUTPUT_BYTES,
    });
    version = extractVersion(versionRes.stdout, versionRes.stderr);
  } catch (err) {
    if (err instanceof LLMError && err.code === "CLI_NOT_INSTALLED") {
      return { cli, installed: false, path: null, version: null, loggedIn: null };
    }
    version = null;
  }

  let loggedIn: boolean | null = null;
  if (spec.statusArgs && spec.parseLoggedIn) {
    try {
      const statusRes = await runSafeCliProcess({
        cliId: cli,
        binaryPath,
        args: [...spec.statusArgs],
        timeoutMs: PROBE_TIMEOUT_MS,
        maxOutputBytes: PROBE_MAX_OUTPUT_BYTES,
      });
      loggedIn = spec.parseLoggedIn(statusRes.exitCode, statusRes.stdout, statusRes.stderr);
    } catch {
      loggedIn = null;
    }
  }

  return { cli, installed: true, path: binaryPath, version, loggedIn };
}
