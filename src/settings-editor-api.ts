import type { PluginPage, PluginTerminal, PluginTerminalOptions } from "./plugin-page.ts";

export type Problem = { text: string };
export type SettingsAction = { id: string; label: string };
export type SettingsFile = {
  key: string;
  title: string;
  path: string;
  lang: "json" | "yaml";
  says: string;
  body: string;
  name?: string;
  actions: SettingsAction[];
  problems?: Problem[];
};
export type Saved = { ok: true; unchanged?: boolean } | { ok: false; problems: Problem[] };

export type SettingsEditorApi = {
  save(key: string, text: string): Promise<Saved>;
  act(key: string, action: string, input?: unknown): Promise<unknown>;
  page(file: string): PluginPage;
  terminal(command: string, args: string[], options?: PluginTerminalOptions): PluginTerminal;
};

export type SettingsEditor = { open(file: SettingsFile, passe: SettingsEditorApi): void };

export function settingsEditorOf(value: unknown): SettingsEditor | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "settingsEditor must be an object.";
  if (typeof (value as { open?: unknown }).open !== "function") return "settingsEditor needs an open function.";
  return value as SettingsEditor;
}
