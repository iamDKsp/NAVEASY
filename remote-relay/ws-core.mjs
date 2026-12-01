import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB cap (SDP/ICE + WSS fallback frames, protects against OOM)

/**
 * Computes the RFC 6455 Sec-WebSocket-Accept header value.
 */
export function computeAcceptKey(secWebSocketKey) {
  return crypto
    .createHash('sha1')
    .update(String(secWebSocketKey).trim() + WS_GUID, 'latin1')
    .digest('base64');
}

/**
 * Encodes an unmasked server->client RFC 6455 WebSocket frame.
 */
export function encodeServerFrame(opcode, payloadBuffer = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer), 'utf8');
  const len = payload.length;

  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Lightweight, zero-dependency RFC 6455 WebSocket connection wrapper over a Node net.Socket.
 */
export class MinimalWebSocket {
  constructor(socket, req) {
    this.socket = socket;
    this.req = req;
    this.isAlive = true;
    this.closed = false;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = 0;
    this._listeners = {
      message: new Set(),
      close: new Set(),
      error: new Set(),
    };

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._emitClose(1006, ''));
    socket.on('end', () => this._emitClose(1000, ''));
    socket.on('error', (err) => {
      for (const fn of this._listeners.error) {
        try {
          fn(err);
        } catch {}
      }
      this._emitClose(1006, '');
    });
  }

  on(event, fn) {
    if (this._listeners[event]) {
      this._listeners[event].add(fn);
    }
    return this;
  }

  sendText(text) {
    if (this.closed || this.socket.destroyed) return false;
    try {
      this.socket.write(encodeServerFrame(0x1, Buffer.from(String(text), 'utf8')));
      return true;
    } catch {
      return false;
    }
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(encodeServerFrame(0x9));
    } catch {}
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(String(reason).slice(0, 100), 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.end(encodeServerFrame(0x8, payload));
      }
    } catch {
      try {
        this.socket.destroy();
      } catch {}
    }
    this._emitClose(code, reason);
  }

  _emitClose(code, reason) {
    if (this._closeEmitted) return;
    this._closeEmitted = true;
    this.closed = true;
    for (const fn of this._listeners.close) {
      try {
        fn(code, reason);
      } catch {}
    }
  }

  _onData(chunk) {
    if (this.closed) return;
    this._buffer =
      this._buffer.length === 0 ? chunk : Buffer.concat([this._buffer, chunk]);

    if (this._buffer.length > MAX_PAYLOAD_BYTES * 2) {
      this.close(1009, 'Message too large');
      return;
    }

    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Payload too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Payload exceeds limit');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + payloadLen;
      if (this._buffer.length < frameLen) return;

      let payload;
      if (masked) {
        const maskKey = this._buffer.subarray(offset, offset + 4);
        const raw = this._buffer.subarray(offset + 4, frameLen);
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) {
          payload[i] = raw[i] ^ maskKey[i & 3];
        }
      } else {
        payload = Buffer.from(this._buffer.subarray(offset, frameLen));
      }

      this._buffer = this._buffer.subarray(frameLen);
      this.isAlive = true;

      if (opcode === 0x8) {
        // Close
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        this.close(code, '');
        return;
      }
      if (opcode === 0x9) {
        // Ping -> reply Pong with same payload
        if (!this.socket.destroyed) {
          this.socket.write(encodeServerFrame(0xa, payload));
        }
        continue;
      }
      if (opcode === 0xa) {
        // Pong
        this.isAlive = true;
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._dispatchMessage(opcode, payload);
        } else {
          this._fragmentOpcode = opcode;
          this._fragments = [payload];
        }
      } else if (opcode === 0x0 && this._fragments.length > 0) {
        this._fragments.push(payload);
        const total = this._fragments.reduce((sum, b) => sum + b.length, 0);
        if (total > MAX_PAYLOAD_BYTES) {
          this.close(1009, 'Fragmented message too large');
          return;
        }
        if (fin) {
          const combined = Buffer.concat(this._fragments);
          const op = this._fragmentOpcode;
          this._fragments = [];
          this._fragmentOpcode = 0;
          this._dispatchMessage(op, combined);
        }
      }
    }
  }

  _dispatchMessage(opcode, payload) {
    if (opcode !== 0x1) return;
    const text = payload.toString('utf8');
    for (const fn of this._listeners.message) {
      try {
        fn(text);
      } catch {}
    }
  }
}

/**
 * Upgrades an HTTP request to a MinimalWebSocket if headers are valid RFC 6455.
 */
export function upgradeHttpToWebSocket(req, socket) {
  const upgrade = String(req.headers.upgrade || '').toLowerCase();
  const key = req.headers['sec-websocket-key'];
  if (upgrade !== 'websocket' || typeof key !== 'string' || key.length < 8) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = computeAcceptKey(key);
  const responseHeaders = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ].join('\r\n');

  socket.write(responseHeaders);
  return new MinimalWebSocket(socket, req);
}
