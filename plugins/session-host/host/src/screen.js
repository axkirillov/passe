const binding = import.meta.resolve('@gkoreli/ghostty-vt-js/browser-terminal');
const load = path => import(new URL(path, binding));
const [{ Ghostty }, { instantiateEmulator }, { installEffects }, { formatTerminal }, abi, { getScalar }] = await Promise.all([
  load('ghostty.js'), load('../terminal-screen-emulator/wasm-loader.js'), load('vt/effects.js'),
  load('../wasm/formatter.js'), load('../wasm/abi.js'), load('../wasm/conventions.js'),
]);

export class Screen {
  static async create({ cols, rows }, reply) {
    const ghostty = Ghostty.fromInstance(await instantiateEmulator());
    const term = ghostty.createTerminal({ cols, rows, maxScrollback: 256 });
    return new Screen(ghostty, term, reply);
  }

  constructor(ghostty, term, reply) {
    this.api = ghostty.exports;
    this.term = term;
    this.effects = installEffects(this.api, term.handle, { onWritePty: bytes => reply(Buffer.from(bytes)) });
  }

  snapshot() {
    const { api, term } = this;
    const { cols, rows } = term;
    const mode = (n, ansi = false) => term.getMode(n, ansi);
    const modes = {
      applicationCursorKeysMode: mode(1), applicationKeypadMode: mode(66), bracketedPasteMode: term.hasBracketedPaste(),
      insertMode: mode(4, true), mouseTrackingMode: mode(1003) ? 'any' : mode(1002) ? 'drag' : mode(1000) ? 'vt200' : mode(9) ? 'x10' : 'none',
      originMode: mode(6), reverseWraparoundMode: mode(45), sendFocusMode: mode(1004), synchronizedOutputMode: mode(2026), wraparoundMode: mode(7),
    };
    const coord = key => getScalar(api, 'cursor position', 'u16', out => api.ghostty_terminal_get(term.handle, key, out));
    const cursor = { x: coord(abi.GhosttyTerminalData.CURSOR_X), y: coord(abi.GhosttyTerminalData.CURSOR_Y), visible: mode(25) };
    const content = formatTerminal(api, term.handle, {
      format: abi.GhosttyFormatterFormat.VT, trim: false, unwrap: false,
      extras: abi.GHOSTTY_FORMATTER_EXTRAS_ALL & ~abi.GHOSTTY_FORMATTER_EXTRA_PALETTE,
    });
    term.beginFrame();
    const { visualStyle, blinking } = term.renderState.cursor;
    term.endFrame();
    const shape = visualStyle === abi.GhosttyCursorStyle.BAR ? 6 : visualStyle === abi.GhosttyCursorStyle.UNDERLINE ? 4 : 2;
    return { cols, rows, buffer: term.isAlternateScreen() ? 'alternate' : 'normal', cursor, modes, ansi: `${content}\x1b[${shape - Number(blinking)} q` };
  }

  dispose() {
    this.effects.dispose();
    this.term.dispose();
  }
}
