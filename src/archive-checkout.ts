import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import { insidePath } from "./machine.ts";

export type Checkout = { cwd: string; main: string; key: string; admin: string };

function paths(record: Checkout) {
  const { main, admin, key } = record;
  if (!admin || basename(admin) !== admin || admin === "." || admin === "..") throw new Error("Invalid archived worktree registration.");
  const registration = join(main, ".git", "worktrees", admin);
  if (!lstatSync(registration).isDirectory()) throw new Error("The worktree registration is not a directory.");
  return { registration, held: join(registration, "passe-checkout"), backlink: join(registration, "gitdir"), lock: join(registration, "locked"), owner: `Passe archive ${key}\n` };
}

function present(path: string) {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function replaceLink(path: string, value: string) {
  const temp = `${path}.${randomUUID()}`;
  writeFileSync(temp, value, { flag: "wx" });
  try { renameSync(temp, path); } catch (error) { unlinkSync(temp); throw error; }
}

function pointsTo(registration: string, backlink: string, tree: string) {
  return resolve(insidePath(registration), readFileSync(backlink, "utf8").trimEnd()) === join(insidePath(tree), ".git");
}

function gitfileAt(path: string, record: Checkout, registration: string): string {
  const target = readFileSync(join(path, ".git"), "utf8").trimEnd();
  if (!target.startsWith("gitdir: ") || resolve(insidePath(record.cwd), target.slice(8)) !== insidePath(registration)) throw new Error("The checkout no longer points to its worktree registration.");
  return target.slice(8);
}

export function retainCheckout(record: Checkout, save: () => void): void {
  const { registration, held, backlink, lock, owner } = paths(record);
  if (present(held) || !pointsTo(registration, backlink, record.cwd)) throw new Error("The worktree registration no longer matches the checkout.");
  gitfileAt(record.cwd, record, registration);
  const previous = readFileSync(backlink, "utf8");
  writeFileSync(lock, owner, { flag: "wx" });
  let moved = false;
  try {
    renameSync(record.cwd, held);
    moved = true;
    replaceLink(backlink, `${join(insidePath(held), ".git")}\n`);
    save();
  } catch (error) {
    if (moved) {
      if (present(record.cwd)) throw new Error(`The archive stopped and the original path was taken. The complete checkout is at ${held}.`);
      renameSync(held, record.cwd);
      replaceLink(backlink, previous);
    }
    unlinkSync(lock);
    throw error;
  }
}

function owned(record: Checkout) {
  const p = paths(record);
  if (readFileSync(p.lock, "utf8") !== p.owner || !pointsTo(p.registration, p.backlink, p.held) || !lstatSync(p.held).isDirectory()) throw new Error("The saved checkout no longer matches this archive.");
  return p;
}

export function restoreCheckout(record: Checkout): void {
  const { registration, held, backlink, lock } = owned(record);
  if (present(record.cwd)) throw new Error(`${record.cwd} is occupied again — nothing was put back there.`);
  const savedLink = readFileSync(backlink, "utf8");
  const target = gitfileAt(held, record, registration);
  renameSync(held, record.cwd);
  try {
    const link = join(insidePath(record.cwd), ".git");
    replaceLink(backlink, `${target.startsWith("/") ? link : relative(insidePath(registration), link)}\n`);
    unlinkSync(lock);
  } catch (error) {
    renameSync(record.cwd, held);
    replaceLink(backlink, savedLink);
    throw error;
  }
}

export function heldCheckout(record: Checkout): { registration: string; held: string } {
  const { registration, held } = owned(record);
  return { registration, held };
}

export function checkoutGone({ main, admin }: Checkout): boolean {
  return present(join(main, ".git")) && !present(join(main, ".git", "worktrees", admin));
}

export async function trashCheckout(record: Checkout, trash: (path: string) => Promise<void>): Promise<void> {
  if (checkoutGone(record)) return;
  const { registration } = owned(record);
  await trash(registration);
  if (existsSync(registration)) throw new Error(`The archived checkout is still at ${registration}.`);
}

export function recoverCheckout(record: Checkout): "held" | "original" {
  const { registration, held, backlink, lock, owner } = paths(record);
  if (!present(lock) && !present(held) && present(record.cwd)) return "original";
  if (readFileSync(lock, "utf8") !== owner) throw new Error("The checkout is no longer reserved by this archive.");
  if (present(held)) {
    gitfileAt(held, record, registration);
    if (pointsTo(registration, backlink, record.cwd)) replaceLink(backlink, join(insidePath(held), ".git") + "\n");
    owned(record);
    return "held";
  } else if (present(record.cwd) && pointsTo(registration, backlink, record.cwd)) {
    unlinkSync(lock);
    return "original";
  } else throw new Error("The interrupted checkout move needs inspection.");
}
