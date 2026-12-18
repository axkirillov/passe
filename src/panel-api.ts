import type { ActivityUpdate } from "./activity.ts";
import type { DoneItem } from "./done-item.ts";
import type { ErrorReport } from "./error-report.ts";
import type { Listed } from "./inbox-item.ts";

export type Unsubscribe = () => void;

export type PanelApi = {
  count(n: number): void;
  hide(hidden: boolean): void;
  style(css: string): void;
  send(message: unknown): Promise<unknown>;
  onMessage(handler: (message: unknown) => void): Unsubscribe;
  openUrl(url: string): void;
  focus(pane: string): void;
  activity: {
    onUpdate(handler: (update: ActivityUpdate) => void): Unsubscribe;
    onSay(handler: (words: string) => void): Unsubscribe;
    take(id: string, secondary: boolean, record?: string): void;
    dismiss(id: string): void;
    errorAction(): Promise<{ label: string; key?: string } | undefined>;
    act(reports: ErrorReport[]): void;
  };
  inbox: {
    onItems(handler: (items: Listed[]) => void): Unsubscribe;
    open(id?: string): void;
    openTicket(id: string): void;
    refresh(): Promise<void>;
  };
  done: {
    onItems(handler: (items: DoneItem[] | null) => void): Unsubscribe;
    open(id: string): void;
    openLink(id: string): void;
  };
};

export type PanelMount = (element: HTMLElement, api: PanelApi) => void | (() => void);
