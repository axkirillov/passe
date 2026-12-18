import { isAbsolute, relative, resolve } from "node:path";

export type PluginPage = {
  send(channel: string, data?: unknown): void;
  on(channel: string, handler: (data: unknown) => unknown): void;
  focus(): void;
  close(): void;
  onClose(handler: () => void): void;
};

export type PluginTerminalOptions = { cwd?: string; title?: string };
export type PluginTerminal = {
  onExit(handler: (code: number) => void): void;
  close(): void;
};

export type PageMessage = { channel: string; data?: unknown };

export function pageFile(dir: string, file: string): string | undefined {
  if (typeof file !== "string" || !file || isAbsolute(file)) return undefined;
  const full = resolve(dir, file);
  const inside = relative(dir, full);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) return undefined;
  return full;
}

export function pageMessageOf(value: unknown): PageMessage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { channel, data } = value as Record<string, unknown>;
  if (typeof channel !== "string" || !/^[a-z][a-z0-9:-]{0,63}$/.test(channel)) return undefined;
  return { channel, data };
}

export function pageHandlers() {
  const handlers = new Map<string, (data: unknown) => unknown>();
  const closers: (() => void)[] = [];
  return {
    on(channel: string, handler: (data: unknown) => unknown) {
      handlers.set(channel, handler);
    },
    async answer(message: PageMessage): Promise<{ ok: true; value: unknown } | { ok: false; why: string }> {
      const handler = handlers.get(message.channel);
      if (!handler) return { ok: false, why: `The plugin does not answer ${message.channel}.` };
      try {
        return { ok: true, value: await handler(message.data) };
      } catch (e) {
        return { ok: false, why: e instanceof Error ? e.message : String(e) };
      }
    },
    onClose(handler: () => void) {
      closers.push(handler);
    },
    closed() {
      for (const close of closers.splice(0)) {
        try { close(); } catch {}
      }
    },
  };
}
