import assert from "node:assert/strict";

import { pageFile, pageHandlers, pageMessageOf } from "./plugin-page.ts";

assert.equal(pageFile("/plugins/editor", "page/settings.html"), "/plugins/editor/page/settings.html");
assert.equal(pageFile("/plugins/editor", "../other/page.html"), undefined, "a page outside the plugin's folder is refused");
assert.equal(pageFile("/plugins/editor", "/etc/passwd"), undefined);
assert.equal(pageFile("/plugins/editor", ""), undefined);
assert.equal(pageFile("/plugins/editor", "."), undefined);
console.log("ok   a plugin page must be a file inside the plugin's folder");

assert.deepEqual(pageMessageOf({ channel: "save", data: { key: "models" } }), { channel: "save", data: { key: "models" } });
assert.equal(pageMessageOf({ channel: "Save" }), undefined);
assert.equal(pageMessageOf({ channel: 3 }), undefined);
assert.equal(pageMessageOf("save"), undefined);
console.log("ok   page messages need a lowercase channel");

const handlers = pageHandlers();
handlers.on("double", (data) => (data as number) * 2);
handlers.on("fail", () => {
  throw new Error("no such file");
});
assert.deepEqual(await handlers.answer({ channel: "double", data: 4 }), { ok: true, value: 8 });
assert.deepEqual(await handlers.answer({ channel: "fail" }), { ok: false, why: "no such file" });
assert.deepEqual(await handlers.answer({ channel: "missing" }), { ok: false, why: "The plugin does not answer missing." });
let closed = 0;
handlers.onClose(() => closed++);
handlers.onClose(() => {
  throw new Error("ignored");
});
handlers.closed();
handlers.closed();
assert.equal(closed, 1, "close handlers run once");
console.log("ok   a page's messages reach the plugin's handlers and close runs once");
