import type { SettingsEditor } from "./plugin-api.ts";
export type { Saved, SettingsAction, SettingsEditor, SettingsEditorApi, SettingsFile, SettingsHint, SettingsProblem } from "./plugin-api.ts";

export function settingsEditorOf(value: unknown): SettingsEditor | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "settingsEditor must be an object.";
  if (typeof (value as { open?: unknown }).open !== "function") return "settingsEditor needs an open function.";
  return value as SettingsEditor;
}
