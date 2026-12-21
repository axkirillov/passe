import type { WorkflowHost } from "passe/plugin-api";

export let host: WorkflowHost;

export function bind(services: WorkflowHost): void {
  host = services;
}
