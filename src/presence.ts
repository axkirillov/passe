import { mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { taskHome } from "./paths.ts";
import { requestSource } from "./request-source.ts";

export function windowFile(): string {
  return join(taskHome(), "window.json");
}

export function sourceOwnsWindow(argv: readonly string[]): boolean {
  return requestSource()?.presence?.owns(argv) ?? false;
}

export function holdScreen(): () => void {
  mkdirSync(taskHome(), { recursive: true });
  const file = windowFile();
  const presence = requestSource()?.presence?.file();
  const identity = JSON.stringify({ pid: process.pid, since: Date.now(), ...(presence ? { presence } : {}) });
  writeFileSync(file, identity);
  const release = requestSource()?.presence?.hold();
  const beat = setInterval(() => {
    try {
      if (readFileSync(file, "utf8") === identity) utimesSync(file, new Date(), new Date());
    } catch {}
  }, 2000);
  return () => {
    clearInterval(beat);
    try {
      if (readFileSync(file, "utf8") === identity) unlinkSync(file);
    } catch {}
    release?.();
  };
}

export function noteClosed(url: string | null): void {
  requestSource()?.presence?.closed(url);
}

export function stillHere(): void {
  requestSource()?.presence?.touch();
}
