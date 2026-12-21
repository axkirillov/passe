import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "./line.ts";

const home = mkdtempSync(join(tmpdir(), "passe-border-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { heldByRequest, movesWaiting, wantMove } = await import("./border.ts");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { askToMove } = await import("./handoff-watch.ts");
const handoffRequest = (await import("./handoff-plugins.ts")).handoffRequest();

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

function session(over: Partial<Session> = {}): Session {
  return {
    agent: "claude",
    pid: 1,
    sessionId: "s-1",
    cwd: "/Users/nobody/repos/worktrees/example/a-task",
    name: "a-task",
    worktree: "a-task",
    status: "idle",
    steps: [],
    first: false,
    tooFull: false,
    bucket: "idle",
    detail: "turn ended, nothing running",
    address: "a-task:@1.%1",
    ...over,
  };
}

const onScreen = { onScreen: true, document: "a.md" };
const queued = { onScreen: false, document: "b.md" };

const free = session();
const showing = session({ request: onScreen, bucket: "needsYou" });
const behind = session({ request: queued, bucket: "needsYou" });

const requests: string[] = [];
const asked = new Set<string>();
const send = async (_session: Session, text: string) => {
  requests.push(text);
  return { ok: true as const };
};
const ask = async (rows: Session[]) => {
  for (const row of movesWaiting(rows)) await askToMove(row, asked, send);
};

try {
  check("a session with no relay is not at the border", heldByRequest(free), false);
  check("the one on screen is", heldByRequest(showing), true);
  check("and so is one still queued behind other documents", heldByRequest(behind), true);

  check("a move is written down rather than taken at once", wantMove(free, "pi"), { kind: "wait", target: "pi" });
  check("with its document up the move waits too", wantMove(showing, "pi"), { kind: "wait", target: "pi" });
  check("a queued document holds it just the same", wantMove(behind, "pi"), { kind: "wait", target: "pi" });
  check("picking the same move again cancels it", wantMove({ ...showing, moving: "pi" }, "pi"), { kind: "cancel" });

  check("Astra is queued as its own choice", wantMove(showing, "astra"), { kind: "wait", target: "astra" });
  check("Default replaces Astra instead of cancelling", wantMove({ ...showing, moving: "astra" }, "pi"), { kind: "wait", target: "pi" });
  check("Astra replaces Default instead of cancelling", wantMove({ ...showing, moving: "pi" }, "astra"), { kind: "wait", target: "astra" });
  check("picking Astra again cancels it", wantMove({ ...showing, moving: "astra" }, "astra"), { kind: "cancel" });

  const pick = { model: "fable", effort: "high" as const };
  check("the same model and effort again cancels", wantMove({ ...showing, moving: { ...pick } }, { ...pick }), { kind: "cancel" });
  check("another effort replaces it", wantMove({ ...showing, moving: pick }, { ...pick, effort: "max" as const }), { kind: "wait", target: { ...pick, effort: "max" as const } });

  check("picking the other direction is not a cancel", wantMove({ ...showing, moving: "pi" }, "claude"), {
    kind: "no",
    why: "this session already uses claude.",
  });
  check("a move that could never work is refused at once", wantMove(session({ address: undefined, request: onScreen }), "pi"), {
    kind: "no",
    why: "that session has no pane to move pi into.",
  });

  check("only rows whose record holds a move are waiting", movesWaiting([free, { ...showing, moving: "pi" }]).map((row) => row.sessionId), ["s-1"]);

  await ask([{ ...showing, moving: "pi" }]);
  check("while the document is still up nothing is typed into its pane", requests, []);

  await ask([{ ...free, moving: "pi" }]);
  check("with the relay gone the session is asked to run passe handoff", requests, [handoffRequest]);

  await ask([{ ...free, moving: "pi" }]);
  check("the next sweep does not ask again", requests.length, 1);

  await ask([]);
  check("a session that left the line is not asked", requests.length, 1);

  const second = session({ sessionId: "s-2", agent: "pi", request: onScreen, moving: "claude" });
  const third = session({ sessionId: "s-3", moving: "pi" });
  await ask([third, second]);
  check("only the session without a relay is asked", requests.length, 2);
  await ask([{ ...second, request: { ...onScreen, onlyDoneAsk: true } }]);
  check("a pending Done card lets the requested move proceed without answering it", requests.length, 3);
} finally {
  rmSync(home, { recursive: true, force: true });
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
