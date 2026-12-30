import { titled } from "../../ui/src/say.ts";

type Named = { worktree: string; named?: string; expo?: { task: string }; ticket?: { key: string } };

export function rowTitle({ worktree, named, expo, ticket }: Named): string {
  return expo?.task ?? named ?? titled(worktree, ticket?.key);
}
