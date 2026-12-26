import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtemp, writeFile, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

const exec = promisify(execFile);

let cachedTypstBin: string | null | undefined;

/** Locate the Typst CLI binary on PATH (cached per process; null when unavailable). */
export async function findTypstBinary(): Promise<string | null> {
  if (cachedTypstBin !== undefined) return cachedTypstBin;
  const candidates = process.platform === "win32" ? ["typst.exe", "typst"] : ["typst"];
  for (const bin of candidates) {
    try {
      await exec(bin, ["--version"], { timeout: 10_000 });
      cachedTypstBin = bin;
      return bin;
    } catch {
      /* try next */
    }
  }
  cachedTypstBin = null;
  return null;
}

/** Compile Typst markup to a PDF buffer in a throwaway temp directory. */
export async function compileTypstToPdf(markup: string, binary?: string): Promise<Buffer> {
  const bin = binary ?? (await findTypstBinary());
  if (!bin) {
    throw new Error("Typst CLI is not installed locally.");
  }
  const dir = await mkdtemp(join(tmpdir(), "huntflow-typst-"));
  try {
    const src = join(dir, "doc.typ");
    const out = join(dir, "doc.pdf");
    await writeFile(src, markup, "utf8");
    await exec(bin, ["compile", src, out], {
      cwd: dir,
      timeout: 30_000,
      maxBuffer: 5 * 1024 * 1024,
    });
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
