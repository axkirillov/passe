import { parentPort } from "node:worker_threads";
import { advanceRecorded, endFirstLaunch, openSession, retireRecorded, retireFirstLaunch, retryFirstLaunch, routeLateLaunch } from "./lifecycle.ts";
import { retryWake } from "./parking.ts";
import { recoverGuest, resumeExited } from "./guest-recovery.ts";
import { restartHosted } from "./hosted-restart.ts";
import { configureModels } from "./models.ts";
import { retryRouting } from "./retry-routing.ts";
import { startTask } from "./start-task.ts";
import { runTask } from "./task.ts";
import { closeNoted } from "./teardown.ts";
import type { LifecycleJob } from "./window-lifecycle.ts";
import { readyPlugins } from "./process-plugins.ts";

const pluginsReady = readyPlugins();

function run(request: LifecycleJob) {
  configureModels(request.models);
  switch (request.kind) {
    case "recover": return recoverGuest(request.gone, request.automatic);
    case "resume": return resumeExited(request.round, request.record);
    case "restart": return restartHosted(request.restart);
    case "start": return runTask(request.task);
    case "startTask": return startTask(request.start);
    case "retryRouting": return retryRouting(request.round);
    case "retryWake": return retryWake(request.record, request.pane);
    case "retireFirst": return retireFirstLaunch(request.first, request.replacement);
    case "retryFirst": return retryFirstLaunch(request.task, request.record);
    case "endFirst": return endFirstLaunch(request.task, request.record);
    case "routeLate": return routeLateLaunch(request.task, request.record);
    case "open": return openSession(request.session);
    case "close": return closeNoted(request.session, request.request);
    case "retire": return retireRecorded(request.round, request.source, request.target, request.forward);
    case "advance": return advanceRecorded(request.round, request.index, request.source);
  }
}

parentPort!.on("message", async ({ id, request }: { id: number; request: LifecycleJob }) => {
  try {
    await pluginsReady;
    parentPort!.postMessage({ id, value: await run(request) });
  }
  catch (error) { parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) }); }
});
