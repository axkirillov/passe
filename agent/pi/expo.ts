import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { allowedFromEnv, runsOnly } from "../hooks/expo-commands.mjs";

export default function expo(pi: ExtensionAPI) {
	const allowed: string[] = allowedFromEnv(process.env.PASSE_EXPO_COMMANDS);
	const permitted = (toolName: string, input: Record<string, unknown>) =>
		toolName === "bash" && typeof input.command === "string" && runsOnly(input.command, allowed);

	pi.on("session_start", () => {
		pi.events.emit("auto-mode:trust", { name: "passe-expo", allows: permitted });
	});
	pi.on("tool_call", (event) => {
		if (event.toolName !== "bash") return;
		if (permitted(event.toolName, (event.input ?? {}) as Record<string, unknown>)) return;
		return {
			block: true,
			reason: `The expo may run only these commands, each alone, without pipes, redirection or substitution: ${allowed.join(", ") || "none"}.`,
		};
	});
}
