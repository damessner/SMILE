// Minimal WebSocket accept-and-hold server so the demo's live-sync hook sees a
// green "Live" connection. Speaks just enough RFC 6455: handshake + drain frames.
import http from 'node:http';
import crypto from 'node:crypto';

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
  socket.on('data', () => {
    // swallow client frames; never answer pings (browser clients do not require them here)
  });
  socket.on('error', () => {});
});

server.listen(3000, '127.0.0.1', () => console.log('ws-stub listening on 127.0.0.1:3000'));
