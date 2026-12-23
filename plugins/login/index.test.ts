import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import type { PluginCliApi } from "passe/plugin-api";
import { run, settings } from "./commands.ts";
import { loginPlugin } from "./index.ts";

const taskHome = mkdtempSync(join(tmpdir(), "passe-login-"));
const file = pathToFileURL(join(taskHome, "plugin.json"));
const entry = { label: "Team", check: ["check"], login: ["sign-in"], group: "team" };
const config = { a: entry, b: { ...entry, label: "Other profile" }, c: { ...entry, group: "other" } };
const save = (data: unknown) => writeFileSync(file, JSON.stringify(data));

const unexpected = (): never => { throw new Error("unexpected request"); };
const context = {
  taskHome, sessionId: "session", file: "card.md", session: async () => undefined, update() {},
  openUrl: unexpected, replyAndClose: unexpected, text: unexpected,
  decline: unexpected, pausedUntil: unexpected, queue: unexpected, complete: unexpected, endTarget: unexpected, endTask: unexpected,
};

async function scenario(mode: "login" | "cancel" | "unchanged" | "failed" | "invalid" | "changed" | "refreshed") {
  save(config);
  const calls: string[] = [];
  let valid = false;
  const { cli, askCard } = loginPlugin(file, async ({ name }, action) => {
    calls.push(name + " " + action);
    if (action === "check") return valid;
    if (mode === "failed") return false;
    valid = mode !== "invalid";
    return true;
  });
  const api: PluginCliApi = {
    taskHome, caller: () => { throw new Error("unexpected lookup"); },
    async ask({ data, kind }) {
      calls.push("ask");
      assert.equal(kind, "login");
      assert.deepEqual(Object.keys(data as object).sort(), ["id", "name"]);
      if (mode === "unchanged") return 0;
      let status = 0;
      const card = askCard.open({
        ...context, data,
        session: async () => ({ sessionId: context.sessionId, cwd: taskHome, worktree: "staging", named: "Review deployment" }),
        decline: async () => ({ ok: true }),
        async complete(start) {
          assert.ok(card.face().buttons.every(button => button.disabled));
          status = (await start()).ok ? 0 : 1;
          return { ok: true };
        },
      });
      await Promise.resolve();
      const face = card.face();
      assert.equal(face.heading, "Team");
      assert.equal(face.prompt?.requester, "Review deployment");
      assert.equal(face.prompt?.icon, "key");
      assert.deepEqual(face.buttons.map(button => button.label), ["Cancel", "Log in"]);
      assert.equal(face.buttons[1].tone, "primary");
      if (mode === "changed") save({ a: { ...entry, login: ["replacement"] } });
      if (mode === "refreshed") valid = true;
      const answer = await card.press(mode === "cancel" ? "cancel" : "login");
      assert.equal(answer.ok, mode !== "changed");
      if (mode === "changed") {
        assert.equal(card.face().prompt?.icon, "clock");
        assert.deepEqual(card.face().buttons, [{ id: "cancel", label: "Dismiss" }]);
        assert.ok((await card.press("cancel")).ok);
      }
      if (mode !== "cancel") assert.equal((await card.press("login")).ok, false);
      return status;
    },
  };
  const request = (name: string) => cli.run([name], api);
  const statuses = await Promise.all([request("a"), request("a"), request("b")]);
  const ok = mode === "login" || mode === "refreshed";
  assert.deepEqual(statuses, ok ? [0, 0, 0] : [1, 1, 1], mode);
  assert.equal(calls.filter(c => c === "ask").length, 1);
  assert.equal(calls.filter(c => c.endsWith(" login")).length, ["login", "failed", "invalid"].includes(mode) ? 1 : 0);
  assert.deepEqual(readdirSync(join(taskHome, "login-requests")), []);
  if (ok) {
    assert.ok(calls.includes("b check"));
    calls.length = 0;
    assert.equal(await request("a"), 0);
    assert.deepEqual(calls, ["a check"]);
    valid = false;
    assert.equal(await request("a"), 0);
    assert.ok(calls.includes("ask"));
  }
}

try {
  for (const mode of ["login", "cancel", "unchanged", "failed", "invalid", "changed", "refreshed"] as const) await scenario(mode);

  save(config);
  const { cli, askCard } = loginPlugin(file, async () => false);
  const api = { taskHome, caller: unexpected, ask: unexpected };
  for (const args of [[], ["unknown"], ["a", "command"], ["../a"], ["constructor"]]) {
    await assert.rejects(async () => cli.run(args, api), /Usage/);
  }
  assert.equal(await cli.run(["--list"], api), 0);
  const forged = askCard.open({ ...context, data: { name: "a", id: "../a", login: ["other"] } });
  assert.equal(forged.face().prompt?.requester, undefined);
  assert.deepEqual(forged.face().buttons, [{ id: "cancel", label: "Dismiss" }]);
  assert.equal((await forged.press("login")).ok, false);

  const abandoned = join(taskHome, "login-requests", "team");
  mkdirSync(abandoned);
  writeFileSync(join(abandoned, "99999999-" + "0".repeat(64) + "-" + "0".repeat(36)), "");
  let cards = 0;
  let unblock!: () => void;
  const paused = new Promise<void>(resolve => { unblock = resolve; });
  const blocked = cli.run(["a"], { ...api, ask: async () => { cards++; await paused; return 0; } });
  assert.equal(await cli.run(["c"], { ...api, ask: async () => { cards++; return 0; } }), 1);
  assert.equal(cards, 2);
  unblock();
  assert.equal(await blocked, 1);

  const script = `
    import { loginPlugin } from "${new URL("./index.ts", import.meta.url).href}";
    const { cli } = loginPlugin(new URL(process.argv[1]), async () => false);
    const ask = () => new Promise(resolve => {
      process.stdin.once("data", () => resolve(0));
      console.log("ready");
    });
    process.exitCode = await cli.run(["a"], { taskHome: process.argv[2], ask }) === 1 ? 0 : 1;
  `;
  const child = execFile(process.execPath, ["--input-type=module", "-e", script, file.href, taskHome], { timeout: 10000 });
  const exit = once(child, "close");
  const ready = await Promise.race([once(child.stdout!, "data"), exit.then(() => [])]);
  assert.match(String(ready[0]), /ready/);
  const follower = cli.run(["a"], api);
  child.stdin!.end("cancel");
  assert.equal(await follower, 1);
  assert.equal((await exit)[0], 0);

  for (const bad of [null, [], { "../x": entry }, { a: { ...entry, check: "bad" } }, { a: { ...entry, login: [] } }]) {
    save(bad);
    assert.throws(() => settings(file));
  }
  save({ ...config, keys: { login: "l", cancel: "y" } });
  assert.equal(settings(file).has("keys"), false, "the card's keymap is not a login");
  assert.ok(settings(file).has("a"));
  save(config);
  const login = settings(file).get("a")!;
  const check = [process.execPath, "-e", 'console.error("Session expired"); process.exit(1)'];
  assert.equal(await run({ ...login, check, expiredWhen: ["EXPIRED"] }, "check"), false);
  await assert.rejects(run({ ...login, check, expiredWhen: ["unknown"] }, "check"), /without indicating/);
  await assert.rejects(run({ ...login, login: [join(taskHome, "missing")] }, "login"), /Could not start/);
  assert.equal(await run({ ...login, check: [process.execPath, "-e", "process.exit(0)"] }, "check"), true);
} finally {
  rmSync(taskHome, { recursive: true, force: true });
}
