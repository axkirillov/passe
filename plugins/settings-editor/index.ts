import type { PluginPage, SettingsEditor } from "passe/plugin-api";

type Save = { key: string; text: string };
type Act = { key: string; action: string; input?: unknown };

let page: PluginPage | undefined;

export const settingsEditor: SettingsEditor = {
  open(file, passe) {
    if (!page) {
      const opened = passe.page("page/settings.html");
      opened.on("save", (data) => passe.save((data as Save).key, (data as Save).text));
      opened.on("check", (data) => passe.check((data as Save).key, (data as Save).text));
      opened.on("act", (data) => passe.act((data as Act).key, (data as Act).action, (data as Act).input));
      opened.on("close", () => opened.close());
      opened.onClose(() => {
        if (page === opened) page = undefined;
      });
      page = opened;
    }
    page.send("open", file);
    page.focus();
  },
};
