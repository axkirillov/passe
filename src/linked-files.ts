import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readFileSync } from "node:fs";

export type FileReference = { path: string; line?: number; column?: number };
export type FileContext = { source: string; cwd?: string };
export type FileCandidate = { path: string; locations: string[]; problem?: string };

export function fileReference(value: unknown): FileReference | null {
  if (!value || typeof value !== "object") return null;
  const { path, line, column } = value as FileReference;
  if (typeof path !== "string" || !path || path.length > 16384 || /[\x00-\x1f\x7f]/.test(path) || /^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith("//")) return null;
  if ([line, column].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > 2147483647))) return null;
  if (column !== undefined && line === undefined) return null;
  return { path, ...(line ? { line } : {}), ...(column ? { column } : {}) };
}

export function roundFileContext(dir: string): FileContext {
  const fallback = { source: join(dir, "sent.md") };
  try {
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    return {
      source: typeof meta.source === "string" && isAbsolute(meta.source) ? meta.source : fallback.source,
      ...(typeof meta.cwd === "string" && isAbsolute(meta.cwd) ? { cwd: meta.cwd } : {}),
    };
  } catch { return fallback; }
}

export async function textFileProblem(path: string): Promise<string | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) return "Not a regular text file. Reveal it in Finder instead.";
      if (stat.size > 10 * 1024 * 1024) return "This file is larger than 10 MiB. Reveal it in Finder instead.";
      const buffer = Buffer.alloc(8192);
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let total = 0;
      try {
        while (true) {
          const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
          if (!bytesRead) break;
          total += bytesRead;
          if (total > 10 * 1024 * 1024) return "This file is larger than 10 MiB. Reveal it in Finder instead.";
          const chunk = buffer.subarray(0, bytesRead);
          if (chunk.includes(0)) return "This looks like a binary file. Reveal it in Finder instead.";
          decoder.decode(chunk, { stream: true });
        }
        decoder.decode();
      } catch (error) {
        if (error instanceof TypeError) return "This is not UTF-8 text. Reveal it in Finder instead.";
        throw error;
      }
      return undefined;
    } finally { await file.close(); }
  } catch (error) { return `Cannot read this file: ${(error as Error).message}`; }
}

export async function resolveFiles(reference: FileReference, context: FileContext): Promise<FileCandidate[]> {
  const path = reference.path.startsWith("~/") ? join(homedir(), reference.path.slice(2)) : reference.path;
  const locations = isAbsolute(path)
    ? [{ path, label: "Absolute path" }]
    : [
      ...(context.cwd ? [{ path: resolve(context.cwd, path), label: "Worktree" }] : []),
      { path: resolve(dirname(context.source), path), label: "Document folder" },
    ];
  const candidates: FileCandidate[] = [];
  for (const location of locations) {
    let canonical: string;
    try { canonical = await realpath(location.path); }
    catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) continue;
      throw new Error(`Cannot resolve ${location.path}: ${(error as Error).message}`);
    }
    const same = candidates.find(candidate => candidate.path === canonical);
    if (same) same.locations.push(location.label);
    else candidates.push({ path: canonical, locations: [location.label], problem: await textFileProblem(canonical) });
  }
  return candidates;
}
