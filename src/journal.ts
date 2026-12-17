import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { guestHarness, harnesses, journalDir, stateDir as pluginStateDir } from "./harness-plugins.ts";
import type { HarnessPlugin } from "./harness-api.ts";
import type { Processes, Status } from "./line.ts";
import type { Pane } from "./tmux.ts";
import { condense, labelOf, when, type Tail } from "./transcript.ts";
import { machineStateDirectory, onMac, onMachine } from "./machine.ts";

export type JournalSession = {
  pid: number;
  sessionId: string;
  cwd: string;
  name?: string;
  status: Status;
  statusUpdatedAt?: number;
  startedAt?: number;
  address: string;
  tail: Tail;
  machine?: string;
  childProcess?: boolean;
  driver?: string;
};

type Header = { type: "session"; id: string; cwd: string; timestamp?: string };
type Entry = {
  type?: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string;
  name?: string;
  thinkingLevel?: string;
  modelId?: string;
  provider?: string;
  message?: {
    role?: string;
    content?: unknown;
    model?: string;
    provider?: string;
    stopReason?: string;
    toolCallId?: string;
    lastWords?: string;
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      reasoning?: number;
      totalTokens?: number;
    };
  };
};

type Transcript = { header: Header; entries: Entry[]; branch: Entry[] };

type StateRecord = { driver?: string; pid: number; sessionId?: string; sessionFile?: string; status: Status; childProcess?: boolean; updatedAt: number };

export function releaseInactiveJournals(active: ReadonlySet<string>) {
  for (const file of transcriptCache.keys()) {
    if (!active.has(file)) transcriptCache.delete(file);
  }
}

export function journalSessions(processes: Processes, panes: Pane[], plugin: HarnessPlugin, claimed: Set<string>, root = journalDir(plugin), stateDir = pluginStateDir(plugin)): JournalSession[] {
  if (!existsSync(root) && !plugin.legacySessionsDir) return [];
  const candidates = [...processes.args]
    .filter(([, args]) => plugin.matches(args))
    .map(([pid]) => ({ pid, pane: nearestPane(pid, processes.parents, panes) }))
    .filter((item): item is { pid: number; pane: Pane } => item.pane !== undefined && !runsUnderParent(item.pid, item.pane.pid!, processes));
  const closest = new Map<string, { pid: number; pane: Pane; distance: number }>();
  for (const item of candidates) {
    const distance = generations(item.pid, item.pane.pid!, processes.parents) ?? Number.MAX_SAFE_INTEGER;
    const old = closest.get(item.pane.target);
    if (!old || distance < old.distance) closest.set(item.pane.target, { ...item, distance });
  }

  let known: Known[] | undefined;
  const all = () => known ??= headers(root);
  let byDate: Known[] | undefined;
  const physicalPaths = new Map<string, string>();
  const canonical = (path: string) => {
    if (!physicalPaths.has(path)) physicalPaths.set(path, physical(path));
    return physicalPaths.get(path)!;
  };
  const newestFor = (cwd: string | undefined, startedAt: number | undefined) => {
    if (!cwd) return undefined;
    byDate ??= all().toSorted((a, b) => b.mtime - a.mtime);
    return byDate.find(item => {
      if (reserved.has(item.file) || claimed.has(item.file)) return false;
      if (startedAt !== undefined && item.mtime < startedAt) {
        const openedAt = when(item.header.timestamp);
        if (openedAt === undefined || openedAt < startedAt - 2_000) return false;
      }
      return canonical(item.header.cwd) === canonical(cwd);
    });
  };
  const found = [...closest.values()].map(({ pid, pane }) => {
    const start = processes.startedAt?.get(pid) ?? pane.startedAt;
    const record = stateRecord(stateDir, pid, start) ?? (plugin.legacyStateDir ? stateRecord(plugin.legacyStateDir(), pid, start) : undefined);
    const launched = record?.sessionFile ?? resumedFor(pid, pane.pid!, processes, plugin) ?? pane.journalTranscript;
    return { pid, pane, record, launched, exact: launched ? exactTranscript(launched, all, root) : undefined };
  });
  const reserved = new Set(found.flatMap(({ exact }) => exact ? [exact.file] : []));
  const sessions = found.map(({ pid, pane, record, launched, exact }) => {
    const startedAt = processes.startedAt?.get(pid) ?? pane.startedAt;
    const matched = launched
      ? exact && !claimed.has(exact.file) ? exact : undefined
      : newestFor(pane.cwd, startedAt);
    if (!matched) return starting(pid, pane, plugin.model.id, startedAt);
    claimed.add(matched.file);
    const transcript = readTranscript(matched.file, matched.header);
    if (!transcript) return starting(pid, pane, plugin.model.id, startedAt);
    const session = fromTranscript(pid, pane, transcript);
    return applyStateRecord(session, record);
  });
  const onMachines = machinePanes(processes, panes, plugin).map(({ pid, pane, machine }) => {
    const launched = pane.journalTranscript ?? plugin.resumeArgument?.(processes.args.get(pid) ?? "");
    const exact = launched ? exactTranscript(launched, all, root) : undefined;
    const startedAt = processes.startedAt?.get(pid) ?? pane.startedAt;
    if (!exact || claimed.has(exact.file)) return { ...starting(pid, pane, plugin.model.id, startedAt), machine };
    claimed.add(exact.file);
    const transcript = readTranscript(exact.file, exact.header);
    if (!transcript) return { ...starting(pid, pane, plugin.model.id, startedAt), machine };
    const session = { ...fromTranscript(pid, pane, transcript), cwd: onMac(machine, transcript.header.cwd), machine };
    const record = machineStateRecord(machineStateDirectory(machine, stateDir), exact.file, startedAt)
      ?? (plugin.legacyStateDir ? machineStateRecord(machineStateDirectory(machine, plugin.legacyStateDir()), exact.file, startedAt) : undefined);
    return applyStateRecord(session, record);
  });
  return [...sessions, ...onMachines];
}

