import "./fixture-session-home.ts";
import { specIn } from "./fixture-pane-command.ts";
import { answerGap, chromeRestarted, cutOff, due, keep, restarted, resumeCommand, sessionResumeCommand } from "./restarts.ts";

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const dirs = { extensions: ["/relay"], agent: "/agent" };
const argv = (command: string | undefined) => command === undefined ? undefined : specIn(command)?.argv;

check("Claude resumes by conversation id", argv(resumeCommand("claude", "s-1", "--effort max", undefined, dirs)),
  ["claude", "--resume", "s-1", "--plugin-dir", "/relay", "--plugin-dir", "/agent", "--effort", "max"]);
check("Claude resumes the same conversation with Chrome, without a model flag", argv(resumeCommand("claude", "s-1", "--chrome", undefined, dirs)),
  ["claude", "--resume", "s-1", "--plugin-dir", "/relay", "--plugin-dir", "/agent", "--chrome"]);
check(
  "a Chrome restart interrupted in flight describes Chrome, not an effort change",
  argv(resumeCommand("claude", "s-1", "--chrome", chromeRestarted, dirs))?.at(-1),
  chromeRestarted,
);
check(
  "pi resumes its transcript with only the selected thinking level",
  argv(resumeCommand("pi", "/tmp/pi session.jsonl", "--thinking max", undefined, dirs)),
  ["pi", "--session", "/tmp/pi session.jsonl", "-e", "/relay/pi/index.ts", "-e", "/agent/pi/index.ts", "--thinking", "max"],
);
check(
  "a Claude restart that cut work off hands the message to the resume",
  argv(resumeCommand("claude", "s-1", "--effort max", "Carry on.", dirs)),
  ["claude", "--resume", "s-1", "--plugin-dir", "/relay", "--plugin-dir", "/agent", "--effort", "max", "Carry on."],
);
check(
  "a pi restart that cut work off carries the message beside the level",
  argv(resumeCommand("pi", "/tmp/pi.jsonl", "--thinking high", "Carry on.", dirs)),
  ["pi", "--session", "/tmp/pi.jsonl", "-e", "/relay/pi/index.ts", "-e", "/agent/pi/index.ts", "--thinking", "high", "Carry on."],
);
check(
  "a message with quotes, newlines and bars reaches the agent as one argument",
  argv(resumeCommand("claude", "s-1", "--effort max", `${restarted}\n'quoted' | piped`, dirs))?.at(-1),
  `${restarted}\n'quoted' | piped`,
);
check(
  "the restart replaces the pane's process with the agent, unsetting a parent session's markers",
  resumeCommand("claude", "s-1", "--effort max", undefined, dirs).startsWith("'exec' 'env' '-u' "),
  true,
);
check(
  "a pi session without a transcript cannot produce a restart line",
  sessionResumeCommand({ agent: "pi", sessionId: "missing" }, "--thinking high", undefined, () => undefined),
  undefined,
);
check(
  "a pi session resolves its id to the transcript it resumes",
  argv(sessionResumeCommand({ agent: "pi", sessionId: "pi-id" }, "--thinking xhigh", undefined, () => "/tmp/pi.jsonl"))?.slice(0, 3),
  ["pi", "--session", "/tmp/pi.jsonl"],
);

const want = { flag: "--effort xhigh", label: "XHigh" };

check("a pick kept behind an open relay has no answer time", keep({ want }, true, 5_000), { want });
check("the first scan without the relay stamps the answer", keep({ want }, false, 5_000), { want, answered: 5_000 });
check("a later scan keeps the first stamp", keep({ want, answered: 5_000 }, false, 5_600), { want, answered: 5_000 });
check("a relay opening again clears the stamp", keep({ want, answered: 5_000 }, true, 5_600), { want });
check("while the relay is open it is never due", due({ want }, 1e12), false);
check("just after the answer it is not due", due({ want, answered: 5_000 }, 5_000 + answerGap - 1), false);
check("a second after the answer it is due", due({ want, answered: 5_000 }, 5_000 + answerGap), true);
check("the gap is one second", answerGap, 1_000);

check("an idle Claude restart cuts nothing off", cutOff({ agent: "claude", status: "idle" }, false), false);
check("a busy Claude restart cuts its turn off", cutOff({ agent: "claude", status: "busy" }, false), true);
check("a Claude background shell reads as shell, and is cut off", cutOff({ agent: "claude", status: "shell" }, false), true);
check("a prompt up in the pane is cut off", cutOff({ agent: "claude", status: "waiting" }, false), true);
check("an answered relay is work in flight, even when the row reads idle", cutOff({ agent: "pi", status: "idle" }, true), true);
check("an idle pi with no child process cuts nothing off", cutOff({ agent: "pi", status: "idle", childProcess: false }, false), false);
check("an idle pi with a child process is running a command", cutOff({ agent: "pi", status: "idle", childProcess: true }, false), true);

process.exit(fails > 0 ? 1 : 0);
