import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { loginPlugin } from "../plugins/login/index.ts";
import { writeAsk } from "./ask.ts";
import { openCard } from "./card-document.ts";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP login UI: Electron needs a display");
  process.exit(0);
}

execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
const home = mkdtempSync(join(tmpdir(), "passe-login-ui-"));
const queue = join(home, "queue");
process.env.RELAY_QUEUE_DIR = queue;
const taskHome = join(home, "task");
const plugin = join(taskHome, "plugins", "login");
const config = join(plugin, "plugin.json");
const label = "Team " + "profile".repeat(25);
mkdirSync(queue);
cpSync("plugins/login", plugin, { recursive: true });
seedModels(taskHome);
writeFileSync(join(plugin, "package.json"), '{"type":"module"}');
writeFileSync(config, JSON.stringify({ team: { label, check: ["false"], login: ["false"] } }));
const electron = createRequire(import.meta.url)("electron") as string;
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, PASSE_HEADLESS: "1", RELAY_BIN: "" },
});
let output = "";
let errors = "";
child.stdout.on("data", chunk => { output += chunk; });
child.stderr.on("data", chunk => { errors += chunk; });
async function wait(read: () => boolean | Promise<boolean>) {
  const end = Date.now() + 20000;
  while (Date.now() < end && child.exitCode === null) {
    if (await read()) return;
    await pause(50);
  }
  assert.fail(`Login UI did not settle. ${output.slice(-800)}\n${errors}`);
}
async function ask(view: string, js: string) {
  const at = output.length;
  const prefix = `ASK ${view} `;
  child.stdin.write(`ask ${view} ${js}\n`);
  await wait(() => output.slice(at).split("\n").some(line => line.startsWith(prefix)));
  return JSON.parse(output.slice(at).split("\n").find(line => line.startsWith(prefix))!.slice(prefix.length));
}
const card = (js: string) => ask("askCard", js);
try {
  const { cli } = loginPlugin(pathToFileURL(config), async () => false);
  const status = await cli.run(["team"], {
    taskHome, caller: () => assert.fail(),
    async ask({ kind, message, data }) {
      const source = writeAsk(kind, { sessionId: "fixture" }, message, new Date(), data);
      const opened = await openCard(source, taskHome, taskHome);
      try {
        await wait(async () => await card('document.querySelector("#prompt")?.dataset.icon === "key"') === true);
        assert.equal(await card('document.querySelector("#subject").textContent'), label);
        assert.equal(await card('document.querySelector("#prompt").scrollWidth <= document.querySelector("#prompt").clientWidth'), true);
        assert.equal(await card('document.querySelector("#requester").hidden'), true);
        assert.deepEqual(await card('Array.from(document.querySelectorAll("#choices button"), b => b.innerText)'), ["Cancel", "Log in"]);
        await wait(async () => String(await ask("doc", 'window.relayText?.() ?? ""')).length > 0);
        writeFileSync(config, "{}");
        await card('(document.querySelector("#choices [data-tone=primary]").click(), true)');
        await wait(async () => await card('document.querySelector("#prompt").dataset.icon === "clock"') === true);
        assert.equal(await card('document.querySelector("#choices").innerText'), "Dismiss");
        await card('(document.querySelector("#choices button").click(), true)');
        assert.equal(await opened.answer, "no changes — the human accepted the document as written\n");
        assert.ok(existsSync(source + ".declined"));
      } finally {
        opened.close();
      }
      return 1;
    },
  });
  assert.equal(status, 1);
  console.log("ok   a changed login becomes dismiss-only and answers the card without the Relay executable");
} finally {
  child.stdin.end("quit\n");
  if (child.exitCode === null) await Promise.race([once(child, "exit"), pause(3000, undefined, { ref: false })]);
  if (child.exitCode === null) child.kill();
  rmSync(home, { recursive: true, force: true });
}
