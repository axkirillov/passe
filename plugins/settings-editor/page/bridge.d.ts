type Problem = { text: string };
type SettingsAction = { id: string; label: string };
type SettingsFile = { key: string; title: string; path: string; lang: "json" | "yaml"; name?: string; actions: SettingsAction[]; says: string; body: string; problems?: Problem[] };
type Saved = { ok: true; unchanged?: boolean } | { ok: false; problems: Problem[] };
type RenamedFile = { ok: true; key: string; title: string; path: string; name: string } | { ok: false; why: string };

declare const passePage: {
  send(channel: string, data?: unknown): void;
  invoke(channel: string, data?: unknown): Promise<unknown>;
  on(channel: string, handler: (data: unknown) => void): void;
};
