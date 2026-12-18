import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { controller, type Controller } from "./controller.ts";

import type { AdapterContext, HostEvent, HostState, HostSupport, HostUpdate, LaunchTrace, MultiplexerPlugin } from "../../src/multiplexer-api.ts";

const exec = promisify(execFile);
const executable = "passe-session-host";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const hostAddress = (id: string, machine?: string) => `session-host/${machine ? `machine/${encodeURIComponent(machine)}` : "local"}/${id}`;

export function hostLocation(address: string): { id: string; machine?: string } {
  const parts = address.split("/");
  const id = parts.at(-1)!;
  if (parts[0] === "session-host" && uuid.test(id)) {
    if (parts.length === 3 && parts[1] === "local") return { id };
    if (parts.length === 4 && parts[1] === "machine" && parts[2]) {
      const machine = decodeURIComponent(parts[2]);
      if (hostAddress(id, machine) === address) return { id, machine };
    }
  }
  throw new Error("Expected a session-host address with a machine and run UUID.");
}

export function launchTraceDetail(trace?: LaunchTrace): string {
  if (!trace) return "";
  const parts = [];
  if (typeof trace.stage === "string" && /^[a-z-]+$/.test(trace.stage)) parts.push(`last launch stage ${trace.stage}`);
  if (Number.isInteger(trace.exitCode)) parts.push(`worker exit code ${trace.exitCode}`);
  if (typeof trace.signal === "string" && /^SIG[A-Z0-9]+$/.test(trace.signal)) parts.push(`worker signal ${trace.signal}`);
  if (typeof trace.error === "string" && /^(E[A-Z0-9]+|unknown)$/.test(trace.error)) parts.push(`worker spawn error ${trace.error}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

export function hostPhaseDetail(state: HostState): string {
  if (state.phase === "ended") return `exited (code ${state.exitCode}, signal ${state.signal ?? "none"})`;
  if (state.phase === "launch-error") return `launch failed: ${state.reason ?? "unknown error"}${launchTraceDetail(state.launch)}`;
  return state.phase === "outcome-unknown" || state.phase === "unknown-run" ? `${state.phase}: ${state.reason ?? "no confirmed exit"}${launchTraceDetail(state.launch)}` : state.phase;
}

export function runnerExitDetail(error: unknown): string {
  if (error instanceof SyntaxError) return " (the runner's reply was not readable)";
  const { code, status, signal } = (error ?? {}) as { code?: unknown; status?: unknown; signal?: unknown };
  const timedOut = code === "ETIMEDOUT" ? " after the timeout" : "";
  if (typeof signal === "string" && /^SIG[A-Z0-9]+$/.test(signal)) return ` (runner stopped by ${signal}${timedOut})`;
  if (Number.isInteger(status)) return ` (runner exit status ${status})`;
  if (typeof code === "string" && /^E[A-Z0-9]+$/.test(code)) return ` (${code})`;
  return "";
}

export function hostDetail(state: HostState): string {
  const phase = hostPhaseDetail(state);
  const ready = state.ready ? "readiness reported" : "readiness not reported";
  if (state.phase === "ended") return `${ready} · ${phase}`;
  if (state.phase === "started" || state.phase === "ready" || state.phase === "stopping") return `${phase} · ${ready}`;
  return phase;
}

export const launchTraceCapability = "launch-trace";

export function supportFrom(out: string): HostSupport {
  try {
    const { capabilities } = JSON.parse(out) as { capabilities?: unknown };
    if (Array.isArray(capabilities) && capabilities.includes(launchTraceCapability)) return { state: "current" };
  } catch {}
  return { state: "outdated", why: "does not report launch tracing" };
}

export function supportFailure(error: unknown): HostSupport {
  const { code, stderr } = (error ?? {}) as { code?: unknown; stderr?: unknown };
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

export const hostLive = (s: HostState) => ["started", "ready", "stopping"].includes(s.phase) && Number.isSafeInteger(s.pid) && s.pid! > 0;

function createHost({ searchPath, taskHome, machineStateEnv, onMachine, runWords, sessionEnv, launchPrefix, unsettingSessionMarkers, withoutSessionMarkers }: AdapterContext) {
  function allocate(cwd: string): string {
    const address = hostAddress(randomUUID(), onMachine(cwd)?.machine);
    if (request("status", address).phase !== "unknown-run") throw new Error(`Could not confirm an unused run UUID at ${address}; nothing was launched.`);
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
    if ((!machine && code === "ENOENT") || status === 127 || code === 127) {
      throw new Error(`Install passe-session-host on ${machine ?? "the local machine"} and make sure its runner can find it.`);
    }
    if (machine) throw new Error(`Could not confirm ${op} on ${machine} for ${address}${runnerExitDetail(error)}.`);
    throw error;
  }

  function request(op: string, address: string, spec?: object): HostState {
    const [file, args] = command(op, address);
    try {
      const out = execFileSync(file, args, { cwd: "/", env: environment(), input: spec && JSON.stringify(spec), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: op === "status" ? 5_000 : 20_000, killSignal: "SIGKILL" });
      return response(op, address, out);
    } catch (error) { return failed(op, address, error); }
  }

  async function inspectAsync(address: string, signal: AbortSignal): Promise<HostState> {
    const [file, args] = command("status", address);
    try {
      const result = exec(file, args, { cwd: "/", env: environment(), encoding: "utf8", signal, killSignal: "SIGKILL" });
      result.child.stdin?.end();
      return response("status", address, (await result).stdout);
    } catch (error) { return failed("status", address, error); }
  }

  function inspectHost(address: string): HostState {
    try { return request("status", address); }
    catch (error) { return { phase: "outcome-unknown", reason: (error as Error).message }; }
  }

  function sealLaunch(address: string): HostState {
    const state = request("status", address);
    return state.phase === "outcome-unknown" ? request("seal", address) : state;
  }

  function launchHost(address: string, cwd: string, argv: string[], env: Record<string, string>): HostState {
    const { machine } = hostLocation(address);
    const at = onMachine(cwd);
    if (at?.machine !== machine) throw new Error("The run address does not match the worktree machine.");
    const childEnv = machine ? { ...env, ...sessionEnv(machine), ...machineStateEnv(machine, env) } : env;
    const command = machine ? [...launchPrefix(machine), ...argv] : argv;
    const state = request("launch", address, { cwd: at?.inside ?? cwd, argv: command, env: { ...childEnv, PASSE_HOST_ADDRESS: address }, cols: 100, rows: 30 });
    if (!hostLive(state)) throw new Error(hostDetail(state));
    return state;
  }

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

  return { kind: "run" as const, allocate, inspect: inspectHost, inspectAsync, sealLaunch, launch: launchHost, stop: stopHost, attach: attachHost, sendMessage, hostSupport, updateHost };
}

export const multiplexerPlugin = { id: "session-host", version: 1, create: createHost } satisfies MultiplexerPlugin;
