import "./fixture-session-home.ts";
import assert from "node:assert/strict";
import { delimiter } from "node:path";

import { agentSpec } from "./agent-launch.ts";

const base = { extensions: ["/relay"], agent: "/agent" };
const extra = [
  { name: "merge", pluginDir: "/plugins/merge", skillsDir: "/plugins/merge/skills", manifest: true },
  { name: "plain", pluginDir: "/plugins/plain", skillsDir: "/plugins/plain/skills", manifest: false },
];

{
  const spec = agentSpec({ agent: "claude" }, { ...base, extra }, () => "sid-1");
  assert.deepEqual(spec.argv, [
    "claude",
    "--session-id",
    "sid-1",
    "--plugin-dir",
    "/relay",
    "--plugin-dir",
    "/agent",
    "--plugin-dir",
    "/plugins/merge",
  ]);
  assert.equal(spec.env.PASSE_PLUGIN_SKILLS, undefined);
}

{
  const spec = agentSpec({ agent: "pi" }, { ...base, extra });
  assert.deepEqual(spec.argv, ["pi", "-e", "/relay/pi/index.ts", "-e", "/agent/pi/index.ts"]);
  assert.equal(spec.env.PASSE_PLUGIN_SKILLS, ["/plugins/merge/skills", "/plugins/plain/skills"].join(delimiter));
}

{
  const spec = agentSpec({ agent: "pi" }, base);
  assert.equal(spec.env.PASSE_PLUGIN_SKILLS, undefined);
}

console.log("ok agentSpec passes plugin skills to claude and pi");
