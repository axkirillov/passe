import { profile, requireProfile } from "./harness-models.ts";
import { defaultModelId, defaultPick, effortLabel, modelAlias, modelAliases, modelFor, models, type Model, type ModelId as PickModelId, type ModelPick, type EffortId as PickEffortId } from "./models.ts";
import type { Session } from "./line.ts";
import type { Pr } from "./prs.ts";
import type { Ticket } from "./tickets.ts";

export type Item =
  | { kind: "separator" }
  | { kind: "note"; label: string }
  | {
      kind: "act";
      label: string;
      act: Act;
      key?: string;
      checked?: boolean;
    }
  | {
      kind: "submenu";
      label: string;
      key?: string;
      checked?: boolean;
      items: Item[];
    };

export type Act =
  | "copyName"
  | "task"
  | "parkedTask"
  | "parkedLog"
  | "parkedPr"
  | "parkedTicket"
  | "log"
  | "show"
  | "pr"
  | "ticket"
  | "rename"
  | "first"
  | "revive"
  | "close"
  | "closeExpo"
  | "park"
  | "archive"
  | "askEndAgain"
  | "done"
  | "forgetParked"
  | "archiveParked"
  | "schedule"
  | "snooze"
  | "parkScheduled"
  | "wakeNow"
  | "models"
  | `pick:${PickModelId}:${PickEffortId}`
  | `pick:${PickModelId}:${PickEffortId}:chrome`
  | `move:${PickModelId}:${PickEffortId}`
  | `move:${PickModelId}:${PickEffortId}:chrome`
  | `wake:${PickModelId}:${PickEffortId}`;

const noModels: Item[] = [
  { kind: "note", label: "There is no models.json." },
  { kind: "act", label: "Open models.json", act: "models" },
];

const copyName: Item = { kind: "act", label: "Copy name", act: "copyName" };

const digits = [..."1234567890"];

export function withKeys(items: Item[]): Item[] {
  const taken = new Set<string>();
  return items.map((item): Item => {
    if (item.kind === "separator" || item.kind === "note") return item;
    const key = [...item.label.toLowerCase()].find((letter) => /[a-z]/.test(letter) && !taken.has(letter)) ?? digits.find((digit) => !taken.has(digit));
    if (key) taken.add(key);
    const keyed = key ? { ...item, key } : item;
    return keyed.kind === "submenu" ? { ...keyed, items: withKeys(keyed.items) } : keyed;
  });
}

function opens(pr: Pr | undefined, ticket: Ticket | undefined, acts: { task: Act; log: Act; pr: Act; ticket: Act }): Item {
  return {
    kind: "submenu",
    label: "Open",
    items: [
      { kind: "act", label: "Task", act: acts.task },
      { kind: "act", label: "Log", act: acts.log },
      ...(pr ? [{ kind: "act", label: `PR #${pr.number}`, act: acts.pr } satisfies Item] : []),
      ...(ticket ? [{ kind: "act", label: ticket.key, act: acts.ticket } satisfies Item] : []),
    ],
  };
}

const parkedOpens = { task: "parkedTask", log: "parkedLog", pr: "parkedPr", ticket: "parkedTicket" } as const;

export type Restart = { flag: string; label: string; choice?: ModelPick; chrome?: true };

export function restartFlag(agent: Session["agent"], effort: PickEffortId): string {
  return `${requireProfile(agent).effortFlag} ${effort}`;
}

export function restartFor(act: Act, session?: Session): Restart | undefined {
  const [kind, modelId, effortId, extra] = act.split(":");
  if (kind !== "pick" || (extra !== undefined && extra !== "chrome")) return undefined;
  const model = models.find((model) => model.id === modelId);
  if (!model) return undefined;
  if (session && !onModel(session, model.agent, model.id)) return undefined;
  const effort = model.efforts.find((effort) => effort === effortId);
  if (!effort) return undefined;
  const choice = { model: model.id, effort };
  if (extra !== "chrome") return { flag: restartFlag(model.agent, effort), label: effortLabel[effort], choice };
  if (!profile(model.agent)?.chrome) return undefined;
  return { flag: `${restartFlag(model.agent, effort)} --chrome`, label: `${effortLabel[effort]} with Chrome`, choice, chrome: true };
}

function onModel(session: Session, agent: Session["agent"], id: PickModelId): boolean {
  const model = models.find((entry) => entry.id === id && entry.agent === agent);
  return !!model && session.agent === agent && matchesModel(session.model, model);
}

