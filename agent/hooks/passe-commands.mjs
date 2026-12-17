import { fileURLToPath } from "node:url";

const PLAIN_HANDOFF = /^\s*(?:[^\s;&|`$()<>"']*\/)?passe\s+handoff(?:\s+[^\s;&|`$()<>"'\\]+)*\s*$/u;
const PLAIN_PHASE_DONE = /^\s*(?:[^\s;&|`$()<>"']*\/)?passe\s+phase\s+done(?:\s+--(?:message|next)(?:=|\s+)[^\s;&|`$()<>"'\\-][^\s;&|`$()<>"'\\]*)+\s*$/u;
const PLAIN_ARCHIVE = /^\s*(?:[^\s;&|`$()<>"']*\/)?passe\s+archive\s+--message(?:=|\s+)[^\s;&|`$()<>"'\\-][^\s;&|`$()<>"'\\]*\s*$/u;
const PLAIN_PARK = /^\s*(?:[^\s;&|`$()<>"']*\/)?passe\s+park\s+--message(?:=|\s+)[^\s;&|`$()<>"'\\-][^\s;&|`$()<>"'\\]*\s*$/u;
const PLAIN_TASK_DONE = /^\s*(?:[^\s;&|`$()<>"']*\/)?passe\s+task\s+done\s+(?:--message(?:=|\s+))?[^\s;&|`$()<>"'\\-][^\s;&|`$()<>"'\\]*\s*$/u;
const TAKEOVER = /passe\s+takeover|bin\/takeover/u;
const INSTALL_BUILD = /(?:^|[;&|(]|\b(?:exec|sh|bash|zsh|env))\s*(?:[^\s;&|`$()<>"']*\/)?install-build\b/u;
const SLEEP = /\bsleep\s+(\d+(?:\.\d+)?)([smhd]?)(?![\w.])/gu;
const SECONDS_PER = { "": 1, s: 1, m: 60, h: 3600, d: 86400 };
const CACHE_SECONDS = 3600;
const PASSE_SCHEDULE = /\bpasse\s+schedule\b/u;
const PINNED_ONE_SHOT = /^(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+\S+$/u;

export const scheduleInstead = "This waits an hour or more, past the prompt cache. Do not wait in place: schedule yourself instead. "
  + "Bring the log up to date, write a note for the next session to a markdown file — what you are waiting for and what to do once it has happened — "
  + "and run `passe schedule '<command>' --waiting-on '<plain words>' --message <file.md>` as your last action, "
  + "with a shell command that exits 0 once the work can go on. Passe runs it every minute and wakes the work when it passes; add `--every 1d` (or 30m, 2h) to check less often.";

export function isPlainHandoff(command) {
  return PLAIN_HANDOFF.test(command);
}

export function isPlainPhaseDone(command) {
  return PLAIN_PHASE_DONE.test(command);
}

export function isPlainLastAction(command) {
  return [PLAIN_ARCHIVE, PLAIN_PARK, PLAIN_TASK_DONE].some((pattern) => pattern.test(command));
}

export function longestSleepSeconds(command) {
  let longest = 0;
  for (const [, amount, unit] of command.matchAll(SLEEP)) longest = Math.max(longest, Number(amount) * SECONDS_PER[unit]);
  return longest;
}

export function secondsUntilOneShot(cron, now = new Date()) {
  const pinned = cron.trim().match(PINNED_ONE_SHOT);
  if (!pinned) return undefined;
  const [minute, hour, day, month] = pinned.slice(1).map(Number);
  let at = new Date(now.getFullYear(), month - 1, day, hour, minute);
  if (at <= now) at = new Date(now.getFullYear() + 1, month - 1, day, hour, minute);
  return (at.getTime() - now.getTime()) / 1000;
}

function waitsPastCache(input) {
  const tool = input.tool_input ?? {};
  if (input.tool_name === "ScheduleWakeup") return !tool.stop && Number(tool.delaySeconds) >= CACHE_SECONDS;
  if (input.tool_name === "CronCreate") return tool.recurring === false && typeof tool.cron === "string" && (secondsUntilOneShot(tool.cron) ?? 0) >= CACHE_SECONDS;
  if (input.tool_name === "Bash") return typeof tool.command === "string" && !PASSE_SCHEDULE.test(tool.command) && longestSleepSeconds(tool.command) >= CACHE_SECONDS;
  return false;
}

export function decide(input) {
  if (waitsPastCache(input)) return verdict("deny", scheduleInstead);
  const command = input.tool_input?.command;
  if (input.tool_name !== "Bash" || typeof command !== "string") return undefined;
  if (TAKEOVER.test(command)) return verdict("deny", "The user runs the takeover themselves. Hand them the command instead.");
  if (INSTALL_BUILD.test(command)) return verdict("deny", "The user installs a passe build themselves. Hand them the command instead.");
  if (isPlainHandoff(command) || isPlainPhaseDone(command) || isPlainLastAction(command)) return verdict("allow");
  return undefined;
}

function verdict(permissionDecision, permissionDecisionReason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, ...(permissionDecisionReason ? { permissionDecisionReason } : {}) } };
}

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return JSON.parse(text);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const decision = decide(await readStdin());
  if (decision) process.stdout.write(JSON.stringify(decision) + "\n");
}
