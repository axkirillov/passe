import assert from "node:assert/strict";
import { invocation } from "./fixture-tmux.ts";

const previous = process.env.PASSE_TMUX;
process.env.PASSE_TMUX = "/fixture with spaces/tmux";

try {
  for (const action of ["new-session", "start-server"]) {
    const args = [action, "-d", "-s", "probe", "-c", "/directory with spaces", "literal '$HOME'; value"];
    const original = [...args];
    assert.deepEqual(invocation(args, "darwin"), {
      file: "/usr/sbin/taskpolicy",
      args: ["-a", process.env.PASSE_TMUX, "-u", ...args],
    });
    assert.deepEqual(args, original);
    for (const platform of ["linux", "freebsd", "win32"] as const) {
      assert.deepEqual(invocation(args, platform), { file: process.env.PASSE_TMUX, args: ["-u", ...args] });
    }
  }

  for (const action of ["list-panes", "has-session", "new-window", "send-keys", "switch-client", "kill-pane"]) {
    const args = [action, "-t", "probe"];
    assert.deepEqual(invocation(args, "darwin"), { file: process.env.PASSE_TMUX, args: ["-u", ...args] });
  }

  assert.deepEqual(invocation([], "darwin"), { file: process.env.PASSE_TMUX, args: ["-u"] });
  console.log("tmux server launches use application scheduling on macOS; every call asks tmux for UTF-8 output");
} finally {
  if (previous === undefined) delete process.env.PASSE_TMUX;
  else process.env.PASSE_TMUX = previous;
}
