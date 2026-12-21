import type { HarnessHost } from "passe/plugin-api";

export let host: HarnessHost;

export function bind(api: HarnessHost): void {
  host = api;
}
