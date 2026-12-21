import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-received-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

try {
  const { receivedPrompt } = await import("./lifecycle.ts");
  const { transcriptFile } = await import("../plugins/claude/transcript.ts");
  const cwd = join(home, "work");
  const session = { agent: "claude", sessionId: "long", cwd } as Parameters<typeof receivedPrompt>[0];
  const file = transcriptFile(session.sessionId, cwd);
  mkdirSync(join(file, ".."), { recursive: true });
  const user = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
  const work = JSON.stringify({ type: "assistant", message: { role: "assistant", content: "x".repeat(10_000) } });
  writeFileSync(file, [user("handoff prompt"), ...Array(120).fill(work), user("latest message")].join("\n") + "\n");

  assert.equal(receivedPrompt(session, "handoff prompt"), true, "a successor that has worked past 512 KB still shows the prompt it started with");
  assert.equal(receivedPrompt(session, "latest message"), true, "a message pasted into a long session is found at its end");
  assert.equal(receivedPrompt(session, "never sent"), false);
  console.log("ok   a prompt is found at the start or the end of a transcript longer than the read window");
} finally {
  rmSync(home, { recursive: true, force: true });
}
