import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const home = mkdtempSync(join(tmpdir(), "passe-launcher-"));
const electron = join(home, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
mkdirSync(dirname(electron), { recursive: true });
writeFileSync(electron, '#!/bin/sh\n[ -z "$SHOW_LOCALE" ] || { printf "%s\\n" "${LC_ALL:-}" "${LC_CTYPE:-}" "${LANG:-}"; exit 0; }\nprintf "%s\\n" "${ELECTRON_RUN_AS_NODE:-window}" "$@"\n', { mode: 0o755 });
mkdirSync(join(home, "bin"));
cpSync(join(repo, "bin/passe"), join(home, "bin/passe"));

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function launch(...args: string[]) {
  const ran = spawnSync(join(home, "bin/passe"), args, { encoding: "utf8" });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

function routed(...args: string[]) {
  const ran = launch(...args);
  const [mode, bundle, ...rest] = ran.out.trimEnd().split("\n");
  return { code: ran.code, mode: mode === "window" ? "window" : "node", bundle: basename(bundle ?? ""), args: rest, err: ran.err };
}

const window = (bundle: string, ...args: string[]) => ({ code: 0, mode: "window", bundle, args: [...args, "-ApplePersistenceIgnoreState", "YES"], err: "" });
const node = (bundle: string, ...args: string[]) => ({ code: 0, mode: "node", bundle, args, err: "" });

check("bare passe is the window", routed(), window("passe.cjs"));
check("--capture is the window, captured", routed("--capture", "/tmp/x.png"), window("passe.cjs", "--capture", "/tmp/x.png"));
check("a bare path still goes to the window", routed("/some/where"), window("passe.cjs", "/some/where"));

for (const flag of ["--print", "--usage", "--worktrees", "--palette", "--time"]) check(`${flag} runs as node`, routed(flag), node("passe.cjs", flag));
check("--log keeps its path", routed("--log", "/n"), node("passe.cjs", "--log", "/n"));
check("--time keeps its path", routed("--time", "/t"), node("passe.cjs", "--time", "/t"));
check("--guard is its own bundle, and takes nothing", routed("--guard", "x"), node("guard.cjs"));
check("handoff goes to the session cli", routed("handoff", "--repo", "/r", "--create-work-tree", "n"), node("session.cjs", "handoff", "--repo", "/r", "--create-work-tree", "n"));
check("move goes to the session cli", routed("move", "/w"), node("session.cjs", "move", "/w"));
check("open goes to the session cli", routed("open", "/w", "--resume", "s"), node("session.cjs", "open", "/w", "--resume", "s"));
check("schedule goes to the session cli, its command whole", routed("schedule", "gh pr checks 3586"), node("session.cjs", "schedule", "gh pr checks 3586"));
check("task goes to the session cli", routed("task", "done", "--message", "/tmp/done.md"), node("session.cjs", "task", "done", "--message", "/tmp/done.md"));
check("plugin goes to the session cli", routed("plugin", "list"), node("session.cjs", "plugin", "list"));
check("a plugin subcommand goes to the session cli", routed("merge", "gh pr merge 1", "--message", "/tmp/m.md"), node("session.cjs", "merge", "gh pr merge 1", "--message", "/tmp/m.md"));

function localeSeen(locale: Record<string, string>) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", SHOW_LOCALE: "1", ...locale };
  const [all, ctype, lang] = spawnSync(join(home, "bin/passe"), ["sessions"], { encoding: "utf8", env }).stdout.split("\n");
  return { all, ctype, lang };
}

check("no locale gets a UTF-8 character type, so tmux keeps the tabs in its output", localeSeen({}), { all: "", ctype: "en_US.UTF-8", lang: "" });
check("a C locale gets a UTF-8 character type", localeSeen({ LANG: "C" }), { all: "", ctype: "en_US.UTF-8", lang: "C" });
check("a non-UTF-8 LC_ALL is replaced, since it overrides LC_CTYPE", localeSeen({ LC_ALL: "C" }), { all: "en_US.UTF-8", ctype: "en_US.UTF-8", lang: "" });
check("a UTF-8 LANG is left alone", localeSeen({ LANG: "de_DE.UTF-8" }), { all: "", ctype: "", lang: "de_DE.UTF-8" });
check("a UTF-8 LC_CTYPE is left alone", localeSeen({ LC_CTYPE: "en_GB.utf8" }), { all: "", ctype: "en_GB.utf8", lang: "" });

const help = launch("--help");
check("--help exits 0 and says nothing on stderr", [help.code, help.err], [0, ""]);
check("-h is --help", launch("-h"), help);
const listed = ["--capture", "--print", "--usage", "--log", "--worktrees", "--palette", "--time", "--guard", "handoff", "move", "open", "schedule", "--repo", "--create-work-tree", "--agent", "--resume", "--message"];
check("help names every route", listed.filter((flag) => !help.out.includes(flag)), []);
check("help names no dead flag", ["--compose", "--notebooks", "--archived", "--relays"].filter((flag) => help.out.includes(flag)), []);
check("pace is no longer listed", help.out.includes("passe pace"), false);
check("takeover is no longer listed", help.out.includes("passe takeover"), false);
check("passe done is no longer listed", help.out.includes("passe done "), false);
check("passe task done is listed", help.out.includes("passe task done --message <file.md>"), true);
check("takeover fails without launching the window", launch("takeover"), {
  code: 2, out: "", err: "passe: takeover is no longer a command; Task ▸ Install Update installs the newest build from GitHub\n",
});
check("done fails without launching the window", launch("done", "note.md"), {
  code: 2, out: "", err: "passe: done is no longer a command; use passe task done --message <file.md>\n",
});

const app = join(home, "Passe.app/Contents");
mkdirSync(join(app, "MacOS"), { recursive: true });
writeFileSync(join(app, "MacOS/Electron"), '#!/bin/sh\nprintf "app\\n"\n', { mode: 0o755 });
mkdirSync(join(app, "Resources/passe/bin"), { recursive: true });
cpSync(join(repo, "bin/passe"), join(app, "Resources/passe/bin/passe"));
const inApp = spawnSync(join(app, "Resources/passe/bin/passe"), ["--print"], { encoding: "utf8" });
check("inside Passe.app the launcher runs the app's own Electron", inApp.stdout, "app\n");

check("a stale pacing report fails without launching the window", launch("pace", "report", "done"), {
  code: 2, out: "", err: "passe: pace is no longer a command\n",
});

for (const flag of ["--compose", "--notebooks", "--archived", "--relays", "--bogus", "-x"]) {
  const ran = launch(flag);
  check(`${flag} is refused in one line`, [ran.code, ran.out, ran.err.split("\n").length, ran.err.includes(flag), ran.err.includes("--help")], [2, "", 2, true, true]);
}

process.exit(fails ? 1 : 0);
