import assert from "node:assert/strict";
import { checkoutFailure, NoRoom, readRoom, requireRoom, roomFor, type Room } from "./checkout-room.ts";

const gib = 1024 ** 3;
const group = "/sys/fs/btrfs/uuid/qgroups/0_258";
const output = (values: Record<string, number>, mount = "rw,subvolid=258,subvol=/box") => [
  "path /home/me/worktrees/app",
  "df /dev/vdb1 303235072 187440108 104857600 63% /",
  `checkout ${gib}`,
  `mount 1 0 0:39 /box / rw,noatime - btrfs /dev/vdb1 ${mount}`,
  "mount 2 1 0:40 / /home/me/other rw - tmpfs tmpfs rw",
  "device /sys/fs/btrfs/uuid/devices/vdb1",
  ...Object.entries(values).map(([name, value]) => `qgroup ${group}/${name} ${value}`),
  "qgroup /sys/fs/btrfs/uuid/qgroups/0_256/limit_flags 1",
  "",
].join("\n");
const nearlyFull = { limit_flags: 1, max_referenced: 193273528320, referenced: 193273401344, max_exclusive: 0, exclusive: 193273401344 };

const room = readRoom(output(nearlyFull))!;
assert.deepEqual(room, { diskFree: 100 * gib, checkout: gib, quota: { left: 126976, limit: 180 * gib } });
assert.equal(readRoom(output({ ...nearlyFull, limit_flags: 0 }))!.quota, undefined, "a quota group without a limit does not count");
assert.deepEqual(readRoom(output({ ...nearlyFull, limit_flags: 3, max_exclusive: 193273401345 }))!.quota, { left: 1, limit: 193273401345 }, "the tighter limit counts");
assert.equal(readRoom(output(nearlyFull, "rw,subvolid=999"))!.quota, undefined, "another subvolume's quota does not count");
assert.equal(readRoom("path /tmp\n"), undefined);

const refused = (given: Room) => {
  try { requireRoom("/w/app/one", "/r/app", () => given); }
  catch (error) { assert.ok(error instanceof NoRoom); return error; }
  return undefined;
};
const why = refused(room)!;
assert.match(why.message, /Btrfs quota has 124\.0 KiB left of 180\.0 GiB\. The disk has 100\.0 GiB free/);
assert.match(why.message, /needs about 1\.5 GiB\. No worktree or branch was created\./);
assert.deepEqual([why.at, why.repo], ["/w/app/one", "/r/app"]);
assert.equal(refused({ ...room, quota: { left: 2 * gib, limit: 180 * gib } }), undefined);
assert.match(refused({ diskFree: gib, checkout: gib })!.message, /The disk has 1\.0 GiB free\./, "a full disk without a quota is reported too");
assert.doesNotThrow(() => requireRoom("/w", "/r", () => undefined), "an unreadable disk does not stop a checkout");

const full = Object.assign(new Error("Command failed"), { stderr: "Preparing worktree\nfatal: cannot create directory at '.idea': No space left on device\n" });
const stopped = checkoutFailure(full, "/w/app/one", "/r/app", undefined, () => room);
assert.ok(stopped instanceof NoRoom);
assert.match(stopped.message, /124\.0 KiB left.*Git stopped: fatal: cannot create directory at '\.idea': No space left on device\./);
const other = new Error("fatal: invalid reference");
assert.equal(checkoutFailure(other, "/w", "/r", undefined, () => room), other, "any other failure is passed on unchanged");

const here = roomFor("/tmp/passe-absent/deeper", process.cwd());
assert.ok(here && here.diskFree > 0 && here.checkout > 0, "the probe reads this machine through the nearest existing folder");
console.log("ok   a worktree needs room under the disk and its Btrfs quota");
