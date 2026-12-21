import { requestSource } from "./request-source.ts";
import type { PastRequest, RequestAnswer } from "./plugin-api.ts";

export function history(beat?: () => void, strict = false): PastRequest[] {
  return requestSource()?.history?.list(beat, strict) ?? [];
}

export async function historySliced(pause: () => Promise<void>, beat?: () => void): Promise<PastRequest[]> {
  await pause();
  return requestSource()?.history?.sliced(pause, beat) ?? [];
}

export function historyUnder(wanted: (taskPath: string) => boolean): PastRequest[] {
  return requestSource()?.history?.filedUnder(wanted) ?? [];
}

export function answerOf(id: string): RequestAnswer {
  return requestSource()?.history?.answer(id) ?? {};
}
