import assert from "node:assert/strict";
import { commandParts } from "./command-parts.ts";

const url = "https://github.com/example-org/admin-service/pull/3969";
const flags = "--squash --match-head-commit a7ba914c42aa1961e73434938b620739f420e02b";
assert.deepEqual(commandParts(`gh pr merge ${url} ${flags}`), [
  { role: "invocation", text: "gh pr merge" }, { text: " " }, { role: "reference", text: url },
  { text: " " }, { role: "arguments", text: flags },
]);
for (const command of [`gh pr merge  ${url}   ${flags}`, `gh pr merge ${url}`, `gh pr merge 3969 ${flags}`, "git merge main"]) {
  assert.equal(commandParts(command).map(part => part.text).join(""), command);
}
for (const command of [`gh pr merge '${url}' --squash`, "git status && git merge --ff-only main", "git status\ngit merge main"]) {
  assert.deepEqual(commandParts(command), [{ text: command }]);
}
console.log("ok   visual grouping keeps the exact shell text, including spaces, quotes and compound commands");
