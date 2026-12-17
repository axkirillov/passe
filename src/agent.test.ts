import "./fixture-catalog.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-agent-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { agentName, harnessOf, modelOf, taskAgentOf } = await import("./agent.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

check(
  "only the three cross the boundary",
  [taskAgentOf("claude"), taskAgentOf("pi"), taskAgentOf("astra"), taskAgentOf("codex"), taskAgentOf(null)],
  ["claude", "pi", "astra", null, null],
);

check("move choices have distinct names", [agentName("claude"), agentName("pi"), agentName("astra")], ["Claude", "pi", "Astra"]);
check("Astra is pi, on a model", [harnessOf("astra"), modelOf("astra")], ["pi", "openai-codex/gpt-6.2-astra"]);
check("pi is pi, on no model of its own", [harnessOf("pi"), modelOf("pi")], ["pi", undefined]);
check("Claude is Claude", [harnessOf("claude"), modelOf("claude")], ["claude", undefined]);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
