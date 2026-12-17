import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { Screen } from '../src/screen.js';

test('Ghostty answers terminal queries while detached and emits an independent VT snapshot', async t => {
  const replies = [];
  const screen = await Screen.create({ cols: 40, rows: 8 }, data => replies.push(data.toString()));
  t.after(() => screen.dispose());
  screen.term.write('first\r\n' + 'history\r\n'.repeat(12) + '\x1b[3;6r\x1b[?6h\x1b[2;4H\x1b[6');
  screen.term.write('n');
  assert.deepEqual(replies, ['\x1b[2;4R']);
  const frame = screen.snapshot();
  assert.equal(frame.buffer, 'normal');
  assert.deepEqual(frame.cursor, { x: 3, y: 3, visible: true });
  const viewer = new headless.Terminal({ cols: frame.cols, rows: frame.rows, allowProposedApi: true });
  t.after(() => viewer.dispose());
  await new Promise(resolve => viewer.write(frame.ansi, resolve));
  assert.match(viewer.buffer.active.getLine(0).translateToString(true), /first/);
  assert.ok(viewer.modes.originMode);
  assert.equal(viewer.buffer.active.cursorY, frame.cursor.y);
  assert.equal(viewer.buffer.active.cursorX, frame.cursor.x);
});
