import net from 'node:net';

export interface MinimalMqttOptions {
  host: string;
  port: number;
  clientId?: string;
  onConnect?: () => void;
  onMessage: (topic: string, payload: string) => void;
  onError?: (err: Error) => void;
  onClose?: () => void;
}

function encodeRemainingLength(len: number): number[] {
  const bytes: number[] = [];
  let x = len;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return bytes;
}

function encodeMqttString(str: string): Buffer {
  const body = Buffer.from(str, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(body.length, 0);
  return Buffer.concat([len, body]);
}

/**
 * Lightweight zero-dependency MQTT 3.1.1 client over raw TCP for Victron Venus OS / CCGX (port 1883).
 */
export class MinimalMqttClient {
  private socket: net.Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private packetId = 1;
  private readonly opts: MinimalMqttOptions;

  constructor(opts: MinimalMqttOptions) {
    this.opts = opts;
  }

  connect(): void {
    this.close();
    const sock = net.createConnection({ host: this.opts.host, port: this.opts.port });
    this.socket = sock;

    sock.on('connect', () => {
      this.sendConnect();
      this.pingTimer = setInterval(() => {
        if (this.socket && !this.socket.destroyed) {
          this.socket.write(Buffer.from([0xc0, 0x00])); // PINGREQ
        }
      }, 25000);
    });

    sock.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drainBuffer();
    });

    sock.on('error', (err) => {
      this.opts.onError?.(err);
    });

    sock.on('close', () => {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.opts.onClose?.();
    });
  }

  subscribe(topic: string): void {
    if (!this.socket || this.socket.destroyed) return;
    const pid = Buffer.alloc(2);
    pid.writeUInt16BE(this.packetId++ & 0xffff, 0);
    const topicBuf = encodeMqttString(topic);
    const qos = Buffer.from([0x00]);
    const payload = Buffer.concat([pid, topicBuf, qos]);
    const header = Buffer.from([0x82, ...encodeRemainingLength(payload.length)]);
    this.socket.write(Buffer.concat([header, payload]));
  }

  publish(topic: string, message: string): void {
    if (!this.socket || this.socket.destroyed) return;
    const topicBuf = encodeMqttString(topic);
    const msgBuf = Buffer.from(message, 'utf8');
    const payload = Buffer.concat([topicBuf, msgBuf]);
    const header = Buffer.from([0x30, ...encodeRemainingLength(payload.length)]);
    this.socket.write(Buffer.concat([header, payload]));
  }

  close(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.buffer = Buffer.alloc(0);
  }

  private sendConnect(): void {
    if (!this.socket || this.socket.destroyed) return;
    const clientId = this.opts.clientId ?? `helmsk-${Math.random().toString(16).slice(2, 8)}`;
    const proto = encodeMqttString('MQTT');
    const levelAndFlags = Buffer.from([0x04, 0x02, 0x00, 0x3c]); // v3.1.1, cleanSession, keepalive=60s
    const idBuf = encodeMqttString(clientId);
    const body = Buffer.concat([proto, levelAndFlags, idBuf]);
    const header = Buffer.from([0x10, ...encodeRemainingLength(body.length)]);
    this.socket.write(Buffer.concat([header, body]));
  }

  private drainBuffer(): void {
    while (this.buffer.length >= 2) {
      const byte0 = this.buffer[0]!;
      const packetType = (byte0 >> 4) & 0x0f;

      // Decode MQTT variable-length remaining length
      let multiplier = 1;
      let remLen = 0;
      let offset = 1;
      let complete = false;
      while (offset < this.buffer.length) {
        const encoded = this.buffer[offset++]!;
        remLen += (encoded & 0x7f) * multiplier;
        if ((encoded & 0x80) === 0) {
          complete = true;
          break;
        }
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) {
          this.buffer = Buffer.alloc(0);
          return;
        }
      }
      if (!complete || this.buffer.length < offset + remLen) {
        return;
      }

      const packetBody = this.buffer.subarray(offset, offset + remLen);
      this.buffer = this.buffer.subarray(offset + remLen);

      if (packetType === 2) {
        // CONNACK
        this.opts.onConnect?.();
      } else if (packetType === 3) {
        // PUBLISH
        const qos = (byte0 >> 1) & 0x03;
        if (packetBody.length < 2) continue;
        const topicLen = packetBody.readUInt16BE(0);
        const topicStart = 2;
        const topicEnd = topicStart + topicLen;
        if (topicEnd > packetBody.length) continue;
        const topic = packetBody.subarray(topicStart, topicEnd).toString('utf8');
        const payloadStart = qos > 0 ? topicEnd + 2 : topicEnd;
        const payload = packetBody.subarray(payloadStart).toString('utf8');
        this.opts.onMessage(topic, payload);
      }
    }
  }
}
