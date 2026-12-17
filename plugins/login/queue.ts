import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export type Attempt = { id: string; file: string };
type Outcome = "valid" | "authenticated" | "failed";

function alive(id: string) {
  try {
    process.kill(Number(id.split("-")[0]), 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function release(dir: string, id: string) {
  try {
    unlinkSync(join(dir, id));
    rmdirSync(dir);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
}

function active(dir: string) {
  try {
    const [id] = readdirSync(dir);
    if (!id) return;
    if (!/^\d+-[a-f0-9]{64}-[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid login queue.");
    if (!alive(id)) {
      release(dir, id);
      return;
    }
    return { id, fd: openSync(join(dir, id), "r") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function claim(dir: string, id: string) {
  const temp = mkdtempSync(dir + "-");
  try {
    closeSync(openSync(join(temp, id), "wx", 0o600));
    renameSync(temp, dir);
    return true;
  } catch (error) {
    release(temp, id);
    if (["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

export function current(dir: string, id: string) {
  const owner = active(dir);
  if (!owner) return false;
  closeSync(owner.fd);
  return owner.id === id;
}

export function verified(file: string) {
  return readFileSync(file, "utf8") === "+";
}

export function confirm(file: string) {
  writeFileSync(file, "+", { flag: "r+" });
}

async function follow({ fd, id }: { fd: number; id: string }): Promise<Outcome> {
  const buffer = Buffer.alloc(16);
  try {
    for (;;) {
      const running = alive(id);
      const size = readSync(fd, buffer, 0, buffer.length, 0);
      const result = buffer.toString("utf8", 0, size);
      if (result === "valid" || result === "authenticated") return result;
      if (!running || result === "failed") return "failed";
      await pause(200);
    }
  } finally {
    closeSync(fd);
  }
}

export async function together(root: string, group: string, revision: string,
  lead: (attempt: Attempt) => Promise<Outcome>, verify: () => Promise<boolean>): Promise<boolean> {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = join(root, group);
  const id = `${process.pid}-${revision}-${randomUUID()}`;
  for (;;) {
    const owner = active(dir);
    if (owner) {
      const result = await follow(owner);
      if (result === "failed") return false;
      if (owner.id.split("-")[1] === revision) return true;
      if (result === "authenticated") return verify();
      continue;
    }
    if (claim(dir, id)) break;
  }
  const file = join(dir, id);
  let result: Outcome = "failed";
  try {
    result = await lead({ file, id });
    return result !== "failed";
  } finally {
    try {
      writeFileSync(file, result, { flag: "r+" });
    } finally {
      release(dir, id);
    }
  }
}