function applyStateRecord(session: JournalSession, record: StateRecord | undefined): JournalSession {
  if (!record) return session;
  return {
    ...session,
    status: record.status,
    statusUpdatedAt: record.updatedAt,
    ...(record.driver ? { driver: record.driver } : {}),
    ...(typeof record.childProcess === "boolean" ? { childProcess: record.childProcess } : {}),
  };
}

function machinePanes(processes: Processes, panes: Pane[], plugin: HarnessPlugin): { pid: number; pane: Pane; machine: string }[] {
  return panes.flatMap((pane) => {
    const machine = pane.cwd ? onMachine(pane.cwd)?.machine : undefined;
    const args = pane.pid ? processes.args.get(pane.pid) : undefined;
    return pane.pid && machine && args && guestHarness(args, plugin) === machine ? [{ pid: pane.pid, pane, machine }] : [];
  });
}

export function machineJournalHasChild(machine: string, pid: number, sessionId: string, startedAt: number, base: string): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  const state = stateRecord(machineStateDirectory(machine, base), pid, startedAt);
  return state?.sessionId === sessionId && state.childProcess === true;
}

function machineStateRecord(dir: string, sessionFile: string, startedAt: number | undefined): StateRecord | undefined {
  let names: string[];
  try { names = readdirSync(dir); } catch { return undefined; }
  return names
    .flatMap((name) => {
      const pid = Number(name.replace(/\.json$/, ""));
      if (!name.endsWith(".json") || !Number.isInteger(pid)) return [];
      const record = stateRecord(dir, pid, startedAt);
      return record?.sessionFile === sessionFile ? [record] : [];
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

export function journalTranscript(sessionId: string, root: string): string | undefined {
  if (!existsSync(root)) return undefined;
  return headers(root).find((item) => item.header.id === sessionId)?.file;
}

export function journalConversationAt(file: string): string | undefined {
  return readKnown(file)?.header.id;
}

export function journalTail(file: string): Tail | undefined {
  const known = readKnown(file);
  const transcript = known && readTranscript(file, known.header);
  return transcript && tailOf(transcript.branch, transcript.header.cwd);
}

export function journalLastWords(file: string): string | undefined {
  return journalTail(file)?.lastWords;
}

const recordCache = new Map<string, { mtime: number; size: number; ino: number; record?: StateRecord }>();

function stateRecord(stateDir: string, pid: number, startedAt: number | undefined): StateRecord | undefined {
  const file = join(stateDir, `${pid}.json`);
  let stat;
  try {
    stat = statSync(file);
  } catch {
    recordCache.delete(file);
    return undefined;
  }
  let cached = recordCache.get(file);
  if (cached?.mtime !== stat.mtimeMs || cached.size !== stat.size || cached.ino !== stat.ino) {
    cached = { mtime: stat.mtimeMs, size: stat.size, ino: stat.ino, record: parseRecord(file, pid) };
    if (recordCache.size >= 1_000) recordCache.clear();
    recordCache.set(file, cached);
  }
  const record = cached.record;
  if (!record || (startedAt !== undefined && record.updatedAt < startedAt - 2_000)) return undefined;
  return record;
}

function parseRecord(file: string, pid: number): StateRecord | undefined {
  try {
    const record = JSON.parse(readFileSync(file, "utf8")) as StateRecord;
    return record.pid === pid && typeof record.status === "string" && typeof record.updatedAt === "number" ? record : undefined;
  } catch {
    return undefined;
  }
}

function nearestPane(pid: number, parents: Map<number, number>, panes: Pane[]): Pane | undefined {
  let nearest: Pane | undefined;
  let distance = Number.MAX_SAFE_INTEGER;
  for (const pane of panes) {
    if (!pane.pid) continue;
    const away = generations(pid, pane.pid, parents);
    if (away !== undefined && away < distance) {
      nearest = pane;
      distance = away;
    }
  }
  return nearest;
}

function runsUnderParent(pid: number, panePid: number, processes: Processes): boolean {
  const seen = new Set<number>([pid]);
  let current = processes.parents.get(pid) ?? 0;
  while (current > 1 && !seen.has(current)) {
    if ([...harnesses().values()].some(plugin => plugin.resumeBy === "id" && plugin.matches(processes.args.get(current) ?? ""))) return true;
    if (current === panePid) return false;
    seen.add(current);
    current = processes.parents.get(current) ?? 0;
  }
  return false;
}

function generations(pid: number, ancestor: number, parents: Map<number, number>): number | undefined {
  const seen = new Set<number>();
  let current = pid;
  let distance = 0;
  while (current > 1 && !seen.has(current)) {
    if (current === ancestor) return distance;
    seen.add(current);
    current = parents.get(current) ?? 0;
    distance++;
  }
  return undefined;
}

function resumedFor(pid: number, panePid: number, processes: Processes, plugin: HarnessPlugin): string | undefined {
  const seen = new Set<number>();
  let current = pid;
  while (current > 1 && !seen.has(current)) {
    const found = plugin.resumeArgument?.(processes.args.get(current) ?? "");
    if (found) return found;
    if (current === panePid) break;
    seen.add(current);
    current = processes.parents.get(current) ?? 0;
  }
  return undefined;
}

function exactTranscript(value: string, known: () => Known[], root: string): Known | undefined {
  if (value.endsWith(".jsonl")) {
    const file = value.startsWith("~/") ? join(process.env.HOME ?? "", value.slice(2)) : value;
    const path = isAbsolute(file) ? file : join(root, file);
    return readKnown(path);
  }
  return known().find((item) => item.header.id === value);
}

type Known = { file: string; header: Header; mtime: number };

function headers(root: string): Known[] {
  const files: string[] = [];
  try {
    for (const item of readdirSync(root, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith(".jsonl")) files.push(join(root, item.name));
      if (!item.isDirectory()) continue;
      const dir = join(root, item.name);
      for (const name of readdirSync(dir)) if (name.endsWith(".jsonl")) files.push(join(dir, name));
    }
  } catch {
    return [];
  }
  return files.flatMap((file) => {
    const known = readKnown(file);
    return known ? [known] : [];
  });
}

const headerCache = new Map<string, { size: number; ctime: number; ino: number; known: Known }>();

function readKnown(file: string): Known | undefined {
  try {
    const { size, mtimeMs: mtime, ctimeMs: ctime, ino } = statSync(file);
    const old = headerCache.get(file);
    if (old?.size === size && old.known.mtime === mtime && old.ctime === ctime && old.ino === ino) return old.known;
    const first = readFrom(file, 0, Math.min(size, 4_096)).split("\n", 1)[0];
    const parsed = first ? (JSON.parse(first) as Header) : undefined;
    if (parsed?.type === "session" && typeof parsed.id === "string" && typeof parsed.cwd === "string") {
      if (headerCache.size >= 10_000) headerCache.clear();
      const known = { file, header: parsed, mtime };
      headerCache.set(file, { size, ctime, ino, known });
      return known;
    }
  } catch {}
  headerCache.delete(file);
  return undefined;
}

function physical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path.replace(/\/$/, "");
  }
}

const transcriptCache = new Map<string, { mtime: number; ctime: number; size: number; ino: number; transcript?: Transcript }>();

function readTranscript(file: string, header: Header): Transcript | undefined {
  let stat;
  try {
    stat = statSync(file);
  } catch {
    return undefined;
  }
  const old = transcriptCache.get(file);
  if (old?.mtime === stat.mtimeMs && old.ctime === stat.ctimeMs && old.size === stat.size && old.ino === stat.ino) return old.transcript;
  let transcript: Transcript | undefined;
  try {
    if (old?.transcript && old.ino === stat.ino && stat.size > old.size && old.transcript.header.id === header.id && old.transcript.header.cwd === header.cwd) {
      const appended = readFrom(file, old.size, stat.size - old.size)
        .split("\n")
        .filter(Boolean)
        .map((line) => readEntry(line, old.transcript!.header.cwd));
      const entries = [...old.transcript.entries, ...appended];
      transcript = { header: old.transcript.header, entries, branch: branchOf(entries) };
    } else {
      const rows = readFileSync(file, "utf8").split("\n").filter(Boolean);
      const header = JSON.parse(rows[0]!) as Header;
      if (header.type !== "session") throw new Error("not a journal");
      const entries = rows.slice(1).map((line) => readEntry(line, header.cwd));
      transcript = { header, entries, branch: branchOf(entries) };
    }
  } catch {
    return old?.transcript?.header.id === header.id && old.transcript.header.cwd === header.cwd ? old.transcript : undefined;
  }
  if (transcriptCache.size >= 1000 && !transcriptCache.has(file)) transcriptCache.delete(transcriptCache.keys().next().value!);
  transcriptCache.set(file, { mtime: stat.mtimeMs, ctime: stat.ctimeMs, size: stat.size, ino: stat.ino, transcript });
  return transcript;
}

function readEntry(line: string, cwd: string): Entry {
  const entry = JSON.parse(line) as Entry;
  const message = entry.message;
  const content = message?.role === "assistant" ? blocks(message.content) : [];
  const text = content.filter((block): block is TextBlock => block.type === "text").map((block) => block.text).join("\n");
  const calls = content.filter((block): block is ToolCall => block.type === "toolCall").map((block) => ({
    type: "toolCall", id: block.id, name: block.name,
    arguments: { description: labelOf(block.name, block.arguments, cwd) },
  }));
  return {
    type: entry.type, id: entry.id, parentId: entry.parentId, timestamp: entry.timestamp,
    name: entry.name, thinkingLevel: entry.thinkingLevel, modelId: entry.modelId, provider: entry.provider,
    ...(message ? { message: {
      role: message.role, model: message.model, provider: message.provider, toolCallId: message.toolCallId,
      ...(message.usage ? { usage: {
        input: message.usage.input, cacheRead: message.usage.cacheRead, cacheWrite: message.usage.cacheWrite,
      } } : {}),
      lastWords: text.trim() ? condense(text) : undefined,
      content: calls,
    } } : {}),
  };
}

function readFrom(file: string, offset: number, length: number): string {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(length);
    let total = 0;
    while (total < length) {
      const read = readSync(fd, bytes, total, length - total, offset + total);
      if (read === 0) break;
      total += read;
    }
    return bytes.subarray(0, total).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function branchOf(entries: Entry[]): Entry[] {
  const byId = new Map(entries.filter((entry) => entry.id).map((entry) => [entry.id!, entry]));
  const branch: Entry[] = [];
  const visited = new Set<string>();
  let entry = [...entries].reverse().find((item) => item.id);
  while (entry?.id && !visited.has(entry.id)) {
    branch.push(entry);
    visited.add(entry.id);
    entry = entry.parentId ? byId.get(entry.parentId) : undefined;
  }
  return branch.reverse();
}

type TranscriptSummary = Pick<JournalSession, "name" | "status" | "statusUpdatedAt" | "tail">;
const summaries = new WeakMap<Transcript, TranscriptSummary>();

function fromTranscript(pid: number, pane: Pane, transcript: Transcript): JournalSession {
  const { header, entries, branch } = transcript;
  let summary = summaries.get(transcript);
  if (!summary) {
    const activity = branch.findLast(active);
    const info = entries.findLast((entry) => entry.type === "session_info");
    summary = {
      tail: tailOf(branch, header.cwd),
      status: statusOf(activity, branch),
      statusUpdatedAt: when(activity?.timestamp),
      name: info?.name?.trim() || undefined,
    };
    summaries.set(transcript, summary);
  }
  return {
    pid,
    sessionId: header.id,
    cwd: header.cwd,
    ...summary,
    startedAt: when(header.timestamp) ?? pane.startedAt,
    address: pane.target,
  };
}

export function provisionalSessionId(pid: number, agent: string): string {
  return `${agent}:${pid}`;
}

export function isProvisionalSessionId(sessionId: string): boolean {
  return /^[a-z][a-z0-9-]*:\d+$/.test(sessionId);
}

function starting(pid: number, pane: Pane, agent: string, startedAt = pane.startedAt): JournalSession {
  return {
    pid,
    sessionId: provisionalSessionId(pid, agent),
    cwd: pane.cwd ?? "",
    status: "starting",
    startedAt,
    address: pane.target,
    tail: { steps: [] },
  };
}

function active(entry: Entry): boolean {
  return entry.type === "message" || entry.type === "compaction" || entry.type === "branch_summary";
}

function statusOf(entry: Entry | undefined, branch: Entry[]): Status {
  if (!entry) return "starting";
  if (entry.type !== "message") return "busy";
  const role = entry.message?.role;
  if (role !== "assistant") return role === "toolResult" || role === "user" ? "busy" : "idle";
  const answered = new Set(
    branch.filter((item) => item.message?.role === "toolResult").map((item) => item.message?.toolCallId).filter(Boolean),
  );
  const calls = blocks(entry.message?.content).filter((block): block is ToolCall => block.type === "toolCall");
  return calls.some((call) => !answered.has(call.id)) ? "shell" : "idle";
}

const minute = 60_000;

function cacheLifeOf(provider: string | undefined, model: string | undefined): number | undefined {
  if (provider?.startsWith("google") || model?.startsWith("gemini")) return 10 * minute;
  if (provider === "anthropic" || model?.startsWith("claude")) return 5 * minute;
  return undefined;
}

function tailOf(branch: Entry[], cwd: string): Tail {
  const answered = new Set<string>();
  const steps: Tail["steps"] = [];
  let lastWords: string | undefined;
  let spokeAt: number | undefined;
  let context: number | undefined;
  let model: string | undefined;
  let provider: string | undefined;
  let effort: string | undefined;
  let newest = true;
  let contextIsCurrent = true;
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index]!;
    if (!effort && entry.type === "thinking_level_change" && entry.thinkingLevel) effort = entry.thinkingLevel;
    if (!model && entry.type === "model_change" && entry.modelId) {
      model = entry.modelId;
      provider = entry.provider;
    }
    if ((entry.type === "compaction" || entry.type === "branch_summary") && context === undefined) contextIsCurrent = false;
    const message = entry.message;
    if (entry.type !== "message" || !message) continue;
    if (message.role === "toolResult" && message.toolCallId) answered.add(message.toolCallId);
    if (message.role !== "assistant") continue;
    spokeAt ??= when(entry.timestamp);
    if (!model && message.model) {
      model = message.model;
      provider = message.provider;
    }
    if (context === undefined && contextIsCurrent && message.usage) {
      context = (message.usage.input ?? 0) + (message.usage.cacheRead ?? 0) + (message.usage.cacheWrite ?? 0);
    }
    const content = blocks(message.content);
    lastWords ??= message.lastWords;
    let called = false;
    for (const block of content) {
      if (block.type !== "toolCall") continue;
      called = true;
      if (steps.length >= 8) continue;
      steps.push({
        label: labelOf(block.name, block.arguments, cwd),
        at: when(entry.timestamp),
        running: newest && !answered.has(block.id),
      });
    }
    if (called) newest = false;
  }
  const cacheLifeMs = cacheLifeOf(provider, model);
  return { lastWords, spokeAt, steps: steps.slice(0, 8), context, model, provider, effort, ...(cacheLifeMs === undefined ? {} : { cacheLifeMs }) };
}

type TextBlock = { type: "text"; text: string };
type ToolCall = { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> };
type Block = TextBlock | ToolCall | { type: "other" };

function blocks(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.flatMap((item): Block[] => {
    if (!item || typeof item !== "object") return [];
    const block = item as Record<string, unknown>;
    if (block.type === "text" && typeof block.text === "string") return [{ type: "text", text: block.text }];
    if (block.type === "toolCall" && typeof block.id === "string" && typeof block.name === "string") {
      const input = block.arguments && typeof block.arguments === "object" ? (block.arguments as Record<string, unknown>) : {};
      return [{ type: "toolCall", id: block.id, name: block.name, arguments: input }];
    }
    return [{ type: "other" }];
  });
}
