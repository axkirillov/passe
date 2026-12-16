import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function standInRelay(dir: string): string {
  const relay = join(dir, "relay.mjs");
  writeFileSync(relay, `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
const source = process.argv[2];
const original = readFileSync(source, "utf8");
const ticket = join(process.env.RELAY_QUEUE_DIR, Date.now() + "-" + process.pid + ".json");
const escaped = original.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const page = '<textarea id="text">' + escaped + '</textarea><button id="accept" onclick="fetch(\\'/accept\\', { method: \\'POST\\', body: document.getElementById(\\'text\\').value })">Send</button>';
function unified(edited) {
  if (edited === original) return "";
  const dir = mkdtempSync(join(tmpdir(), "relay-diff-"));
  writeFileSync(join(dir, "before"), original);
  writeFileSync(join(dir, "after"), edited);
  try { return execFileSync("diff", ["-u", "-L", "a/answer.md", "-L", "b/answer.md", join(dir, "before"), join(dir, "after")], { encoding: "utf8" }); }
  catch (e) { return e.stdout; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
const server = createServer((request, response) => {
  if (request.method !== "POST") {
    response.writeHead(200, { "content-type": "text/html" });
    return response.end(page);
  }
  let edited = "";
  request.setEncoding("utf8").on("data", (chunk) => { edited += chunk; }).on("end", () => {
    response.end();
    rmSync(ticket, { force: true });
    process.stdout.write(unified(edited), () => process.exit(0));
  });
});
process.on("SIGTERM", () => { rmSync(ticket, { force: true }); process.exit(1); });
server.listen(0, "127.0.0.1", () => {
  writeFileSync(ticket, JSON.stringify({ pid: process.pid, since: Date.now(), url: "http://127.0.0.1:" + server.address().port + "/", source }));
});
`);
  chmodSync(relay, 0o755);
  return relay;
}
