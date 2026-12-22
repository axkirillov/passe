import { fork } from "node:child_process";
import { writeFileSync } from "node:fs";
import { taskOf } from "./about.ts";
import { awaitResult, reportAnswer, takeDeclined, takeReply } from "./ask.ts";
import { openCard } from "./card-document.ts";
import { recordAnswer } from "./card-wake.ts";
import { keyOf, read } from "./parked.ts";

type Request = { file: string; cwd: string; owner: string; declinedText?: string };
type Answer = { code: number; text: string };

export function requestCard(request: Request): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = fork(process.argv[1], ["--serve-card"], { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("message", (answer: Answer) => {
      process.stdout.write(answer.text);
      resolve(answer.code);
    });
    child.once("exit", () => reject(new Error("The card server exited without a result.")));
    child.send(request);
  });
}

export async function serveCard({ file, cwd, owner, declinedText }: Request) {
  const key = keyOf(owner);
  writeFileSync(file + ".persistent", "");
  const card = await openCard(file, cwd, taskOf(cwd), process.env.PASSE_SESSION);
  let watch: NodeJS.Timeout | undefined;
  const detached = () => {
    watch = setInterval(() => {
      if (read(key)?.wake?.card !== file) {
        card.close();
        process.exit(0);
      }
    }, 1000);
  };
  if (process.connected) process.once("disconnect", detached);
  else detached();
  let answer: Answer;
  try {
    const report = await card.answer;
    const result = await awaitResult(file);
    const reply = takeReply(file);
    const declined = takeDeclined(file);
    answer = result
      ? { code: result.ok ? 0 : 1, text: `passe: ${result.ok ? result.note : result.why}\n` }
      : { code: 0, text: reply ?? reportAnswer(report, declined, declinedText) };
  } catch (error) {
    answer = { code: 1, text: `Card failed: ${String(error)}\n` };
  } finally {
    clearInterval(watch);
    process.off("disconnect", detached);
    card.close();
  }
  recordAnswer(file, answer.text);
  if (process.connected) process.send?.(answer, () => process.exit(0));
}
