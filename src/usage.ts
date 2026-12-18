import type { Plugins } from "./plugins.ts";
import type { UsageFact, UsageQuota, UsageGroup, UsageSection, UsageContext, UsageWatch, UsageProvider } from "./plugin-api.ts";
export type { UsageFact, UsageQuota, UsageGroup, UsageSection, UsageContext, UsageWatch, UsageProvider };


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
