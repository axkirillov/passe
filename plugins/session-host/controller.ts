import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import type { HostEvent, Sent, Viewer } from "../../src/multiplexer-api.ts";

export type Controller = Viewer & { message(text: string): Promise<Sent> };

const firstScreenMs = 60_000;
const controlMs = 20_000;
const writeMs = 20_000;

export function controller(command: [string, string[]], env: NodeJS.ProcessEnv, event: (e: HostEvent) => void, disconnected: (note: string) => void): Controller {
  const client = spawn(...command, { env, stdio: "pipe" });
  const pending = new Map<number, { id: string; finish(result: Sent): void }>();
  let connected!: (result: Sent) => void;
  const attached = new Promise<Sent>(resolve => { connected = resolve; });
  let seq = -1, next = 0, closed = false, controlled = false, reason = "Viewer disconnected.";
  let pendingSize: { cols: number; rows: number } | undefined;
  let attachTimeout = setTimeout(() => fail("The session host did not send the first screen in time."), firstScreenMs);

  function close(note = "The viewer detached.") {
    if (closed) return;
    closed = true;
    clearTimeout(attachTimeout);
    connected({ ok: false, why: note });
    for (const request of pending.values()) request.finish({ ok: false, uncertain: true, why: "The host did not confirm the write. Check the run before sending again." });
    client.stdin.end();
    client.kill();
  }
  function fail(note: string) {
    if (closed) return;
    close(note);
    disconnected(note);
  }
  function write(request: number, op: string, args: object) {
    client.stdin.write(JSON.stringify({ request, op, args }) + "\n");
  }
  function send(op: string, args: object) {
    if (!closed && controlled) write(++next, op, args);
  }
  function resize(cols: number, rows: number) {
    const size = { cols: Math.min(320, cols), rows: Math.min(150, rows) };
    if (controlled) send("resize", size);
    else pendingSize = size;
  }
  client.on("error", error => fail(error.message));
  client.stdin.on("error", error => fail(error.message));
  client.stderr.on("data", data => { reason = String(data).trim().slice(0, 500); });
  client.on("close", () => fail(reason));
  createInterface({ input: client.stdout }).on("line", line => {
    if (closed) return;
    try {
      const frame = JSON.parse(line);
      if (frame.event) {
        const e: HostEvent = frame.event;
        if ((seq === -1 && e.type !== "snapshot") || !Number.isSafeInteger(e.seq) || e.seq <= seq) return fail("Invalid session-host snapshot sequence.");
        if (seq === -1) {
          clearTimeout(attachTimeout);
          attachTimeout = setTimeout(() => fail("The session host sent a screen but did not grant control."), controlMs);
        }
        seq = e.seq;
        event(e);
      } else if (frame.control === true && seq !== -1) {
        clearTimeout(attachTimeout);
        controlled = true;
        if (pendingSize) send("resize", pendingSize);
        pendingSize = undefined;
        connected({ ok: true });
      } else if (frame.control === false) {
        fail("The session host refused control.");
      } else if (frame.uncertain === true || frame.error === "Connection closed; operation outcome unknown") {
        fail("The session host disconnected before confirming the request.");
      } else if (pending.has(frame.request)) {
        const { id, finish } = pending.get(frame.request)!;
        if (typeof frame.error === "string") finish({ ok: false, why: frame.error });
        else if (frame.result?.id === id && frame.result?.delivery === "unconfirmed") finish({ ok: true });
        else fail("Invalid session-host message reply.");
      } else if (frame.error) fail(String(frame.error));
    } catch { fail("Invalid reply from session host."); }
  });

  async function waitForControl(): Promise<Sent> {
    if (controlled || closed) return attached;
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<Sent>(resolve => {
      timer = setTimeout(() => resolve({ ok: false, why: "Still waiting for terminal control. No message was sent." }), controlMs);
    });
    try { return await Promise.race([attached, expired]); }
    finally { clearTimeout(timer); }
  }

  async function message(text: string): Promise<Sent> {
    const ready = await waitForControl();
    if (!ready.ok) return ready;
    if (closed) return { ok: false, why: "The session host is no longer attached." };
    const request = ++next, id = randomUUID();
    return new Promise(resolve => {
      const timeout = setTimeout(() => fail("The session host did not confirm the write in time."), writeMs);
      pending.set(request, { id, finish(result) {
        clearTimeout(timeout);
        pending.delete(request);
        resolve(result);
      } });
      write(request, "message", { id, text });
    });
  }
  return { close, message, input: data => send("input", { data }), resize };
}
