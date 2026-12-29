# Passe session host

One local process owns one agent's pseudoterminal. Closing a viewer does not close the PTY. Connect to the same run to see the same agent, including its alternate screen. There is no shared session server or current pane. This package does not change Passe, tmux or Zellij.

## Start a run

Use Node 22 or later on Linux or macOS with npm, Python and a native C/C++ toolchain. Install with `npm ci`; the installer builds the Unix peer-credential binding. Both client and worker must run on the execution machine, under the same effective UID.

```sh
run=$(node -p 'crypto.randomUUID()')
printf '{"cwd":"/tmp","argv":["sh"],"cols":80,"rows":24}\n' | ./bin/session-host.js launch "$run"
./bin/session-host.js status "$run"
```

Persist `run` **before** calling launch. It is both the launch request key and the run address. Reuse it to inspect a lost reply. A repeated launch will not change the command or start a replacement, even after exit. Allocate a new UUID only for a deliberate new execution. Use `SESSION_HOST_STATE` to select an absolute private state directory (default `~/.local/state/passe-session-host`). Never delete or restore this directory while a run could be live. A run only has meaning on its original machine and in its original state directory.

`argv` is passed to the executable directly; there is no shell quoting or expansion. `cwd` must be absolute. The host resolves the executable against the child's PATH and working directory. `env` overrides the launcher's inherited environment, including the default UTF-8 locale. The host sets nice priority zero before spawning; this does not change macOS app QoS policy. Pass large prompts through an input/file option the agent actually supports: the spec pipe (1 MiB maximum) doesn't bypass OS argument limits. Prompts and environment values are not written to the run record.

## Attach, write and detach

`./bin/session-host.js attach "$run" --control` is a JSON-lines client, **not** a terminal emulator. Without `--control` it is read-only. It emits an initial snapshot, then screen and lifecycle events. To type from this client, send a line such as `{"request":1,"op":"input","args":{"data":"pwd\r"}}`. To resize use `{"request":2,"op":"resize","args":{"cols":100,"rows":30}}`. Closing stdin or killing the client detaches it. `./bin/session-host.js stop "$run"` asks the host to terminate the run; it never selects another one.

The Node API exports `launch(id, spec)`, `inspect(id)`, `seal(id)`, `call(id, op, args)` and `connect(id, { onEvent, onClose })`. Use a persistent connection for the controller:

```js
const viewer = await connect(run, { onEvent: enqueueForRenderer, onClose: markDisconnected });
await viewer.request('attach', { control: true });
await viewer.request('resize', { cols: 100, rows: 30 });
await viewer.request('input', { data: 'hello' });
viewer.close();
```

Install event handlers **before** attach. Events begin with `{type:'snapshot', seq, state, screen}` and continue with increasing `seq` and either `{type:'screen', screen}` or `{type:'state', state}`. Apply them in order. Each screen contains size, zero-based cursor, active buffer, input modes and VT-encoded terminal content. Set the renderer's dimensions, reset its buffers and modes, then write `screen.ansi` into it. Treat each screen as a replacement, not a byte delta. Only forward human input, not renderer-generated terminal responses. The worker loads libghostty-vt 1.0.2 from the pinned package's local WebAssembly file. It answers device queries even with no viewer, keeps up to 256 lines of scrollback and coalesces redraws; a viewer need not replay an incomplete escape sequence to catch up. This is a text terminal, not a transcript recorder or an image protocol.

One connection owns both typing and sizing. A second controller request fails without taking over. `release` keeps the viewer attached but gives up control; disconnecting also releases it. After a connection failure, mark the view disconnected and request a new snapshot. Never replay timed-out writes automatically.

## Facts the host can report

| Phase | Meaning |
| --- | --- |
| `unknown-run` | No launch claim here. Not evidence about a disconnected machine. |
| `started` | PTY child started. Not agent readiness. |
| `ready` | A trusted, same-user adapter explicitly reported readiness for this run. |
| `stopping` | SIGTERM was sent to the launch process group. Exit has not yet been observed. The host reports this even if it could not save it. |
| `ended` | The host observed the PTY child's exit. `exitCode` and `signal` come from node-pty. The host reports this even while it could not save it. |
| `launch-error` | Preparation failed, the launch was sealed before a PTY child started, or the child was stopped because its start could not be saved. |
| `outcome-unknown` | A claim exists, but its host cannot be contacted and there is no definitive exit or launch failure. |