export function matchesModel(value: string | undefined, model: Model): boolean {
  if (!value) return false;
  const actual = value.toLowerCase();
  const spec = model.spec.toLowerCase();
  const name = spec.split("/").at(-1)!;
  return actual === spec || actual === name || actual.startsWith(`${name}-`);
}

export function withRestart(pending: Restart | undefined, want: Restart): Restart | undefined {
  return want.choice && pending?.flag === want.flag ? undefined : want;
}

export type ParkedOn = { agent: Session["agent"]; model?: string; effort?: string };

export function parkedPick(was: ParkedOn): ModelPick {
  const equivalent = models.filter(entry => matchesModel(was.model, entry));
  const model = equivalent.find(entry => entry.agent === was.agent) ?? (equivalent.length === 1 ? equivalent[0] : undefined);
  if (!model) return defaultPick(defaultModelId(models.some(entry => entry.agent === was.agent) ? was.agent : undefined));
  const effort = model.efforts.find((one) => one === was.effort?.trim().toLowerCase());
  return effort ? { model: model.id, effort } : defaultPick(model.id);
}

export function scheduledItems(pr?: Pr, ticket?: Ticket): Item[] {
  return withKeys([
    opens(pr, ticket, parkedOpens),
    { kind: "separator" },
    { kind: "act", label: "Wake now", act: "wakeNow" },
    { kind: "act", label: "Park it", act: "parkScheduled" },
    { kind: "act", label: "Archive it", act: "archiveParked" },
    { kind: "act", label: "Forget", act: "forgetParked" },
    { kind: "separator" },
    copyName,
  ]);
}

export function parkedItems(pr?: Pr, was?: ParkedOn, ticket?: Ticket): Item[] {
  const asItWas = was && models.length ? parkedPick(was) : undefined;
  return withKeys([
    ...(asItWas ? [{ kind: "act", label: "Wake now", act: `wake:${asItWas.model}:${asItWas.effort}` } satisfies Item] : []),
    opens(pr, ticket, parkedOpens),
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

export type SwitchGroup = { label: string; models: readonly string[] } | { label: string; aliases: readonly string[] };
export type LineSwitcher = (catalog: { models: readonly Model[]; aliases: readonly string[] }) => readonly SwitchGroup[];

export function rowItems(session: Session, pending?: Restart, switcher?: LineSwitcher | string): Item[] {
  const items: Item[] = [
    opens(session.pr, session.ticket, { task: "task", log: "log", pr: "pr", ticket: "ticket" }),
  ];
  if (switcher || (session.relay && !session.relay.onScreen)) items.push({ kind: "separator" });
  if (switcher) items.push({ kind: "submenu", label: "Switch to", items: switchItems(switcher, session, pending) });
  if (session.relay && !session.relay.onScreen) items.push({ kind: "act", label: "Show relay", act: "show" });
  items.push({ kind: "separator" });
  if (session.bucket === "noWindow") items.push({ kind: "act", label: "Bring it back", act: "revive" });
  else {
    const waiting = waitingFor(session);
    if (waiting) items.push({ kind: "note", label: waiting }, ...(session.stalled ? [{ kind: "act", label: "Ask again", act: "askEndAgain" } satisfies Item] : []));
    else items.push({ kind: "act", label: "Park it", act: "park" }, { kind: "act", label: "Snooze it…", act: "snooze" }, { kind: "act", label: "Schedule it…", act: "schedule" }, { kind: "act", label: "Archive it", act: "archive" });
    if (!waiting && session.workflow) items.push({ kind: "act", label: "Done", act: "done" });
    if (!waiting) items.push({ kind: "act", label: "Close", act: "close" });
  }
  items.push({ kind: "separator" }, copyName, { kind: "submenu", label: "More", items: more(session) });
  return withKeys(items);
}

export function expoItems(): Item[] {
  return withKeys([{ kind: "act", label: "Close", act: "closeExpo" }]);
}

export function waitingFor(session: Session): string | undefined {
  if (session.stalled) return session.stalled === "missing" ? "The request to write its note did not reach it." : "It stopped without writing its note.";
  if (session.closing) return "Closing — waiting for its note.";
  if (session.archiving) return "Archiving — waiting for its note.";
  if (session.snoozeUntil !== undefined) return "Snoozing — waiting for its note.";
  if (session.scheduling) return "Scheduling — waiting for its note and condition.";
  if (session.parking) return "Parking — waiting for its note.";
  return undefined;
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
    { kind: "act", label: "Relays first", act: "first", checked: session.first },
  ];
}
