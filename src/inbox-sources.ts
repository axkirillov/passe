import type { InboxItem, Listed } from "./inbox-item.ts";
import { add, list, remove, rewrite } from "./inbox.ts";
import { inboxDir, taskHome } from "./paths.ts";
import { loadPlugins, pluginsStamp, type Plugins } from "./plugins.ts";

export function inboxContext(dir = inboxDir()) {
  return {
    taskHome: taskHome(),
    inbox: {
      list: () => list(dir),
      add: (text: string, at: number) => add(text, dir, new Date(at)),
      remove: (id: string, keepEdited = false) => remove(id, dir, keepEdited),
      rewrite: (id: string, text: string) => rewrite(id, text, dir),
    },
  };
}
export type InboxContext = ReturnType<typeof inboxContext>;
export type InboxSource = {
  sync?(context: InboxContext & { openRequests(): string[]; manual?: boolean }): Promise<boolean>;
  blocked?(context: InboxContext, items: InboxItem[]): string[];
  priority?(context: InboxContext, items: InboxItem[]): string[];
  take?(context: InboxContext, text: string): boolean;
};

export function sourcesIn({ plugins }: Plugins) {
  return plugins.flatMap(({ name, inboxSource }) => inboxSource ? [{ name, ...inboxSource }] : []);
}
export type Sources = ReturnType<typeof sourcesIn>;

export function sourceCache() {
  let stamp: string | undefined;
  let pending: Promise<Sources>;
  return () => {
    const next = pluginsStamp();
    if (stamp !== next) {
      stamp = next;
      pending = loadPlugins().then(sourcesIn).catch(e => { stamp = undefined; throw e; });
    }
    return pending;
  };
}

export function inboxChecks(check: (manual: boolean) => Promise<void>) {
  let polling: Promise<void> | undefined;
  let refreshing: Promise<void> | undefined;
  return {
    poll() {
      if (!polling && !refreshing) polling = check(false).catch(e => reportSourceError("poll", e)).finally(() => { polling = undefined; });
      return polling;
    },
    refresh() {
      return refreshing ??= Promise.resolve(polling).then(() => check(true)).finally(() => { refreshing = undefined; });
    },
  };
}

export function reportSourceError(name: string, e: unknown) {
  process.stderr.write(`passe: inbox source ${name}: ${e instanceof Error ? e.message : e}\n`);
}

export function orderedInbox(items: InboxItem[], sources: Sources, context: InboxContext): Listed[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const pinned: Listed[] = [];
  for (const { name, priority } of sources) {
    try {
      for (const id of priority?.(context, items) ?? []) {
        const item = byId.get(id);
        if (item) { pinned.push({ ...item, onTop: true }); byId.delete(id); }
      }
    } catch (e) { reportSourceError(name, e); }
  }
  const blocked = new Set<string>();
  for (const { name, blocked: ids } of sources) {
    try {
      for (const id of ids?.(context, items) ?? []) blocked.add(id);
    } catch (e) { reportSourceError(name, e); }
  }
  return [...pinned, ...byId.values()].map(item => blocked.has(item.id) ? { ...item, blocked: true } : item);
}
