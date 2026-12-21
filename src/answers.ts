import { dirname } from "node:path";
import { messagePath, type Conversation } from "./continuation.ts";
import { requestSource } from "./request-source.ts";

export function unreadAnswers(session: Conversation, open: string[], spokeAt: number | undefined): string[] {
  return requestSource()?.replies?.unread(dirname(messagePath(session)), open, spokeAt) ?? [];
}

export function answersPrompt(ids: string[]): string | undefined {
  return requestSource()?.replies?.prompt(ids);
}
