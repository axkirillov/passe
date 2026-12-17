import { createRequire } from 'node:module';
const { sameUser } = createRequire(import.meta.url)('../build/Release/peer.node');

export const FRAME_LIMIT = 16 * 1024 * 1024;
export const REQUEST_LIMIT = 512 * 1024;

export function verifyPeer(socket) {
  if (!sameUser(socket._handle?.fd)) throw new Error('Unix socket peer is not the current user');
}

export function write(socket, value) {
  if (socket.destroyed) return;
  const frame = JSON.stringify(value);
  if (Buffer.byteLength(frame) + socket.writableLength > FRAME_LIMIT) return socket.destroy();
  socket.write(frame + '\n');
}

export function receive(stream, limit, consume, fail) {
  stream.setEncoding('utf8');
  let pending = '';
  let bytes = 0;
  let failed = false;
  stream.on('data', chunk => {
    if (failed) return;
    try {
      let start = 0;
      for (;;) {
        const end = chunk.indexOf('\n', start);
        const piece = chunk.slice(start, end === -1 ? undefined : end);
        bytes += Buffer.byteLength(piece);
        if (bytes > limit) throw new Error('Frame too large');
        pending += piece;
        if (end === -1) return;
        const message = JSON.parse(pending);
        pending = '';
        bytes = 0;
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('Invalid frame');
        consume(message);
        start = end + 1;
      }
    } catch (error) { failed = true; fail(error); }
  });
}