`passe-session-host seal RUN` cancels a launch only if its run directory exists and the worker has not claimed its slot. It takes the same exclusive `worker` slot and saves `launch-error` before replying. A delayed worker cannot start afterward. A worker confirms its slot by exclusively taking the `stage-worker-reserved` marker before it reads the spec. If the slot is taken but unconfirmed and nothing is saved, the holder died before any PTY child could start: `seal` takes the marker itself and saves `launch-error`, and a late worker then exits. If the slot is confirmed, nothing is saved and the worker's exit is on record, `seal` looks for a live process with this run's `SESSION_HOST_RUN` and saves `launch-error` only if there is none. If the slot is confirmed without a recorded exit or the run is missing, `seal` returns the current status without intervening. A missing reply is not confirmation: check `status` again. Neither `status` nor a repeated `launch` seals anything.

A `launch-error` or `outcome-unknown` reply read from disk carries `launch: {stage, exitCode?, signal?, error?}`. `stage` is the last launch step that finished, in this order: `run-reserved`, `worker-spawned`, `spec-sent`, `worker-reserved`, `spec-read`, `host-loaded`. `exitCode` and `signal` describe how the worker process ended before it saved a started PTY child, and `error` is the errno code if it could not be spawned. These fields never hold the spec, the environment or stderr.

`passe-session-host capabilities` prints `{"capabilities":[...]}` without touching any run. `launch-trace` means `launch-error` and `outcome-unknown` replies carry the `launch` trace above. `ready-retry` means the host keeps retrying a readiness report it could not save. `exit-retry` means it does the same for an exit, for a limited time, and always closes afterward. `seal-ended-worker` means `seal` can settle a run whose worker exited without saving a state. A host that predates this command prints its usage line and exits 1; treat that as no capabilities.

`ready` is also a boolean retained across stop and exit. An adapter running with the agent can use `passe-session-host ready` after its own readiness check. If the host cannot save the report, for example because the disk quota is exhausted, the reply still says `started` with `ready:false`. The same host process keeps the report and retries the write, at first after one second and then up to every 30 seconds, until it succeeds or the run stops or exits. A stop or exit record includes a report that was still waiting. The child receives `SESSION_HOST_RUN` and `SESSION_HOST_STATE`. The UID, not the UUID, is the trust boundary. This does not isolate hostile code running under your account.

If the host cannot save an exit, it answers `ended` from memory and retries the write with the same waits, eight attempts over about 90 seconds. Then it closes, whether or not the exit was saved. Once the agent has started, it reserves a small file next to the socket under `/tmp`. A failed save writes the exit there, so `status` still answers `ended` with the exit code once the host is gone. This works when only the state directory is out of space. The file is removed when the exit is saved, and a reboot can clear it. If neither copy can be written, `status` answers `outcome-unknown` once the host has closed.

`message` takes `{id, text}` on the controlling connection. It requires bracketed paste mode and plain text. The host durably reserves the message UUID before a single paste-and-enter write. Reusing the ID cannot write again. A crash between reservation and writing can lose a message. The response is `{id, delivery:'unconfirmed'}`, **not** an agent receipt. A lost connection leaves delivery unconfirmed too. Transcript confirmation and harness-level receipts belong to the adapter.

`stop` checks the foreground process group on the live PTY before signalling the original group. If it cannot verify that group it returns `stop:'unverified'` and does not send a signal. There is no signal escalation, cgroup delegation, job tracking, or kill by saved PID. A child may ignore SIGTERM, and an exited leader does not prove that descendants are gone. Cleanup remains `unverified`; a supervisor must separately manage services intended to survive a handoff. A killed host or reboot cannot resume arbitrary in-flight work.

## Storage, transport and integration

The launch claim is an exclusive directory, followed by an exclusive worker claim. Lifecycle records are replaced atomically and synced. The private directory under `/tmp` is scoped by UID and state-root hash so long worktree paths don't overflow Unix socket addresses. Both ends verify peer credentials. Version 1 exchanges bounded UTF-8 JSON lines: requests carry `{v:1, run, request, op, args}`, replies repeat the version, exact address and request number with `result` or `error`, and unsolicited frames carry `event` instead. Requests for a different run close the connection. A slow viewer can be disconnected rather than buffering output indefinitely. Keep durable tombstones while old addresses may still be retried.

Passe stores the backend address and run UUID in each session record and attaches the row to that exact address. A lost connection means unreachable, not ended. Handoff ownership and locking remain in Passe: confirm successor readiness, durably transfer ownership and release the lock before asking the source to stop. This package implements the host protocol, not workflow recovery or backend selection.

The GitHub Actions contract runs real PTYs on Ubuntu and macOS: crash a viewer controlling two runs, reconnect to the full-screen agent, exercise input and resize, lose a launch reply, retry a message without a receipt, stop one run, and kill a host while another stays live. New workers can use a new package version while existing workers finish on their original code; keep a compatible client available for their protocol version.
