import { claimError, readClaims, readOpenErrors, type OpenError } from "./error-work.ts";

export const errorsUsage = "usage: passe errors [list] | take <id> — list the errors open under Activity, or show on one that this session is working on it";

export type Taker = { sessionId: string; worktree: string; taskId?: string };

function lines(item: OpenError): string[] {
  return [
    `${item.key}  ${item.title}`,
    ...(item.target ? [`  target  ${item.target}`] : []),
    ...(item.detail ? [`  detail  ${item.detail.trim().split("\n")[0]}`] : []),
    ...(item.worker ? [`  worked on by  ${item.worker.name}`] : []),
  ];
}

export function errorsFromCli(args: string[], home: string, taker: () => Taker, say: (line: string) => void = console.log, now = Date.now()): number {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    say(errorsUsage);
    return 0;
  }
  const open = readOpenErrors(home).filter((item, i, all) => all.findIndex(one => one.key === item.key) === i);
  if (!args.length || (args.length === 1 && args[0] === "list")) {
    if (!open.length) say("passe: no errors are open under Activity.");
    for (const line of open.flatMap(lines)) say(line);
    return 0;
  }
  if (args.length !== 2 || args[0] !== "take") throw new Error(errorsUsage);
  const item = open.find(one => one.key === args[1]);
  if (!item) throw new Error(`no open error has the id ${args[1]}; passe errors lists them.`);
  const { sessionId, worktree, taskId } = taker();
  const claim = readClaims(home).find(one => one.error === item.error);
  const mine = claim && (claim.task ? claim.task === taskId : claim.sessionId === sessionId);
  if (item.worker && !mine) throw new Error(`${item.worker.name} is already working on this error; nothing was changed.`);
  claimError(home, { error: item.error, worktree, at: now, sessionId, ...(taskId ? { task: taskId } : {}) });
  say(`passe: "${item.title}" now shows that ${worktree} is working on it.`);
  return 0;
}
