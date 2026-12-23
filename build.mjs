import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";

import { build } from "esbuild";

const dev = process.argv.includes("--dev");

rmSync("dist", { recursive: true, force: true });

mkdirSync("dist/activity-tab", { recursive: true });
copyFileSync("plugins/activity-tab/panel.ts", "dist/activity-tab/panel.ts");

const relayDocument = "@axkirillov/relay-document";
cpSync(realpathSync(`node_modules/${relayDocument}`), `dist/node_modules/${relayDocument}`, { recursive: true });

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: "dist/passe.cjs",
  sourcemap: "external",
  sourcesContent: false,
  external: ["electron", "node-pty", relayDocument],
  minify: !dev,
  logLevel: "info",
});

await build({
  entryPoints: ["src/session-main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: "dist/session.cjs",
  external: [relayDocument],
  minify: !dev,
  logLevel: "info",
});

await build({
  entryPoints: ["src/guard-main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: "dist/guard.cjs",
  minify: !dev,
  logLevel: "info",
});

await build({
  entryPoints: ["src/round-worker.ts", "src/task-worker.ts", "src/line-worker.ts", "src/record-worker.ts", "src/expo-worker.ts", "src/lifecycle-worker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outdir: "dist",
  external: [relayDocument],
  outExtension: { ".js": ".cjs" },
  minify: !dev,
  logLevel: "info",
});

await build({
  entryPoints: ["src/preload.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: "dist/preload.cjs",
  external: ["electron"],
  minify: !dev,
  logLevel: "info",
});

const pagesWithLinkedStyles = new Set(["file-editor", "terminal"]);
for (const name of ["file-editor", "terminal", "host-terminal", "line", "logs", "worktrees", "palette", "waiting", "tracker", "tabs", "log-pages", "workflow", "ask-card", "reader"]) {
  await build({
    entryPoints: [`ui/src/${name}.ts`],
    bundle: true,
    format: "iife",
    loader: { ".wasm": "binary", ".css": pagesWithLinkedStyles.has(name) ? "css" : "text" },
    target: "es2022",
    outfile: `dist/assets/${name}.js`,
    minify: !dev,
    sourcemap: dev,
    logLevel: "info",
  });
}

await build({
  entryPoints: ["plugins/compose/compose.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: "dist/assets/compose.js",
  minify: !dev,
  sourcemap: dev,
  logLevel: "info",
});

for (const name of ["file-editor", "terminal", "document", "pane", "plugin-page", "waiting", "reader"]) {
  await build({
    entryPoints: [`src/${name}-preload.ts`], bundle: true, platform: "node", format: "cjs",
    target: "node22", outfile: `dist/${name}-preload.cjs`, external: ["electron"], minify: !dev,
  });
}

mkdirSync("dist", { recursive: true });
for (const page of [
  "line.html",
  "terminal.html",
  "host-terminal.html",
  "file-editor.html",
  "logs.html",
  "worktrees.html",
  "palette.html",
  "empty.html",
  "tracker.html",
  "log-pages.html",
  "workflow.html",
  "ask-card.html",
  "reader.html",
  "design.css",
])
  copyFileSync(`ui/${page}`, `dist/${page}`);
copyFileSync("plugins/waiting/waiting.html", "dist/waiting.html");
copyFileSync("assets/icon.png", "dist/icon.png");

await build({
  entryPoints: ["plugins/settings-editor/page/settings.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: "dist/assets/settings-editor.js",
  minify: !dev,
  sourcemap: dev,
  logLevel: "info",
});

function headCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

const missingAssets = readdirSync("dist").filter((file) => file.endsWith(".html")).flatMap((page) =>
  [...readFileSync(`dist/${page}`, "utf8").matchAll(/(?:href|src)="(assets\/[^"]+)"/g)]
    .map((match) => match[1])
    .filter((asset) => !existsSync(`dist/${asset}`))
    .map((asset) => `${page} -> ${asset}`));
if (missingAssets.length) throw new Error(`Pages reference assets the build did not write:\n${missingAssets.join("\n")}`);

writeFileSync("dist/build.json", `${JSON.stringify({ commit: headCommit() })}\n`);
