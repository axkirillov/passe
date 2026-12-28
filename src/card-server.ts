import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { taskOf } from "./about.ts";
import { awaitResult, reportAnswer, takeDeclined, takeReply } from "./ask.ts";
import { openCard } from "./card-document.ts";
import { addNews, closeUnanswered, readCardRecord, recordOutcome, settledOutcome, told, writeCardRecord } from "./card-outcome.ts";
import { taskHome } from "./paths.ts";

type Request = { file: string; cwd: string; declinedText?: string };

const outsideTheAskersProcessTree = '"$@" >/dev/null 2>&1 &';

export async function requestCard({ file, cwd, declinedText }: Request, script = process.argv[1]!): Promise<number> {
  writeCardRecord(file, { cwd, ...(declinedText === undefined ? {} : { declinedText }) });
  mkdirSync(taskHome(), { recursive: true });
  const launcher = spawn("/bin/sh", ["-c", outsideTheAskersProcessTree, "passe-card", process.execPath, ...process.execArgv, script, "--serve-card", file],
    { cwd: taskHome(), detached: true, stdio: "ignore" });
  await new Promise<void>((resolve, reject) => {
    launcher.once("error", reject);
    launcher.once("exit", () => resolve());
  });
  for (;;) {
    const outcome = settledOutcome(file);
    if (outcome !== undefined) {
      process.stdout.write(outcome);
      told([file]);
      return readCardRecord(file).code ?? 0;
    }
    await new Promise(wake => setTimeout(wake, 250));
  }
}

export async function serveCard(file: string) {
  const { cwd, declinedText, ...rest } = readCardRecord(file);
  if (cwd === undefined) throw new Error(`${file} has no card request.`);
  writeCardRecord(file, { ...rest, cwd, declinedText, server: process.pid });
  let card: Awaited<ReturnType<typeof openCard>> | undefined;
  const end = (code: number, text: string) => {
    recordOutcome(file, text, code);
    card?.close();
    process.exit(0);
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.once(signal, () => {
      closeUnanswered(file);
      card?.close();
      process.exit(0);
    });
  }
  try {
    card = await openCard(file, cwd, taskOf(cwd), process.env.PASSE_SESSION);
    const report = await card.answer;
    addNews(file);
    const result = await awaitResult(file);
    const reply = takeReply(file);
    const declined = takeDeclined(file);
    if (result) end(result.ok ? 0 : 1, `passe: ${result.ok ? result.note : result.why}\n`);
    else end(0, reply ?? reportAnswer(report, declined, declinedText));
  } catch (error) {
    end(1, `Card failed: ${String(error)}\n`);
  }
}
