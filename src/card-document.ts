import { mkdirSync, readFileSync } from "node:fs";

import { enterCard, takeAnswer } from "./cards.ts";
import { defaultConfig, loadPassConfig } from "./passe-config.ts";

function cardKeymap() {
  try { return loadPassConfig().cardKeymap; }
  catch { return defaultConfig.cardKeymap; }
}

export async function openCard(file: string, cwd: string, task: string, session?: string) {
  const { openDocument } = await import("@axkirillov/relay-document");
  const document = await openDocument({
    file,
    cwd,
    text: readFileSync(file, "utf8"),
    framed: true,
    lineNumbers: false,
    footer: false,
    keymap: cardKeymap(),
    logs() {
      const dir = file + ".assets";
      mkdirSync(dir, { recursive: true });
      return dir;
    },
  });
  let leave: () => void;
  try {
    leave = enterCard(file, document.url, task, session);
  } catch (error) {
    document.close();
    throw error;
  }

  let poll: NodeJS.Timeout;
  const button = new Promise<string>((resolve, reject) => {
    poll = setInterval(() => {
      try {
        const answer = takeAnswer(file);
        if (answer) resolve(document.reply(answer.edited).report);
      } catch (error) {
        reject(error);
      }
    }, 250);
  });
  return {
    answer: Promise.race([button, document.answer.then(answer => answer.report)]),
    close() {
      clearInterval(poll);
      document.close();
      leave();
    },
  };
}
