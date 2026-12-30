import assert from "node:assert/strict";

import { uiFile } from "./ui-scheme.ts";

assert.equal(uiFile("passe-ui://app/assets/composer.js", "/dist"), "/dist/assets/composer.js");
assert.equal(uiFile("passe-ui://app/design.css", "/dist"), "/dist/design.css");
assert.equal(uiFile("passe-ui://app/../secret", "/dist"), "/dist/secret", "the URL parser folds .. before it reaches the folder");
assert.equal(uiFile("passe-ui://app/..%2f..%2fetc%2fpasswd", "/dist"), undefined, "an escaped slash does not leave the folder");
assert.equal(uiFile("passe-ui://other/design.css", "/dist"), undefined);
assert.equal(uiFile("file:///dist/design.css", "/dist"), undefined);
assert.equal(uiFile("passe-ui://app/", "/dist"), undefined);
console.log("ok   passe-ui://app/ serves only files inside passe's own UI folder");
