import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-config-page-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");

const { configFile, keyOf, langOf, targetOf, titleOf } = await import("./config-page.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const models = { kind: "models" } as const;
const flow = { kind: "workflow", name: "default" } as const;
const pass = { kind: "passe" } as const;
const theme = { kind: "theme", name: "latte" } as const;

check("the models file is models.json", configFile(models), join(home, "relay", "task", "models.json"));
check("a workflow file is its yaml", configFile(flow), join(home, "relay", "task", "workflows", "default.yaml"));
check("the models block is json", langOf(models), "json");
check("a workflow block is yaml", langOf(flow), "yaml");

check("the models key is models", keyOf(models), "models");
check("a workflow key carries its name", keyOf(flow), "workflow:default");
check("and both read back", [targetOf(keyOf(models)), targetOf(keyOf(flow))], [models, flow]);
check("passe file is passe.json", configFile(pass), join(home, "relay", "task", "passe.json"));
check("passe block is json", langOf(pass), "json");
check("passe key is passe, and reads back", [keyOf(pass), targetOf("passe")], ["passe", pass]);
check("each target has a title", [titleOf(models), titleOf(pass), titleOf(flow)], ["Aliases", "Passe", "Workflow default"]);
check("a theme file is its yaml in the themes folder", configFile(theme), join(home, "relay", "task", "themes", "latte.yaml"));
check("a theme is yaml, titled by name, and reads back from its key", [langOf(theme), titleOf(theme), keyOf(theme), targetOf("theme:latte")], ["yaml", "Theme latte", "theme:latte", theme]);
check("a theme key with a path in it is no target", targetOf("theme:../x"), null);
check("a key with a path in it is no target", targetOf("workflow:../x"), null);
check("an empty workflow name is no target", targetOf("workflow:"), null);
check("anything else is no target", [targetOf("model"), targetOf(3)], [null, null]);

const prices = { kind: "prices" } as const;
check("prices file is prices.json, json, titled Prices, and reads back from its key",
  [configFile(prices), langOf(prices), titleOf(prices), keyOf(prices), targetOf("prices")],
  [join(home, "relay", "task", "prices.json"), "json", "Prices", "prices", prices]);

const plugin = { kind: "plugin", name: "done-card" } as const;
check("a plugin's settings are its plugin.json, json, titled by name, and read back from its key",
  [configFile(plugin), langOf(plugin), titleOf(plugin), keyOf(plugin), targetOf("plugin:done-card")],
  [join(home, "relay", "task", "plugins", "done-card", "plugin.json"), "json", "Plugin done-card", "plugin:done-card", plugin]);
check("a plugin key with a path in it is no target", targetOf("plugin:../x"), null);

rmSync(home, { recursive: true, force: true });
console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
