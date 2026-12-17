const { app, BrowserWindow, webContents } = require('electron');
const { resolve } = require('node:path');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

app.commandLine.appendSwitch('disable-webgl');
require(resolve('dist/passe.cjs'));

async function until(description, check) {
  process.stderr.write(`Waiting for ${description}\n`);
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out: ${description}`);
}

async function prove() {
  const [session, pid, interaction] = process.argv.slice(-3);
  const page = name => webContents.getAllWebContents().find(view => view.getURL().endsWith(`/${name}.html`));
  const line = await until('Passe line', () => page('line'));
  const row = `document.querySelector('[data-session="${session}"]')`;
  await until('session row', () => line.executeJavaScript(`!!${row}`));
  assert.doesNotMatch(await line.executeJavaScript(`${row}.textContent`), /\b(?:ready|readiness)\b/i);
  await line.executeJavaScript(`${row}.click()`);
  const view = await until('Ghostty viewer', () => page('host-terminal'));
  view.on('console-message', event => { if (event.level === 'error') process.stderr.write(`Viewer: ${event.message}\n`); });
  view.on('render-process-gone', (_event, details) => process.stderr.write(`Viewer exited: ${details.reason}\n`));
  if (interaction === 'write') {
    await until('control refused', () => view.executeJavaScript(`document.getElementById('notice')?.textContent.includes('Another viewer has control')`));
    const reloaded = once(view, 'did-finish-load', { signal: AbortSignal.timeout(10000) });
    await line.executeJavaScript(`${row}.click()`);
    await reloaded;
    assert.equal(page('host-terminal'), view);
  }
  await until('terminal canvas', () => view.executeJavaScript('!!document.querySelector("#terminal canvas")'));
  await view.executeJavaScript(`(() => {
    const rows = new Map();
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...args) {
      if (this.canvas.closest('#terminal')) {
        if (!rows.has(y)) rows.set(y, new Map());
        rows.get(y).set(x, text);
      }
      return fillText.call(this, text, x, y, ...args);
    };
    window.paintedText = () => [...rows.values()].map(row => [...row].sort(([a],[b]) => a-b).map(([,s]) => s).join('')).join('\\n');
  })()`);
  const window = BrowserWindow.fromWebContents(view);
  const [width, height] = window.getSize();
  window.setSize(width + 60, height + 40);
  const screen = () => view.executeJavaScript('window.paintedText()');
  await until('same PTY child', async () => (await screen()).includes(`CHILD=${pid}`));
  if (interaction === 'write') {
    window.focus();
    view.focus();
    view.sendInputEvent({ type: 'keyDown', keyCode: 'X' });
    view.sendInputEvent({ type: 'char', keyCode: 'x' });
    view.sendInputEvent({ type: 'keyUp', keyCode: 'X' });
  }
  await until('input survived detach', async () => (await screen()).includes('INPUT=x'));
  if (interaction === 'write') {
    view.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: ['meta'] });
  } else {
    await view.executeJavaScript('setTimeout(() => document.getElementById("close").click(), 0); true');
  }
  await until('viewer detached', () => view.isDestroyed());
  assert.ok(!line.isDestroyed());
  process.stdout.write(`verified ${interaction} ${session} ${pid}\n`, () => app.exit(0));
}

prove().catch(error => { console.error(error); app.exit(1); });
