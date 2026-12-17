import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.RELAY_QUEUE_DIR = join(mkdtempSync(join(tmpdir(), "passe-presence-")), "queue");

const { relaysOwnWindow } = await import("./presence.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const electron = "/Users/x/repos/axkirillov/relay/node_modules/.pnpm/electron@43.3.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";

check(
  "relay putting a window of its own up",
  relaysOwnWindow([electron, "--allow-file-access-from-files", "--enable-avfoundation", "/Users/x/repos/axkirillov/relay/dist/shell.cjs"]),
  true,
);

check("a second pass is a person", relaysOwnWindow([electron, "/Users/x/repos/axkirillov/passe/dist/passe.cjs"]), false);
check("a second pass with a flag", relaysOwnWindow([electron, "/Users/x/repos/axkirillov/passe/dist/passe.cjs", "--capture", "/tmp/passe.png"]), false);
check("nothing at all", relaysOwnWindow([]), false);
check("a directory of that name", relaysOwnWindow([electron, "/Users/x/shell.cjs.bak"]), false);

process.exit(fails ? 1 : 0);
