export type Build = { tag: string; commit: string };

export const buildRepository = "axkirillov/passe";
export const latestBuildArgs = ["api", `repos/${buildRepository}/releases/latest`, "--jq", "{tag: .tag_name, commit: .target_commitish, draft, prerelease}"];

export function parsePublishedBuild(out: string): Build | undefined {
  try {
    const { tag, commit, draft, prerelease } = JSON.parse(out);
    if (draft || prerelease || typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) return undefined;
    if (tag !== `build-${commit.slice(0, 7)}`) return undefined;
    return { tag, commit };
  } catch {
    return undefined;
  }
}
