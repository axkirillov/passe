import { stamped, taskOf } from "./about.ts";
import { harnessOf } from "./agent.ts";
import { atomic } from "./atomic.ts";
import { heldByRequest, heldForAnswer, heldForHandoff } from "./border.ts";
import { conditionProblem, fit } from "./condition.ts";
import { problems } from "./config-check.ts";
import { preparedMessage, saveMessage } from "./continuation.ts";
import { exitConfirmed } from "./exited-owner.ts";
import { firstLaunchUpdates } from "./first-launch.ts";
import { lockFolder, lockFolderAsync } from "./folder-lock.ts";
import { betweenTurns } from "./handoff-watch.ts";
import { profile, requireProfile, validHarnessId } from "./harness-models.ts";
import { harnesses, resumeFlags } from "./harness-plugins.ts";
import { flagValue } from "./launch-record.ts";
import { claimed, roundFor } from "./log.ts";
import { reloadModels } from "./model-config.ts";
import { catalog, defaultModelId, modelAlias, modelAliases, modelFor, models } from "./models.ts";
import { logDir, logsDir, taskRounds, requestOf, roundDir, roundIdOf, roundIds, workflowDir, workflowsDir } from "./paths.ts";
import { leftPaneOf } from "./record-steps.ts";
import { canSealHostLaunch, isHost } from "./session-host.ts";
import { matches } from "./session-identity.ts";
import { allRecords, recordsAt } from "./session-record.ts";
import { moveIn } from "./task-layout.ts";
import { readStateText } from "./state-file.ts";
import { LineCounter, parseDocument, stringify, type YAMLError } from "yaml";

import type { WorkflowHost } from "./plugin-api.ts";

export function workflowHost(): WorkflowHost {
  return {
    stamped, taskOf,
    harnessOf,
    atomic,
    heldByRequest, heldForAnswer, heldForHandoff,
    conditionProblem, fit,
    problems,
    preparedMessage, saveMessage,
    exitConfirmed,
    firstLaunchUpdates,
    lockFolder, lockFolderAsync,
    betweenTurns,
    profile, requireProfile, validHarnessId,
    harnesses, resumeFlags,
    flagValue,
    claimed, roundFor,
    reloadModels,
    catalog, defaultModelId, modelAlias, modelFor, get models() { return models; },
    modelAliases: () => modelAliases().map(([name]) => name),
    logDir, logsDir, taskRounds, requestOf, roundDir, roundIdOf, roundIds, workflowDir, workflowsDir,
    leftPaneOf,
    canSealHostLaunch, isHost,
    matches,
    allRecords, recordsAt,
    readStateText, moveIn,
    yaml(text) {
      const lines = new LineCounter();
      const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });
      return {
        errors: doc.errors.map(located),
        warnings: doc.warnings.map(located),
        line(path) {
          const node = doc.getIn(path, true) as { range?: number[] } | undefined;
          return lines.linePos(node?.range?.[0] ?? 0).line;
        },
        value: () => doc.toJS({ maxAliasCount: 0 }),
      };
    },
    stringify,
  };
}

function located(e: YAMLError): { message: string; line?: number } {
  const line = e.linePos?.[0].line;
  return line === undefined ? { message: e.message } : { message: e.message, line };
}
