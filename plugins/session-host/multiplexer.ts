import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { controller, type Controller } from "./controller.ts";

import type { AdapterContext, HostEvent, HostState, HostSupport, HostUpdate, MultiplexerPlugin } from "passe/plugin-api";

const exec = promisify(execFile);
const executable = "passe-session-host";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function runnerExitDetail(error: unknown): string {
  if (error instanceof SyntaxError) return " (the runner's reply was not readable)";
  const { code, status, signal } = (error ?? {}) as { code?: unknown; status?: unknown; signal?: unknown };
  const timedOut = code === "ETIMEDOUT" ? " after the timeout" : "";
  if (typeof signal === "string" && /^SIG[A-Z0-9]+$/.test(signal)) return ` (runner stopped by ${signal}${timedOut})`;
  if (Number.isInteger(status)) return ` (runner exit status ${status})`;
  if (typeof code === "string" && /^E[A-Z0-9]+$/.test(code)) return ` (${code})`;
  return "";
}

export const launchTraceCapability = "launch-trace";
export const readyRetryCapability = "ready-retry";
export const sealEndedWorkerCapability = "seal-ended-worker";
export const exitRetryCapability = "exit-retry";

export function supportFrom(out: string): HostSupport {
  try {
    const { capabilities } = JSON.parse(out) as { capabilities?: unknown };
    if (Array.isArray(capabilities) && capabilities.includes(launchTraceCapability)) {
      if (!capabilities.includes(readyRetryCapability)) return { state: "outdated", why: "does not retry a readiness report it could not save" };
      if (!capabilities.includes(sealEndedWorkerCapability)) return { state: "outdated", why: "cannot confirm a launch that failed after its agent started, so Retry is refused" };
      if (!capabilities.includes(exitRetryCapability)) return { state: "outdated", why: "does not retry an exit it could not save" };
      return { state: "current" };
    }
  } catch {}
  return { state: "outdated", why: "does not report launch tracing" };
}

export function nodeMissing(error: unknown): boolean {
  const { code, status, stderr } = (error ?? {}) as { code?: unknown; status?: unknown; stderr?: unknown };
  return (code === 127 || status === 127) && typeof stderr === "string" && /^env: .*\bnode\b/m.test(stderr);
}

const nodeMissingDetail = (machine: string) => `passe-session-host is installed on ${machine}, but Node is not on the PATH of the command Passe runs there.`;

export function supportFailure(error: unknown): HostSupport {
  const { code, stderr } = (error ?? {}) as { code?: unknown; stderr?: unknown };
  if (nodeMissing(error)) return { state: "unreachable", why: "could not find Node on its PATH" };
  if (code === 127) return { state: "outdated", why: "is not installed" };
  if (code === 1 && typeof stderr === "string" && stderr.startsWith("Usage: passe-session-host")) return { state: "outdated", why: "predates launch tracing" };
  return { state: "unreachable", why: `did not answer${runnerExitDetail({ ...(error as object), status: code })}` };
}

export const installScript = `set -eu
release=$1
hosts="$HOME/.local/share/passe/session-host"
bin="$HOME/.local/bin"
link="$bin/passe-session-host"
new="$hosts/$release"
if [ -e "$link" ] && [ ! -L "$link" ]; then
  echo "$link is not a symbolic link, so Passe leaves it alone. Replace it by hand." >&2
  exit 3
fi
mkdir -p "$hosts" "$bin"
work="$hosts/.incoming-$$"
mkdir -m 700 "$work"
trap 'rm -rf "$work"' EXIT
tar -xf - -C "$work"
if [ ! -d "$new" ]; then
  old=$(readlink -f "$link" 2>/dev/null || true)
  old=\${old%/bin/session-host.js}
  same=1
  for file in package.json package-lock.json binding.gyp native/peer.c; do
    [ -n "$old" ] && cmp -s "$work/$file" "$old/$file" || same=
  done
  if [ -n "$same" ] && [ -d "$old/node_modules" ] && [ -f "$old/build/Release/peer.node" ]; then
    cp -a "$old/node_modules" "$work/"
    mkdir -p "$work/build/Release"
    cp "$old/build/Release/peer.node" "$work/build/Release/"
  else
    (cd "$work" && npm ci --no-audit --no-fund) >&2
  fi
  mv "$work" "$new"
fi
ln -s "$new/bin/session-host.js" "$bin/.passe-session-host.$$"
mv -f "$bin/.passe-session-host.$$" "$link"
`;

