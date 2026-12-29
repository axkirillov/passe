import { profile } from "../../src/harness-models.ts";
import { effortLabel, modelAlias, modelAliases, modelFor, models, type Model, type EffortId as PickEffortId } from "../../src/models.ts";
import type { Session } from "../../src/line.ts";
import { matchesModel, parkedPick, restartFlag, waitingFor, type ParkedOn, type Restart } from "../../src/rowmenu.ts";
import { steps } from "../waiting/steps.ts";
import type { LineSwitcher, RowMenuItem as Item, WaitingAction } from "passe/plugin-api";

const noModels: Item[] = [
  { kind: "note", label: "No harness has a model yet." },
  { kind: "act", label: "Open plugin settings", act: "models" },
];

const copyName: Item = { kind: "act", label: "Copy name", act: "copyName" };

const digits = [..."1234567890"];

export function withKeys(items: Item[]): Item[] {
  const chosen = (item: Item) => item.kind === "separator" || item.kind === "note" ? undefined : item.key;
  const taken = new Set(items.flatMap((item) => chosen(item) ?? []));
  return items.map((item): Item => {
    if (item.kind === "separator" || item.kind === "note") return item;
    const key = item.key ?? [...item.label.toLowerCase()].find((letter) => /[a-z]/.test(letter) && !taken.has(letter)) ?? digits.find((digit) => !taken.has(digit));
    if (key) taken.add(key);
    const keyed = key ? { ...item, key } : item;
    return keyed.kind === "submenu" ? { ...keyed, items: withKeys(keyed.items) } : keyed;
  });
}

export type Link = { label: string; url: string };

export function linksOf(row: Pick<Session, "pr" | "prs" | "ticket">): Link[] {
  return [
    ...(row.prs ?? (row.pr ? [row.pr] : [])).map(pr => ({ label: `PR #${pr.number}`, url: pr.url })),
    ...(row.ticket ? [{ label: row.ticket.key, url: row.ticket.url }] : []),
  ];
}

function opens(links: readonly Link[], acts: { task: string; log: string }): Item {
  return {
    kind: "submenu",
    label: "Open",
    items: [
      { kind: "act", label: "Task", act: acts.task },
      { kind: "act", label: "Log", act: acts.log },
      ...links.map((link): Item => ({ kind: "act", label: link.label, act: `url:${link.url}` })),
    ],
  };
}

const parkedOpens = { task: "parkedTask", log: "parkedLog" };

export function scheduledItems(links: readonly Link[] = []): Item[] {
  return withKeys([
    opens(links, parkedOpens),
    { kind: "separator" },
    { kind: "act", label: "Wake now", act: "wakeNow" },
    { kind: "act", label: "Wake with a message…", act: "wakeNowWith", key: "m" },
    { kind: "act", label: "Park it", act: "parkScheduled" },
    { kind: "act", label: "Archive it", act: "archiveParked" },
    { kind: "act", label: "Forget", act: "forgetParked" },
    { kind: "separator" },
    copyName,
  ]);
}

export function parkedItems(links: readonly Link[] = [], was?: ParkedOn): Item[] {
  const asItWas = was && models.length ? parkedPick(was) : undefined;
  return withKeys([
    ...(asItWas ? [
      { kind: "act", label: "Wake now", act: `wake:${asItWas.model}:${asItWas.effort}` },
      { kind: "act", label: "Wake with a message…", act: `wakeWith:${asItWas.model}:${asItWas.effort}`, key: "m" },
    ] satisfies Item[] : []),
    opens(links, parkedOpens),
    { kind: "separator" },
    ...(models.length ? [] : noModels),
    ...models.map((model): Item => {
      const on = !!was && was.agent === model.agent && matchesModel(was.model, model);
      return {
        kind: "submenu",
        label: model.label,
        checked: on,
        items: model.efforts.map((effort): Item => ({
          kind: "act",
          label: effortLabel[effort],
          act: `wake:${model.id}:${effort}`,
          checked: on && was.effort?.trim().toLowerCase() === effort,
        })),
      };
    }),
    { kind: "separator" },
    { kind: "act", label: "Archive it", act: "archiveParked" },
    { kind: "act", label: "Forget", act: "forgetParked" },
    { kind: "separator" },
    copyName,
  ]);
}


