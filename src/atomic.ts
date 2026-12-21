import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function atomic(file: string, text: string, durable = false): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600, flush: durable });
    renameSync(temporary, file);
    if (durable) {
      const fd = openSync(dirname(file), "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
  } finally { rmSync(temporary, { force: true }); }
}
