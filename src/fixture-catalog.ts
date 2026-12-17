import { configureModels, parseCatalog, type Catalog } from "./models.ts";

export const fixtureCatalog: Catalog = parseCatalog({
  models: [
    { id: "opus", label: "Opus 5.5", agent: "claude", spec: "claude-opus-5-5", efforts: ["medium", "high", "xhigh", "max"] },
    { id: "fable", label: "Fable 5.2", agent: "claude", spec: "claude-fable-5-2", efforts: ["high", "xhigh", "max"] },
    { id: "astra", label: "Astra", agent: "pi", spec: "openai-codex/gpt-6.2-astra", efforts: ["medium", "high", "xhigh", "max"] },
    { id: "sol", label: "6.2 Sol", agent: "pi", spec: "openai-codex/gpt-6.2-sol", efforts: ["medium", "high", "xhigh", "max"] },
  ],
  defaults: { claude: "opus", pi: "sol" },
  expo: { agent: "claude", spec: "claude-opus-5-5", effort: "medium" },
  editor: { agent: "pi", spec: "openai-codex/gpt-6-luna", effort: "low" },
});

configureModels(fixtureCatalog);