export function rowItems(session: Session, pending?: Restart, switcher?: LineSwitcher | string, waits: readonly WaitingAction[] = steps): Item[] {
  const items: Item[] = [
    opens(linksOf(session), { task: "task", log: "log" }),
  ];
  if (switcher || (session.request && !session.request.onScreen)) items.push({ kind: "separator" });
  if (switcher) items.push({ kind: "submenu", label: "Switch to", items: switchItems(switcher, session, pending) });
  if (session.request && !session.request.onScreen) items.push({ kind: "act", label: "Show request", act: "show" });
  items.push({ kind: "separator" });
  if (session.bucket === "noWindow") items.push({ kind: "act", label: "Bring it back", act: "revive" });
  else {
    const waiting = waitingFor(session);
    if (waiting) items.push({ kind: "note", label: waiting }, ...(session.stalled ? [{ kind: "act", label: "Ask again", act: "askEndAgain" } satisfies Item] : []));
    else {
      items.push({ kind: "act", label: "Park it", act: "park" });
      for (const { act, label } of waits) items.push({ kind: "act", act, label });
      items.push({ kind: "act", label: "Archive it", act: "archive" });
    }
    if (!waiting && session.workflow) items.push({ kind: "act", label: "Done", act: "done" });
    if (!waiting) items.push({ kind: "act", label: "Close", act: "close" });
  }
  items.push({ kind: "separator" }, copyName, { kind: "submenu", label: "More", items: more(session) });
  return withKeys(items);
}

function variant(session: Session, pending: Restart | undefined, model: Model, chrome: boolean): Item {
  const { checked, effortItem } = modelChoice(session, pending, model, chrome);
  return {
    kind: "submenu",
    label: chrome ? `${model.label} with Chrome` : model.label,
    checked,
    items: model.efforts.map(effortItem),
  };
}

function modelChoice(session: Session, pending: Restart | undefined, model: Model, chrome: boolean) {
  const moving = typeof session.moving === "object" ? session.moving : undefined;
  const on = session.agent === model.agent && matchesModel(session.model, model);
  const checked = moving ? moving.model === model.id && !!moving.chrome === chrome : on && (!chrome || !!pending?.chrome);
  const effortItem = (effort: PickEffortId): Extract<Item, { kind: "act" }> => {
    const flag = `${restartFlag(model.agent, effort)}${chrome ? " --chrome" : ""}`;
    return {
      kind: "act",
      label: effortLabel[effort],
      act: `${on ? "pick" : "move"}:${model.id}:${effort}${chrome ? ":chrome" : ""}`,
      checked: checked && (moving ? moving.effort === effort : on && pending ? pending.flag === flag : session.effort === effort),
    };
  };
  return { checked, effortItem };
}

function switchItems(switcher: LineSwitcher | string, session: Session, pending?: Restart): Item[] {
  if (typeof switcher === "string") return [{ kind: "note", label: switcher }];
  if (!models.length) return noModels;
  try {
    const groups = switcher({ models, aliases: modelAliases().map(([name]) => name) });
    const result: Item[] = [];
    for (const group of groups) {
      if (typeof group.label !== "string" || !group.label.trim()) throw new Error("Each switcher group needs a label.");
      let items: Item[];
      if ("models" in group && Array.isArray(group.models) && !("aliases" in group)) {
        items = group.models.flatMap(id => {
          const model = modelFor(id);
          const plain = variant(session, pending, model, false);
          return profile(model.agent)?.chrome && session.address ? [plain, variant(session, pending, model, true)] : [plain];
        });
      } else if ("aliases" in group && Array.isArray(group.aliases) && !("models" in group)) {
        items = group.aliases.map(name => {
          const pick = modelAlias(name);
          if (!pick) throw new Error(`Unknown alias: ${name}.`);
          const model = modelFor(pick.model);
          const item = modelChoice(session, pending, model, false).effortItem(pick.effort);
          return { ...item, label: `${name} (${model.label}, ${item.label})` };
        });
      } else throw new Error(`Group ${group.label} needs a list of models or aliases.`);
      if (items.length) result.push({ kind: "submenu", label: group.label, items, checked: items.some(item => "checked" in item && item.checked) });
    }
    return result.length ? result : [{ kind: "note", label: "The switcher offers no models." }];
  } catch (e) {
    return [{ kind: "note", label: `Line switcher: ${e instanceof Error ? e.message : String(e)}` }];
  }
}

function more(session: Session): Item[] {
  return [
    { kind: "act", label: "Rename…", act: "rename" },
    ...(session.first === undefined ? [] : [{ kind: "act" as const, label: "Requests first", act: "first", checked: session.first }]),
  ];
}

export function expoItems(): Item[] {
  return withKeys([{ kind: "act", label: "Close", act: "closeExpo" }]);
}
