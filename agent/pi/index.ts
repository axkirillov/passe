import { mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, loadSkillsFromDir, type ExtensionAPI, type ExtensionContext, type Skill } from "@earendil-works/pi-coding-agent";
import { hasChildProcesses, watchChildExit } from "../hooks/child-processes.mjs";
import { isPlainHandoff, isPlainLastAction, isPlainPhaseDone } from "../hooks/passe-commands.mjs";
import { writeReport } from "../hooks/session-report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const skillsDir = join(here, "..", "skills");

type Status = "idle" | "busy" | "shell" | "waiting";

export default function passe(pi: ExtensionAPI) {
	const stateDir = process.env.PASSE_PI_STATE_DIR || join(getAgentDir(), "passe-state");
	const record = join(stateDir, `${process.pid}.json`);
	const reportDir = process.env.PASSE_SESSION_DIR;
	const runningTools = new Set<string>();
	let status: Status = "idle";
	let beforePrompt: Status = "idle";
	let childProcess = false;
	let stopChildWatch: (() => void) | undefined;
	let context: ExtensionContext | undefined;

	const clearChildWatch = () => {
		stopChildWatch?.();
		stopChildWatch = undefined;
	};

	const writeState = (ctx: ExtensionContext) => {
		try {
			mkdirSync(stateDir, { recursive: true });
			const temporary = `${record}.${Date.now()}.tmp`;
			writeFileSync(temporary, JSON.stringify({
				pid: process.pid,
				sessionId: ctx.sessionManager.getSessionId(),
				sessionFile: ctx.sessionManager.getSessionFile(),
				cwd: ctx.cwd,
				status,
				childProcess,
				updatedAt: Date.now(),
			}));
			renameSync(temporary, record);
		} catch {}
	};

	const write = (next: Status, ctx = context) => {
		clearChildWatch();
		status = next;
		context = ctx;
		childProcess = next === "idle" ? hasChildProcesses() : false;
		if (!ctx) return;
		writeState(ctx);
		if (status === "idle" && childProcess) {
			stopChildWatch = watchChildExit(() => {
				stopChildWatch = undefined;
				if (status !== "idle" || !childProcess) return;
				childProcess = false;
				writeState(ctx);
			});
		}
		writeReport(reportDir, {
			pid: process.pid,
			harnessId: ctx.sessionManager.getSessionId(),
			transcript: ctx.sessionManager.getSessionFile(),
			cwd: ctx.cwd,
			activity: status,
			ended: false,
		});
	};

	if (!process.env.PASSE_EXPO_COMMANDS) {
		const extraSkillDirs = (process.env.PASSE_PLUGIN_SKILLS ?? "").split(delimiter).filter(Boolean);
		const allSkillDirs = [skillsDir, ...extraSkillDirs];
		const ownSkills = allSkillDirs.flatMap((dir) => loadSkillsFromDir({ dir, source: "passe" }).skills);
		pi.on("resources_discover", () => ({ skillPaths: allSkillDirs }));
		pi.on("before_agent_start", (event) => {
			preferOwnSkills(event.systemPromptOptions.skills, ownSkills);
		});
	}
	pi.on("session_start", (_event, ctx) => {
		pi.events.emit("auto-mode:trust", { name: "passe", allows: isPlainPasseCall });
		pi.events.emit("auto-mode:trust", { name: "passe last action", allows: isPlainLastActionCall, alone: true });
		removeDeadRecords(stateDir);
		runningTools.clear();
		write("idle", ctx);
	});
	pi.on("agent_start", (_event, ctx) => write("busy", ctx));
	pi.on("tool_execution_start", (event, ctx) => {
		runningTools.add(event.toolCallId);
		write("shell", ctx);
	});
	pi.on("tool_execution_end", (event, ctx) => {
		runningTools.delete(event.toolCallId);
		if (runningTools.size === 0) write("busy", ctx);
	});
	pi.on("ui_prompt_start", (_event, ctx) => {
		beforePrompt = status;
		write("waiting", ctx);
	});
	pi.on("ui_prompt_end", (_event, ctx) => write(beforePrompt, ctx));
	pi.on("agent_settled", (_event, ctx) => {
		runningTools.clear();
		write("idle", ctx);
	});
	pi.on("session_shutdown", () => {
		clearChildWatch();
		try { unlinkSync(record); } catch {}
		if (context) writeReport(reportDir, {
			pid: process.pid,
			harnessId: context.sessionManager.getSessionId(),
			transcript: context.sessionManager.getSessionFile(),
			cwd: context.cwd,
			activity: status,
			ended: true,
		});
	});
}

export function preferOwnSkills(skills: Skill[], own: Skill[]) {
	for (const skill of own) {
		const at = skills.findIndex((loaded) => loaded.name === skill.name);
		if (at === -1) skills.push(skill);
		else skills[at] = skill;
	}
}

function isPlainPasseCall(toolName: string, input: Record<string, unknown>): boolean {
	return toolName === "bash" && typeof input.command === "string" && (isPlainHandoff(input.command) || isPlainPhaseDone(input.command));
}

function isPlainLastActionCall(toolName: string, input: Record<string, unknown>): boolean {
	return toolName === "bash" && typeof input.command === "string" && isPlainLastAction(input.command);
}

function removeDeadRecords(stateDir: string) {
	let names: string[];
	try {
		names = readdirSync(stateDir);
	} catch {
		return;
	}
	for (const name of names) {
		const pid = Number(name.split(".")[0]);
		if (!Number.isInteger(pid) || pid === process.pid || alive(pid)) continue;
		try { unlinkSync(join(stateDir, name)); } catch {}
	}
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}
