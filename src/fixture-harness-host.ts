import { bind as bindClaude } from "../plugins/claude/host.ts";
import { bind as bindPi } from "../plugins/pi/host.ts";
import { harnessHost } from "./harness-host.ts";

bindClaude(harnessHost());
bindPi(harnessHost());
