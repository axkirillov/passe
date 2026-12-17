import { closeSync, copyFileSync, openSync, readSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { artifactsDir, tasksHome } from "./paths.ts";

export type TaskArtifact = { task: string; name: string; path: string; size: number; writtenAt: number };

export const shownBytes = 1024 * 1024;
const sniffBytes = 8192;

const images = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".ico", ".svg"]);
const markdown = new Set([".md", ".markdown"]);
const webPages = new Set([".html", ".htm"]);
const languages: Record<string, string> = {
  ".ts": "ts", ".tsx": "tsx", ".js": "js", ".mjs": "js", ".cjs": "js", ".json": "json", ".sh": "sh", ".zsh": "sh",
  ".bash": "sh", ".py": "python", ".diff": "diff", ".patch": "diff", ".csv": "csv", ".tsv": "tsv", ".yaml": "yaml",
  ".yml": "yaml", ".sql": "sql", ".css": "css", ".xml": "xml", ".go": "go", ".php": "php", ".lua": "lua",
};

export async function everyArtifact(pause: () => Promise<void> = async () => {}): Promise<TaskArtifact[]> {
  let tasks: string[];
  try { tasks = readdirSync(tasksHome()).filter(name => !name.startsWith(".")); } catch { return []; }
  const found: TaskArtifact[] = [];
  let read = 0;
  for (const task of tasks) {
    if (++read % 20 === 0) await pause();
    const root = artifactsDir(task);
    for (const path of filesUnder(root)) {
      try {
        const stat = statSync(path);
        found.push({ task, name: relative(root, path), path, size: stat.size, writtenAt: stat.mtimeMs });
      } catch {}
    }
  }
  return found.sort((a, b) => b.writtenAt - a.writtenAt);
}

function filesUnder(dir: string): string[] {
  let names: string[];
  try { names = readdirSync(dir).filter(name => !name.startsWith(".")); } catch { return []; }
  return names.flatMap(name => {
    const path = join(dir, name);
    try {
      const stat = statSync(path);
      if (stat.isDirectory()) return filesUnder(path);
      return stat.isFile() ? [path] : [];
    } catch { return []; }
  });
}

export function taskOfArtifact(path: string): string | undefined {
  let real: string;
  let home: string;
  try {
    real = realpathSync(path);
    home = realpathSync(tasksHome());
  } catch { return undefined; }
  const parts = relative(home, real).split(sep);
  if (parts.length < 3 || parts[0] === ".." || parts[0] === "" || parts[1] !== "artifacts") return undefined;
  return parts[0];
}

export function markdownFile(path: string): boolean {
  if (!markdown.has(extname(path).toLowerCase())) return false;
  try { return statSync(path).isFile(); } catch { return false; }
}

export function opensInChrome(path: string): boolean {
  if (!webPages.has(extname(path).toLowerCase())) return false;
  try { return statSync(path).isFile(); } catch { return false; }
}

export function writePreview(source: string, destination: string): void {
  if (markdownFile(source)) copyFileSync(source, destination);
  else writeFileSync(destination, artifactPage(source));
}

export function artifactPage(path: string): string {
  const name = basename(path);
  const stat = statSync(path);
  if (stat.isDirectory()) return folderPage(path);
  const ext = extname(path).toLowerCase();
  const head = [`# ${name}`, "", `\`${path}\` · ${bytes(stat.size)}`, ""];
  if (images.has(ext)) return [...head, `![${name}](<${name}>)`, ""].join("\n");
  const body = start(path, Math.min(stat.size, shownBytes));
  if (body.subarray(0, sniffBytes).includes(0)) return [...head, "Passe cannot show this kind of file.", ""].join("\n");
  const text = body.toString("utf8");
  const cut = stat.size > shownBytes ? [`The first ${bytes(shownBytes)} of ${bytes(stat.size)}.`, ""] : [];
  return [...head, ...cut, ...fenced(text, languages[ext] ?? "text"), ""].join("\n");
}

function folderPage(path: string): string {
  const rows = filesUnder(path).flatMap(file => {
    try {
      const stat = statSync(file);
      return [{ name: relative(path, file), size: stat.size, writtenAt: stat.mtimeMs }];
    } catch { return []; }
  }).sort((a, b) => b.writtenAt - a.writtenAt);
  const head = [`# ${basename(path)}/`, "", `\`${path}\` · ${rows.length === 1 ? "1 file" : `${rows.length} files`}`, ""];
  if (rows.length === 0) return [...head, "The folder is empty.", ""].join("\n");
  const cell = (s: string) => s.replace(/\|/g, "\\|");
  return [...head, "| File | Size | Written |", "| --- | --- | --- |",
    ...rows.map(row => `| ${cell(row.name)} | ${bytes(row.size)} | ${new Date(row.writtenAt).toISOString().slice(0, 16).replace("T", " ")} |`), ""].join("\n");
}

function start(path: string, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try {
    let at = 0;
    while (at < length) {
      const got = readSync(fd, buffer, at, length - at, at);
      if (got === 0) break;
      at += got;
    }
    return buffer.subarray(0, at);
  } finally {
    closeSync(fd);
  }
}

function fenced(text: string, language: string): string[] {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(run => run[0].length));
  const fence = "`".repeat(longest + 1);
  return [`${fence}${language}`, text.replace(/\n$/, ""), fence];
}

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
