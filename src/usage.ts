import type { Plugins } from "./plugins.ts";

export type UsageFact = { label: string; value: string };
export type UsageQuota = { label: string; pct: number; notes?: string[]; estimate?: string; detail?: UsageFact };
export type UsageGroup = { label: string; style: "funding" | "additional"; rows: (UsageFact | UsageQuota)[] };
export type UsageSection = {
  name: string;
  why?: string;
  rows: (UsageQuota | UsageFact | UsageGroup)[];
  summary?: { parts: UsageFact[]; title: string };
};
export type UsageContext = { taskHome: string; relayHome: string; models(): readonly { agent: string; spec: string }[] };
export type UsageWatch = { dispose(): void; modelsChanged?(): void };
export type UsageProvider = {
  read(ctx: UsageContext): Promise<{ text: string; hasValues: boolean }>;
  watch(ctx: UsageContext, publish: (sections: UsageSection[]) => void): UsageWatch;
};

export function usageProviderIn(loaded: Plugins): UsageProvider | undefined {
  const providers = loaded.plugins.filter(p => p.usage);
  if (providers.length > 1) throw new Error(`More than one plugin provides usage: ${providers.map(p => p.name).join(", ")}.`);
  return providers[0]?.usage;
}

export function usageMonitor(ctx: UsageContext, publish: (sections: UsageSection[]) => void) {
  let current: UsageProvider | undefined;
  let watch: UsageWatch | undefined;
  function use(next: UsageProvider | undefined) {
    if (current === next) return;
    current = next;
    watch?.dispose();
    watch = undefined;
    publish([]);
    if (next) watch = next.watch(ctx, sections => { if (next === current) publish(sections); });
  }
  return { use, modelsChanged: () => watch?.modelsChanged?.(), dispose: () => use(undefined) };
}
