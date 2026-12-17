import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function writeReport(dir, report, now = Date.now()) {
  if (!dir) return false;
  const file = join(dir, "report.json");
  let earlier;
  try { earlier = JSON.parse(readFileSync(file, "utf8")); } catch {}
  if (earlier && earlier.harnessId !== report.harnessId && earlier.pid !== report.pid) return false;
  const temporary = `${file}.${process.pid}.${now}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ ...report, at: now }) + "\n");
    renameSync(temporary, file);
    const run = process.env.SESSION_HOST_RUN;
    if (!earlier && run && report.harnessId && !report.ended) {
      const saved = JSON.parse(readFileSync(join(dir, "record.json"), "utf8"));
      const expected = `session-host/${saved.run?.machine ? `machine/${encodeURIComponent(saved.run.machine)}` : 'local'}/${run}`;
      if (saved.run?.pane === expected && (process.env.PASSE_HOST_ADDRESS ?? expected) === expected) spawnSync("passe-session-host", ["ready", run], { stdio: "ignore", timeout: 5000 });
    }
    return true;
  } catch {
    return false;
  }
}

export function claudeReport(input, env) {
  const pid = Number(env.CLAUDE_PID);
  const ended = input.hook_event_name === "SessionEnd";
  return {
    ...(Number.isInteger(pid) && pid > 0 ? { pid } : {}),
    ...(input.session_id ? { harnessId: input.session_id } : {}),
    ...(input.transcript_path ? { transcript: input.transcript_path } : {}),
    ...(input.cwd ? { cwd: input.cwd } : {}),
    event: input.hook_event_name,
    ...(input.source ? { source: input.source } : {}),
    ended,
    ...(ended && input.reason ? { reason: input.reason } : {}),
  };
}

async function main() {
  const dir = process.env.PASSE_SESSION_DIR;
  if (!dir) return;
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  let input;
  try { input = JSON.parse(text); } catch { return; }
  writeReport(dir, claudeReport(input, process.env));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
