import assert from "node:assert/strict";
import { settingsOf } from "./settings.ts";

assert.equal(settingsOf(false), false);
const config = settingsOf({ everySeconds: 30, jql: " recent " });
assert.ok(config);
assert.equal(config.jql, "recent");
assert.equal(config.everySeconds, 30);
assert.equal(config.keepEdited, true);
assert.deepEqual(settingsOf({ keepEdited: false }, config), { ...config, keepEdited: false });
assert.throws(() => settingsOf({ keepEdited: 0 }));
for (const value of [true, null, [], { jql: 4 }, { sprintJql: "" }, { firstJql: "  " }, { everySeconds: 0 }, { everySeconds: "1" }, { other: false }]) {
  assert.throws(() => settingsOf(value));
}