const sourceExcludes = ["node_modules", "build", "test"];
const updateMs = 10 * 60_000;

function createHost({ hostAddress, hostLocation, hostDetail, hostLive, searchPath, taskHome, machineStateEnv, onMachine, runWords, sessionEnv, launchPrefix, unsettingSessionMarkers, withoutSessionMarkers }: AdapterContext) {
  function allocate(cwd: string): string {
    const address = hostAddress(randomUUID(), onMachine(cwd)?.machine);
    return unused(address, request("status", address));
  }

  async function allocateAsync(cwd: string): Promise<string> {
    const address = hostAddress(randomUUID(), onMachine(cwd)?.machine);
    return unused(address, await requestAsync("status", address));
  }

  function unused(address: string, state: HostState): string {
    if (state.phase !== "unknown-run") throw new Error(`Could not confirm an unused run UUID at ${address}; nothing was launched.`);
    return address;
  }

  function onGuest(machine: string, argv: string[]): [string, string[]] {
    const [runner, ...words] = runWords(machine, unsettingSessionMarkers(argv));
    if (!runner) throw new Error(`No runner is configured for ${machine}.`);
    return [runner, words];
  }

  function command(op: string, address: string, ...options: string[]): [string, string[]] {
    const { machine, id } = hostLocation(address);
    const args = [op, id, ...options];
    if (!machine) return [executable, args];
    const boot = op === "status" ? 'm=; b=; read -r m < /etc/machine-id 2>/dev/null; read -r b < /proc/sys/kernel/random/boot_id 2>/dev/null; printf "%s %s\\n" "$m" "$b"; ' : "";
    return onGuest(machine, ["sh", "-c", `${boot}export PATH="$HOME/.local/bin:$PATH"; exec passe-session-host "$@"`, executable, ...args]);
  }

  function environment(): NodeJS.ProcessEnv {
    const env = withoutSessionMarkers(process.env);
    for (const key of ["TMUX", "TMUX_PANE", "ZELLIJ", "ZELLIJ_PANE_ID", "ZELLIJ_SESSION_NAME", "ELECTRON_RUN_AS_NODE"]) delete env[key];
    return { ...env, PATH: searchPath(), SESSION_HOST_STATE: join(taskHome(), "host-runs") };
  }

  function response(op: string, address: string, out: string): HostState {
    if (op !== "status" || !hostLocation(address).machine) return JSON.parse(out);
    const split = out.indexOf("\n");
    const [machineId, bootId] = out.slice(0, split).split(" ");
    const state: HostState = JSON.parse(out.slice(split + 1));
    return machineId && /^[a-f0-9]{32}$/.test(machineId) && bootId && uuid.test(bootId)
      ? { ...state, guestBoot: { machineId, bootId } } : state;
  }

  function failed(op: string, address: string, error: unknown): never {
    const { machine } = hostLocation(address);
    const { code, status } = error as { code?: string | number; status?: number };
    if (nodeMissing(error)) throw new Error(nodeMissingDetail(machine ?? "the local machine"));
    if ((!machine && code === "ENOENT") || status === 127 || code === 127) {
      throw new Error(`Install passe-session-host on ${machine ?? "the local machine"} and make sure its runner can find it.`);
    }
    if (machine) throw new Error(`Could not confirm ${op} on ${machine} for ${address}${runnerExitDetail(error)}.`);
    throw error;
  }

  function unanswered(address: string, error: unknown): HostState {
    const { machine } = hostLocation(address);
    if (!machine || !nodeMissing(error)) return failed("status", address, error);
    const machineProblem = nodeMissingDetail(machine);
    return { phase: "outcome-unknown", reason: machineProblem, machineProblem };
  }

  const requestMs = (op: string) => op === "status" ? 5_000 : 20_000;

  function request(op: string, address: string, spec?: object): HostState {
    const [file, args] = command(op, address);
    try {
      const out = execFileSync(file, args, { cwd: "/", env: environment(), input: spec && JSON.stringify(spec), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: requestMs(op), killSignal: "SIGKILL" });
      return response(op, address, out);
    } catch (error) { return failed(op, address, error); }
  }

  async function requestAsync(op: string, address: string, spec?: object): Promise<HostState> {
    const [file, args] = command(op, address);
    try {
      const result = exec(file, args, { cwd: "/", env: environment(), encoding: "utf8", timeout: requestMs(op), killSignal: "SIGKILL" });
      result.child.stdin?.on("error", () => {});
      result.child.stdin?.end(spec && JSON.stringify(spec));
      return response(op, address, (await result).stdout);
    } catch (error) {
      if (error instanceof SyntaxError) return failed(op, address, error);
      const { code } = error as { code?: unknown };
      return failed(op, address, Object.assign(error as Error, typeof code === "number" ? { status: code } : {}));
    }
  }

  async function inspectAsync(address: string, signal: AbortSignal): Promise<HostState> {
    const [file, args] = command("status", address);
    try {
      const result = exec(file, args, { cwd: "/", env: environment(), encoding: "utf8", signal, killSignal: "SIGKILL" });
      result.child.stdin?.end();
      return response("status", address, (await result).stdout);
    } catch (error) { return unanswered(address, error); }
  }

  function inspectHost(address: string): HostState {
    try { return request("status", address); }
    catch (error) { return { phase: "outcome-unknown", reason: (error as Error).message }; }
  }

  function sealLaunch(address: string): HostState {
    const state = request("status", address);
    return state.phase === "outcome-unknown" ? request("seal", address) : state;
  }

  function launchSpec(address: string, cwd: string, argv: string[], env: Record<string, string>) {
    const { machine } = hostLocation(address);
    const at = onMachine(cwd);
    if (at?.machine !== machine) throw new Error("The run address does not match the worktree machine.");
    const childEnv = machine ? { ...env, ...sessionEnv(machine), ...machineStateEnv(machine, env) } : env;
    const command = machine ? [...launchPrefix(machine), ...argv] : argv;
    return { cwd: at?.inside ?? cwd, argv: command, env: { ...childEnv, PASSE_HOST_ADDRESS: address }, cols: 100, rows: 30 };
  }

  function launched(state: HostState): HostState {
    if (!hostLive(state)) throw new Error(hostDetail(state));
    return state;
  }

  const launchHost = (address: string, cwd: string, argv: string[], env: Record<string, string>) =>
    launched(request("launch", address, launchSpec(address, cwd, argv, env)));

  const launchAsync = async (address: string, cwd: string, argv: string[], env: Record<string, string>) =>
    launched(await requestAsync("launch", address, launchSpec(address, cwd, argv, env)));

  function stopHost(address: string): boolean {
    const before = inspectHost(address);
    if (before.phase === "ended") return true;
    if (!hostLive(before)) return false;
    if (before.phase !== "stopping" && request("stop", address).phase !== "stopping") return false;
    const until = Date.now() + 1500;
    do {
      const state = inspectHost(address);
      if (state.phase === "ended") return true;
      if (state.phase !== "stopping") return false;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    } while (Date.now() < until);
    return false;
  }

  async function inspectOrUnknown(address: string): Promise<HostState> {
    try { return await requestAsync("status", address); }
    catch (error) { return { phase: "outcome-unknown", reason: (error as Error).message }; }
  }

  async function stopAsync(address: string): Promise<boolean> {
    const before = await inspectOrUnknown(address);
    if (before.phase === "ended") return true;
    if (!hostLive(before)) return false;
    if (before.phase !== "stopping" && (await requestAsync("stop", address)).phase !== "stopping") return false;
    const until = Date.now() + 1500;
    do {
      const state = await inspectOrUnknown(address);
      if (state.phase === "ended") return true;
      if (state.phase !== "stopping") return false;
      await delay(50);
    } while (Date.now() < until);
    return false;
  }

  async function hostSupport(machine: string): Promise<HostSupport> {
    try {
      const [file, args] = onGuest(machine, ["sh", "-c", 'export PATH="$HOME/.local/bin:$PATH"; exec passe-session-host capabilities', executable]);
      const result = exec(file, args, { cwd: "/", env: environment(), encoding: "utf8", timeout: 5_000, killSignal: "SIGKILL" });
      result.child.stdin?.end();
      return supportFrom((await result).stdout);
    } catch (error) { return supportFailure(error); }
  }

  async function updateHost(machine: string, source: string, release: string): Promise<HostUpdate> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(release)) return { ok: false, why: `${release} is not a usable release name.` };
    let file: string, args: string[];
    try { [file, args] = onGuest(machine, ["sh", "-c", installScript, "passe-host-install", release]); }
    catch (error) { return { ok: false, why: (error as Error).message }; }
    const pack = spawn("tar", ["-c", "-C", source, ...sourceExcludes.flatMap(name => ["--exclude", name]), "."], { env: { ...environment(), COPYFILE_DISABLE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    const install = spawn(file, args, { cwd: "/", env: environment(), stdio: ["pipe", "ignore", "pipe"] });
    let said = "";
    const keep = (data: Buffer) => { said = (said + String(data)).slice(-2000); };
    pack.stderr.on("data", keep);
    install.stderr.on("data", keep);
    install.stdin.on("error", () => {});
    pack.stdout.pipe(install.stdin);
    const timer = setTimeout(() => { pack.kill("SIGKILL"); install.kill("SIGKILL"); }, updateMs);
    const ended = (child: ReturnType<typeof spawn>) => new Promise<number | null>(done => {
      child.once("error", error => { keep(Buffer.from(`${error.message}\n`)); done(null); });
      child.once("close", code => done(code));
    });
    const [packed, installed] = await Promise.all([ended(pack), ended(install)]);
    clearTimeout(timer);
    const tail = said.trim().split("\n").slice(-5).join("\n");
    if (packed !== 0) return { ok: false, why: `Could not pack the session host from ${source}.${tail ? `\n${tail}` : ""}` };
    if (installed !== 0) return { ok: false, why: `The install on ${machine} failed${installed === null ? " or timed out" : ` with exit status ${installed}`}.${tail ? `\n${tail}` : ""}` };
    const after = await hostSupport(machine);
    return after.state === "current" ? { ok: true } : { ok: false, why: `The new host on ${machine} ${after.why}.` };
  }

  const viewers = new Map<string, Controller>();

  function attachHost(address: string, event: (e: HostEvent) => void, disconnected: (note: string) => void) {
    if (viewers.has(address)) throw new Error("This run already has a viewer.");
    const viewer = controller(command("attach", address, "--control"), environment(), event, note => { forget(); disconnected(note); });
    function forget() { if (viewers.get(address) === viewer) viewers.delete(address); }
    viewers.set(address, viewer);
    return { input: viewer.input, resize: viewer.resize, close() { forget(); viewer.close(); } };
  }

  async function sendMessage(address: string, text: string) {
    const viewer = viewers.get(address);
    if (viewer) return viewer.message(text);
    const temporary = controller(command("attach", address, "--control"), environment(), () => {}, () => {});
    try { return await temporary.message(text); }
    finally { temporary.close(); }
  }

  return { kind: "run" as const, allocate, allocateAsync, inspect: inspectHost, inspectAsync, sealLaunch, launch: launchHost, launchAsync, stop: stopHost, stopAsync, attach: attachHost, sendMessage, hostSupport, updateHost };
}

export const multiplexerPlugin = { id: "session-host", version: 1, create: createHost } satisfies MultiplexerPlugin;
