// Minimal WebSocket stub for the demo build so the live-sync hook sees a green
// "Live" connection and rating writes are acknowledged instead of hanging.
//
// Speaks just enough RFC 6455: handshake + frame parsing (client frames are
// masked) + text replies. Protocol implemented:
//   SUBSCRIBE_CLASS -> SYNCED { classId, isLockedByConference: false, canRate: true }
//   UPDATE_RATING   -> RATING_ACK { clientMutationId }
// Everything else is swallowed.
//
// Listens on a DEDICATED port (3100, override with WS_STUB_PORT) — never on the
// real server's 3000, so the demo can never send frames (soft locks, rating
// attempts) to a real dev server that happens to be running.
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.WS_STUB_PORT || 3100);

function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(socket, obj) {
  socket.write(encodeTextFrame(JSON.stringify(obj)));
}

function handleMessage(socket, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
  if (msg.type === 'SUBSCRIBE_CLASS') {
    const classId = typeof payload.classId === 'number' ? payload.classId : 0;
    sendJson(socket, { type: 'SYNCED', classId, isLockedByConference: false, canRate: true });
  } else if (msg.type === 'UPDATE_RATING') {
    const clientMutationId = payload.clientMutationId;
    if (typeof clientMutationId === 'string') {
      sendJson(socket, { type: 'RATING_ACK', clientMutationId });
    }
  }
  // CELL_FOCUS, CELL_BLUR, UNSUBSCRIBE_CLASS: swallow.
}

/** Incremental frame parser for one socket. Returns consumed byte count or -1 for incomplete. */
function parseFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < offset + 2) return null;
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null;
    const big = buffer.readBigUInt64BE(offset);
    if (big > 1024 * 1024) throw new Error('frame too large for demo stub');
    length = Number(big);
    offset += 8;
  }
  const maskLength = masked ? 4 : 0;
  if (buffer.length < offset + maskLength + length) return null;
  let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
  if (masked) {
    const mask = buffer.subarray(offset, offset + 4);
    payload = Buffer.from(payload);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  }
  return { opcode, payload: Buffer.from(payload), consumed: offset + maskLength + length };
}

const server = http.createServer((req, res) => {
  res.writeHead(426).end('WebSocket only');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    try {
      for (;;) {
        const frame = parseFrame(buffer);
        if (!frame) break;
        buffer = buffer.subarray(frame.consumed);
        if (frame.opcode === 1) {
          handleMessage(socket, frame.payload.toString('utf8'));
        } else if (frame.opcode === 9) {
          // ping -> pong, same payload
          const pongHeader = Buffer.from([0x8a, frame.payload.length]);
          socket.write(Buffer.concat([pongHeader, frame.payload]));
        } else if (frame.opcode === 8) {
          socket.end(Buffer.from([0x88, 0]));
          return;
        }
      }
    } catch {
      socket.destroy();
    }
  });
  socket.on('error', () => {});
});

server.listen(PORT, '127.0.0.1', () => console.log(`ws-stub listening on 127.0.0.1:${PORT}`));
