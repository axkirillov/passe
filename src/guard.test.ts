import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.RELAY_QUEUE_DIR = join(mkdtempSync(join(tmpdir(), "passe-guard-")), "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);

const { read: readWindow, guardLine, heldBy, holderOf, moveBin, moveEnv, moveFor, stamp, watcher, windowLog } = await import("./guard.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const electron = "/Users/x/repos/axkirillov/relay/node_modules/.pnpm/electron@43.3.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";
const relay = `${electron} --allow-file-access-from-files /Users/x/repos/axkirillov/relay/dist/shell.cjs`;
const pass = `${electron} /Users/x/repos/axkirillov/passe/dist/passe.cjs`;
const worktree = `${electron} /Users/x/repos/worktrees/passe/some-branch/dist/passe.cjs`;

check("relay's shell has it", heldBy(70958, true, relay), "source");
check("passe has it", heldBy(70958, true, pass), "passe");
check("a bare Passe.app launch holds the window", heldBy(70958, true, "/Applications/Passe.app/Contents/MacOS/Electron"), "passe");
check("a bare stock Electron launch is not passe", heldBy(70958, true, electron), "unknown");
check("a worktree's pass is still passe", heldBy(70958, true, worktree), "passe");
check("a window running thepass.cjs is no longer passe", heldBy(70958, true, `${electron} /Users/x/repos/axkirillov/thepass/dist/thepass.cjs`), "unknown");
check("no pid at all", heldBy(null, false, null), "nobody");
check("a pid that answers nothing", heldBy(70958, false, null), "nobody");
check("alive but gone by the time ps asked", heldBy(70958, true, null), "nobody");
check("something else entirely", heldBy(70958, true, "/Applications/Safari.app/Contents/MacOS/Safari"), "unknown");

const { windowFile } = await import("./presence.ts");
const legacyWindow = (file: string) => file === windowFile() ? { why: "missing" } : { pid: 70958 };
check("upgrade a Passe window that only holds the source file", moveFor(readWindow(legacyWindow, () => pass).held), "takeover");
check("leave the current Passe window alone", moveFor(readWindow(() => ({ pid: 70958 }), () => pass).held), null);
check("leave unrelated applications alone", moveFor(readWindow(legacyWindow, () => "/Applications/Safari.app/Contents/MacOS/Safari").held), null);
{
  const claimant = "/bin/sh /Users/x/Applications/Passe.app/Contents/Resources/passe/bin/takeover";
  const claims = [85056, 12836];
  const look = readWindow(() => ({ pid: claims.shift()! }), (pid) => (pid === 12836 ? claimant : null));
  check("a window killed by a takeover during the look is left to the takeover", moveFor(look.held), null);
  check("a window that is really gone is still replaced", moveFor(readWindow(() => ({ pid: 85056 }), () => null).held), "start");
}
check("an empty slot is filled", moveFor("nobody"), "start");
check("relay's shell is upgraded", moveFor("source"), "takeover");
check("passe is left alone", moveFor("passe"), null);
check("and so is a stranger", moveFor("unknown"), null);
check("passe starts beside the running bundle", moveBin("start", "/Users/x/passe/dist/passe.cjs"), "/Users/x/passe/bin/passe");
check("takeover starts beside the running bundle", moveBin("takeover", "/Users/x/passe/dist/passe.cjs"), "/Users/x/passe/bin/takeover");

{
  let t = 1_000_000;
  const moves: string[] = [];
  const said: string[] = [];
  const beat = watcher(
    () => t,
    () => ({ held: "nobody" }),
    (m) => moves.push(m),
    (l) => said.push(l),
  );

  beat();
  check("one beat, one move", moves, ["start"]);
  t += 2_000;
  beat();
  t += 2_000;
  beat();
  check("two beats later, still one move", moves, ["start"]);
  t += 12_000;
  beat();
  check("fifteen seconds on, a second move", moves, ["start", "start"]);

  for (let i = 0; i < 4; i++) {
    t += 15_000;
    beat();
  }
  check("five moves in, patience is out", moves.length, 5);
  check("and it says so on the move that ran it out", said.at(-1), "start — nothing has worked for 5 tries, so once every 5m now");
  t += 20_000;
  beat();
  check("twenty seconds is no longer enough", moves.length, 5);
  t += 300_000;
  beat();
  check("five minutes is", moves.length, 6);
}

{
  let t = 1_000_000;
  let held: "nobody" | "passe" = "nobody";
  const moves: string[] = [];
  const said: string[] = [];
  const beat = watcher(
    () => t,
    () => (held === "nobody" ? { held, why: "pid 70958 is gone" } : { held }),
    (m) => moves.push(m),
    (l) => said.push(l),
  );

  beat();
  held = "passe";
  t += 15_000;
  beat();
  t += 2_000;
  beat();
  t += 2_000;
  beat();
  check("a settled window is said once, with why it was empty", said, ["the window is nobody: pid 70958 is gone", "start", "the window is passe"]);
  check("and moved on exactly once", moves, ["start"]);

  held = "nobody";
  t += 2_000;
  beat();
  check("and the next emptiness is acted on at once", moves, ["start", "start"]);
}

{
  const env = { PASSE_TAKEOVER_DETACHED: "1", ELECTRON_RUN_AS_NODE: "1", RELAY_QUEUE_DIR: "/tmp/x", PATH: "/usr/bin" };
  check("a move is not started as node", "ELECTRON_RUN_AS_NODE" in moveEnv(env), false);
  check("a takeover launched by passe detaches again", "PASSE_TAKEOVER_DETACHED" in moveEnv(env), false);
  check("and keeps the rest of the environment", moveEnv(env).RELAY_QUEUE_DIR, "/tmp/x");
  const path = moveEnv(env).PATH!.split(":");
  check("a move finds node where launchd's bare PATH does not", path.includes("/usr/local/bin") && path.includes("/opt/homebrew/bin"), true);
  check("and still searches the PATH it was given", path.includes("/usr/bin"), true);
}

check("the window logs to the file the restart script uses", windowLog({}), "/tmp/passe.log");
check("and PASSE_LOG moves it for both", windowLog({ PASSE_LOG: "/tmp/elsewhere.log" }), "/tmp/elsewhere.log");

{
  const at = new Date("2026-11-20T13:58:07.412Z");
  check("a guard line is stamped with Berlin's winter clock", stamp(at, 60), "2026-11-20T14:58:07+01:00");
  check("and with summer's", stamp(new Date("2026-07-01T12:00:00Z"), 120), "2026-07-01T14:00:00+02:00");
  check("a zone west of Greenwich is signed", stamp(new Date("2026-11-20T13:58:07Z"), -330), "2026-11-20T08:28:07-05:30");
  check("each line starts with its time", guardLine("start", at).replace(/^\S+ /, ""), "guard: start\n");
}

{
  const file = "/x/window.json";
  const now = 1_000_000_000;
  const holder = (contents: string | null, mtime: number | null, pid = process.pid) =>
    holderOf(
      file,
      () => {
        if (contents === null) throw new Error("ENOENT");
        return contents.replace("PID", String(pid));
      },
      () => {
        if (mtime === null) throw new Error("ENOENT");
        return mtime;
      },
      now,
      (mtime) => now - mtime < 10_000,
    );
  check("no window file", holder(null, null), { why: "/x/window.json cannot be read" });
  check("a file without a pid", holder("{}", now), { why: "/x/window.json names no pid" });
  check("a pid that has exited", holder('{"pid":PID}', now, 2 ** 22 + 12345), { why: `pid ${2 ** 22 + 12345} is gone` });
  check("a pid whose heartbeat stopped", holder('{"pid":PID}', now - 42_000, process.ppid), { why: `pid ${process.ppid} has not beaten for 42s` });
  check("a live, beating pid holds the window", holder('{"pid":PID}', now - 1_000, process.ppid), { pid: process.ppid });
}

process.exit(fails ? 1 : 0);
