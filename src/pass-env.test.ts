import assert from "node:assert/strict";

import { passEnv } from "./pass-env.ts";

assert.equal(passEnv("TMUX", { PASSE_TMUX: "/new" }), "/new");
assert.equal(passEnv("TMUX", { THEPASS_TMUX: "/old" }), undefined);
assert.equal(passEnv("TMUX", { PODIUM_TMUX: "/older" }), undefined);
assert.equal(passEnv("TASK_ROUND", { PASSE_TASK_ROUND: "" }), "");
console.log("only a PASSE_ variable is read, and an empty one is still set");
