import { runSessionCli } from "./session-cli.ts";
import { loadModels } from "./model-config.ts";
import { settleLayout } from "./task-layout.ts";
import { serveCard } from "./card-server.ts";

if (process.argv[2] === "--serve-card" && process.argv[3]) {
  void serveCard(process.argv[3]);
} else {
  loadModels();
  for (const problem of settleLayout()) process.stderr.write(`passe: could not move ${problem}\n`);
  void runSessionCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
