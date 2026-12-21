import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-config-page-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");

const { configFile, fromScript, keyOf, langOf, targetOf, titleOf } = await import("./config-page.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const flow = { kind: "workflow", name: "default" } as const;
const pass = { kind: "passe" } as const;
const theme = { kind: "theme", name: "latte" } as const;

check("a workflow file is its yaml", configFile(flow), join(home, "relay", "task", "workflows", "default.yaml"));
check("the passe block is json", langOf({ kind: "passe" }), "json");
check("a workflow block is yaml", langOf(flow), "yaml");

check("models is no target now that aliases are a plugin", targetOf("models"), null);
check("a workflow key carries its name", keyOf(flow), "workflow:default");
check("and both read back", [targetOf(keyOf(pass)), targetOf(keyOf(flow))], [pass, flow]);
check("passe file is passe.json", configFile(pass), join(home, "relay", "task", "passe.json"));
check("passe block is json", langOf(pass), "json");
check("passe key is passe, and reads back", [keyOf(pass), targetOf("passe")], ["passe", pass]);
check("each target has a title", [titleOf(pass), titleOf(flow)], ["Passe", "Workflow default"]);
check("a theme file is its yaml in the themes folder", configFile(theme), join(home, "relay", "task", "themes", "latte.yaml"));
check("a theme is yaml, titled by name, and reads back from its key", [langOf(theme), titleOf(theme), keyOf(theme), targetOf("theme:latte")], ["yaml", "Theme latte", "theme:latte", theme]);
check("a theme key with a path in it is no target", targetOf("theme:../x"), null);
check("a key with a path in it is no target", targetOf("workflow:../x"), null);
check("an empty workflow name is no target", targetOf("workflow:"), null);
check("anything else is no target", [targetOf("model"), targetOf(3)], [null, null]);

check("prices is no target now that a plugin provides them", targetOf("prices"), null);

const plugin = { kind: "plugin", name: "done-card" } as const;
check("a plugin's settings are its plugin.json, json, titled by name, and read back from its key",
  [configFile(plugin), langOf(plugin), titleOf(plugin), keyOf(plugin), targetOf("plugin:done-card")],
  [join(home, "relay", "task", "plugins", "done-card", "plugin.json"), "json", "Plugin done-card", "plugin:done-card", plugin]);
check("a plugin key with a path in it is no target", targetOf("plugin:../x"), null);

const path = join(home, "relay", "task", "custom", "save");
const save = { kind: "plugin", name: "save" } as const;
mkdirSync(path, { recursive: true });
writeFileSync(join(path, "index.ts"), "");
writeFileSync(join(home, "relay", "task", "init.ts"), 'export default passe => passe.use("./custom/save");');
check("settings belong to the folder selected in init.ts", configFile(save), join(path, "plugin.json"));
check("a path alone leaves JSON editable", fromScript(save), false);
writeFileSync(join(home, "relay", "task", "init.ts"), 'export default passe => passe.use("./custom/save", {});');
check("explicit settings belong to init.ts", fromScript(save), true);

rmSync(home, { recursive: true, force: true });
console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
