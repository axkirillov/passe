import { mount } from "../../plugins/waiting/card.ts";
import { moveOf } from "./keys.ts";
import { failedKey, markedLabel, offerFix } from "./fix-line.ts";
import { pressesKey } from "./key-button.ts";

offerFix(document.getElementById("trouble")!, "Session card", markedLabel);
pressesKey(document.getElementById("run")!, { key: "Enter" });
mount(passe.actions, moveOf, failedKey);
