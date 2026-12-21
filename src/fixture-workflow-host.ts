import { bind } from "../plugins/workflows/host.ts";
import { workflowHost } from "./workflow-host.ts";

bind(workflowHost());
