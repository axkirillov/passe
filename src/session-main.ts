import { runSessionCli } from "./session-cli.ts";
import { loadModels } from "./model-config.ts";
import { settleLayout } from "./task-layout.ts";

loadModels();
for (const problem of settleLayout()) process.stderr.write(`passe: could not move ${problem}\n`);

void runSessionCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
