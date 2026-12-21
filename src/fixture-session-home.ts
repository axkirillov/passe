import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";

const home = mkdtempSync(join(tmpdir(), "passe-session-home-"));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
