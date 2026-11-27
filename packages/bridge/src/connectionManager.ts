import net from 'node:net';
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import {
  GOFREE_MULTICAST_ADDR,
  GOFREE_MULTICAST_PORT,
  MarineSimulator,
  Nmea2000Parser,
  SignalKStore,
  buildGoFreeDataRequest,
  buildSignalKSubscribeAll,
  normalizeSignalKMessage,
  parseGoFreeBeacon,
  parseGoFreeMessage,
  parseNmea0183,
  parseVictronVenusMqtt,
  parseVictronVrmDiagnostics,
  type ConnectionConfig,
  type ConnectionStatus,
  type RawPacketEvent,
  type SignalKDelta,
  type SimulatorControls,
} from '@helmsk/core';
import { MinimalMqttClient } from './mqttClient.js';

export const DEFAULT_CONNECTIONS: ConnectionConfig[] = [
  {
    id: 'sim-dam-beaver',
    name: 'M/V The Dam Beaver (Live Simulator)',
    type: 'simulator',
    enabled: true,
    simulatorPreset: 'dam-beaver-twin-454',
  },
  {
    id: 'actisense-w2k-2',
    name: 'Actisense W2K-2 (NMEA 2000 Wi-Fi)',
    type: 'actisense-w2k',
    enabled: false,
    host: '192.168.4.1',
    port: 60001,
    protocol: 'tcp',
    format: 'n2k-ascii',
  },
  {
    id: 'yachtdevices-ydwg',
    name: 'Yacht Devices YDWG-02 (N2K RAW)',
    type: 'yachtdevices-ydwg',
    enabled: false,
    host: '192.168.4.1',
    port: 1457,
    protocol: 'tcp',
    format: 'ydwg-raw',
  },
  {
    id: 'signalk-main',
    name: 'Signal K Server',
    type: 'signalk',
    enabled: false,
    url: 'ws://localhost:3000/signalk/v1/stream?subscribe=all',
  },
  {
    id: 'nmea0183-wifi',
    name: 'NMEA 0183 Wi-Fi Multiplexer',
    type: 'nmea0183-tcp',
    enabled: false,
    host: '192.168.1.10',
    port: 10110,
    protocol: 'tcp',
  },
  {
    id: 'navico-gofree-mfd',
    name: 'Navico GoFree (Simrad / Lowrance / B&G)',
    type: 'navico-gofree',
    enabled: false,
    autoDiscover: true,
    host: '',
    port: 2053,
  },
  {
    id: 'victron-venus-gx',
    name: 'Victron Cerbo GX / CCGX (MQTT)',
    type: 'victron-venus',
    enabled: false,
    host: 'venus.local',
    port: 1883,
  },
  {
    id: 'victron-vrm-cloud',
    name: 'Victron VRM Cloud API',
    type: 'victron-vrm',
    enabled: false,
    vrmInstallationId: '',
    vrmToken: '',
  },
];

interface ActiveRunner {
  stop: () => void;
}

export class ConnectionManager {
  public readonly store: SignalKStore;
  public readonly simulator = new MarineSimulator();
  private configs: ConnectionConfig[];
  private readonly statuses = new Map<string, ConnectionStatus>();
  private readonly runners = new Map<string, ActiveRunner>();
  private readonly rateCounters = new Map<string, number>();
  private readonly rawListeners = new Set<(ev: RawPacketEvent) => void>();
  private readonly statusListeners = new Set<(statuses: ConnectionStatus[]) => void>();
  private rateTimer: ReturnType<typeof setInterval>;

  constructor(store: SignalKStore, initialConfigs: ConnectionConfig[] = DEFAULT_CONNECTIONS) {
    this.store = store;
    this.configs = initialConfigs.map((c) => ({ ...c }));

    this.rateTimer = setInterval(() => {
      let changed = false;
      for (const [id, st] of this.statuses.entries()) {
        const c = this.rateCounters.get(id) ?? 0;
        if (st.rxRate !== c) {
          st.rxRate = c;
          changed = true;
        }
        this.rateCounters.set(id, 0);
      }
      if (changed) this.emitStatuses();
    }, 1000);
  }

  startAll(): void {
    for (const cfg of this.configs) {
      this.initStatus(cfg);
      if (cfg.enabled) {
        this.startConnection(cfg);
      }
    }
    this.emitStatuses();
  }

  stopAll(): void {
    clearInterval(this.rateTimer);
    for (const runner of this.runners.values()) {
      runner.stop();
    }
    this.runners.clear();
  }

  getConfigs(): ConnectionConfig[] {
    return this.configs.map((c) => ({ ...c }));
  }

  getStatuses(): ConnectionStatus[] {
    return this.configs.map((c) => this.statuses.get(c.id) ?? this.initStatus(c));
  }

  upsertConnection(cfg: ConnectionConfig): ConnectionConfig[] {
    const idx = this.configs.findIndex((c) => c.id === cfg.id);
    if (idx >= 0) {
      this.stopConnection(cfg.id);
      this.configs[idx] = { ...cfg };
    } else {
      this.configs.push({ ...cfg });
    }
    this.initStatus(cfg);
    if (cfg.enabled) {
      this.startConnection(cfg);
    } else {
      this.setStatus(cfg.id, { state: 'disconnected', message: 'Disabled' });
    }
    this.emitStatuses();
    return this.getConfigs();
  }

  deleteConnection(id: string): ConnectionConfig[] {
    this.stopConnection(id);
    this.configs = this.configs.filter((c) => c.id !== id);
    this.statuses.delete(id);
    this.emitStatuses();
    return this.getConfigs();
  }

  updateSimulatorControls(partial: Partial<SimulatorControls>): SimulatorControls {
    this.simulator.controls = { ...this.simulator.controls, ...partial };
    return this.simulator.controls;
  }

  onRaw(listener: (ev: RawPacketEvent) => void): () => void {
    this.rawListeners.add(listener);
    return () => this.rawListeners.delete(listener);
  }

  onStatus(listener: (statuses: ConnectionStatus[]) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private initStatus(cfg: ConnectionConfig): ConnectionStatus {
    const st: ConnectionStatus = {
      id: cfg.id,
      name: cfg.name,
      type: cfg.type,
      state: cfg.enabled ? 'connecting' : 'disconnected',
      message: cfg.enabled ? 'Starting…' : 'Disabled',
      rxCount: 0,
      rxRate: 0,
    };
    this.statuses.set(cfg.id, st);
    return st;
  }

  private setStatus(id: string, patch: Partial<ConnectionStatus>): void {
    const cur = this.statuses.get(id);
    if (!cur) return;
    Object.assign(cur, patch);
    this.emitStatuses();
  }

  private recordRx(id: string, cfg: ConnectionConfig, raw: string, delta: SignalKDelta | null): void {
    const st = this.statuses.get(id);
    if (st) {
      st.rxCount += 1;
      st.lastRxAt = Date.now();
    }
    this.rateCounters.set(id, (this.rateCounters.get(id) ?? 0) + 1);

    let decodedPaths: string[] | undefined;
    if (delta) {
      decodedPaths = this.store.applyDelta(delta);
    }

    const ev: RawPacketEvent = {
      connectionId: id,
      protocol: cfg.type,
      timestamp: Date.now(),
      direction: 'rx',
      raw,
      decodedPaths,
    };
    for (const fn of this.rawListeners) fn(ev);
  }

  private emitStatuses(): void {
    const snap = this.getStatuses();
    for (const fn of this.statusListeners) fn(snap);
  }

  private stopConnection(id: string): void {
    const r = this.runners.get(id);
    if (r) {
      r.stop();
      this.runners.delete(id);
    }
  }

  private startConnection(cfg: ConnectionConfig): void {
    this.stopConnection(cfg.id);
    this.setStatus(cfg.id, { state: 'connecting', message: 'Connecting…' });

    switch (cfg.type) {
      case 'simulator':
        this.runSimulator(cfg);
        break;
      case 'signalk':
        this.runSignalK(cfg);
        break;
      case 'nmea0183-tcp':
      case 'actisense-w2k':
      case 'yachtdevices-ydwg':
        if (cfg.protocol === 'udp') {
          this.runUdpLineDriver(cfg);
        } else {
          this.runTcpLineDriver(cfg);
        }
        break;
      case 'nmea0183-udp':
        this.runUdpLineDriver(cfg);
        break;
      case 'navico-gofree':
        this.runNavicoGoFree(cfg);
        break;
      case 'victron-venus':
        this.runVictronVenus(cfg);
        break;
      case 'victron-vrm':
        this.runVictronVrm(cfg);
        break;
    }
  }

  private runSimulator(cfg: ConnectionConfig): void {
    this.setStatus(cfg.id, {
      state: 'connected',
      message: 'Simulating M/V The Dam Beaver (Twin 454 V8 + Victron + Nav)',
    });
    this.simulator.start(
      (delta) => {
        this.store.applyDelta(delta);
        const st = this.statuses.get(cfg.id);
        if (st) {
          st.rxCount += 1;
          st.lastRxAt = Date.now();
        }
        this.rateCounters.set(cfg.id, (this.rateCounters.get(cfg.id) ?? 0) + 1);
      },
      (rawEv) => {
        for (const fn of this.rawListeners) fn(rawEv);
      },
      500
    );
    this.runners.set(cfg.id, {
      stop: () => this.simulator.stop(),
    });
  }

  private runSignalK(cfg: ConnectionConfig): void {
    let closed = false;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const url = cfg.url || `ws://${cfg.host || 'localhost'}:${cfg.port || 3000}/signalk/v1/stream?subscribe=all`;

    const connect = () => {
      if (closed) return;
      this.setStatus(cfg.id, { state: 'connecting', message: `Connecting ${url}` });
      try {
        ws = new WebSocket(url);
      } catch (err) {
        this.setStatus(cfg.id, { state: 'error', message: String(err) });
        retry = setTimeout(connect, 4000);
        return;
      }

      ws.on('open', () => {
        this.setStatus(cfg.id, { state: 'connected', message: url });
        ws?.send(buildSignalKSubscribeAll(250));
      });

      ws.on('message', (data) => {
        const text = data.toString('utf8');
        const delta = normalizeSignalKMessage(text);
        this.recordRx(cfg.id, cfg, text.slice(0, 220), delta);
      });

      ws.on('error', (err) => {
        this.setStatus(cfg.id, { state: 'error', message: err.message });
      });

      ws.on('close', () => {
        if (!closed) {
          this.setStatus(cfg.id, { state: 'disconnected', message: 'Reconnecting in 4s…' });
          retry = setTimeout(connect, 4000);
        }
      });
    };

    connect();
    this.runners.set(cfg.id, {
      stop: () => {
        closed = true;
        if (retry) clearTimeout(retry);
        ws?.close();
      },
    });
  }

  private runTcpLineDriver(cfg: ConnectionConfig): void {
    let closed = false;
    let sock: net.Socket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const n2kParser = new Nmea2000Parser();
    const host = cfg.host || '192.168.4.1';
    const port = cfg.port || (cfg.type === 'actisense-w2k' ? 60001 : cfg.type === 'yachtdevices-ydwg' ? 1457 : 10110);

    const connect = () => {
      if (closed) return;
      let buf = '';
      this.setStatus(cfg.id, { state: 'connecting', message: `TCP ${host}:${port}` });
      sock = net.createConnection({ host, port });

      sock.on('connect', () => {
        this.setStatus(cfg.id, { state: 'connected', message: `TCP ${host}:${port}` });
      });

      sock.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;

          let delta: SignalKDelta | null = null;
          if (cfg.type === 'nmea0183-tcp' || line.startsWith('$') || line.startsWith('!')) {
            delta = parseNmea0183(line, cfg.id);
          } else {
            delta = n2kParser.parseLine(line, cfg.id);
          }
          this.recordRx(cfg.id, cfg, line, delta);
        }
      });

      sock.on('error', (err) => {
        this.setStatus(cfg.id, { state: 'error', message: err.message });
      });

      sock.on('close', () => {
        if (!closed) {
          this.setStatus(cfg.id, { state: 'disconnected', message: `Retrying ${host}:${port}…` });
          retry = setTimeout(connect, 4000);
        }
      });
    };

    connect();
    this.runners.set(cfg.id, {
      stop: () => {
        closed = true;
        if (retry) clearTimeout(retry);
        sock?.destroy();
      },
    });
  }

  private runUdpLineDriver(cfg: ConnectionConfig): void {
    const port = cfg.port || 10110;
    const n2kParser = new Nmea2000Parser();
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    udp.on('listening', () => {
      this.setStatus(cfg.id, { state: 'connected', message: `UDP listening :${port}` });
    });

    udp.on('message', (msg) => {
      const lines = msg.toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const delta =
          trimmed.startsWith('$') || trimmed.startsWith('!')
            ? parseNmea0183(trimmed, cfg.id)
            : n2kParser.parseLine(trimmed, cfg.id);
        this.recordRx(cfg.id, cfg, trimmed, delta);
      }
    });

    udp.on('error', (err) => {
      this.setStatus(cfg.id, { state: 'error', message: err.message });
    });

    udp.bind(port);
    this.runners.set(cfg.id, {
      stop: () => {
        try {
          udp.close();
        } catch {
          // ignore
        }
      },
    });
  }

  private runNavicoGoFree(cfg: ConnectionConfig): void {
    let closed = false;
    let ws: WebSocket | null = null;
    let udp: dgram.Socket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connectWs = (wsUrl: string, label?: string) => {
      if (closed) return;
      ws?.close();
      this.setStatus(cfg.id, {
        state: 'connecting',
        message: `Connecting GoFree ${label ? `${label} ` : ''}(${wsUrl})`,
        discoveredEndpoint: wsUrl,
      });

      ws = new WebSocket(wsUrl);
      ws.on('open', () => {
        this.setStatus(cfg.id, {
          state: 'connected',
          message: `GoFree ${label ?? wsUrl}`,
          discoveredEndpoint: wsUrl,
        });
        ws?.send(buildGoFreeDataRequest());
      });

      ws.on('message', (data) => {
        const text = data.toString('utf8');
        const delta = parseGoFreeMessage(text, cfg.id);
        this.recordRx(cfg.id, cfg, text.slice(0, 220), delta);
      });

      ws.on('error', (err) => {
        this.setStatus(cfg.id, { state: 'error', message: err.message });
      });

      ws.on('close', () => {
        if (!closed) {
          this.setStatus(cfg.id, { state: 'disconnected', message: 'GoFree reconnecting…' });
          retry = setTimeout(() => connectWs(wsUrl, label), 5000);
        }
      });
    };

    if (cfg.host) {
      connectWs(`ws://${cfg.host}:${cfg.port || 2053}`);
    } else {
      // UDP Multicast Discovery on 239.2.1.1:2052
      udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udp.on('listening', () => {
        try {
          udp?.addMembership(GOFREE_MULTICAST_ADDR);
          this.setStatus(cfg.id, {
            state: 'connecting',
            message: `Listening GoFree multicast ${GOFREE_MULTICAST_ADDR}:${GOFREE_MULTICAST_PORT}…`,
          });
        } catch (err) {
          this.setStatus(cfg.id, { state: 'error', message: `Multicast join failed: ${String(err)}` });
        }
      });

      udp.on('message', (msg) => {
        const endpoint = parseGoFreeBeacon(msg.toString('utf8'));
        if (endpoint && !ws) {
          connectWs(endpoint.wsUrl, endpoint.name);
        }
      });

      udp.on('error', (err) => {
        this.setStatus(cfg.id, { state: 'error', message: err.message });
      });

      udp.bind(GOFREE_MULTICAST_PORT);
    }

    this.runners.set(cfg.id, {
      stop: () => {
        closed = true;
        if (retry) clearTimeout(retry);
        ws?.close();
        try {
          udp?.close();
        } catch {
          // ignore
        }
      },
    });
  }

  private runVictronVenus(cfg: ConnectionConfig): void {
    let closed = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let detectedPortalId = cfg.portalId || '';
    const host = cfg.host || 'venus.local';
    const port = cfg.port || 1883;
    let client: MinimalMqttClient | null = null;

    const startClient = () => {
      if (closed) return;
      this.setStatus(cfg.id, { state: 'connecting', message: `MQTT ${host}:${port}` });

      client = new MinimalMqttClient({
        host,
        port,
        onConnect: () => {
          this.setStatus(cfg.id, { state: 'connected', message: `Venus MQTT ${host}:${port}` });
          if (detectedPortalId) {
            client?.subscribe(`N/${detectedPortalId}/#`);
            client?.publish(`R/${detectedPortalId}/system/0/Serial`, '');
          } else {
            // Auto-discover portal ID
            client?.subscribe('N/+/system/0/Serial');
            client?.subscribe('N/+/system/0/#');
            client?.subscribe('N/+/battery/#');
            client?.subscribe('N/+/solarcharger/#');
            client?.subscribe('N/+/vebus/#');
          }

          keepaliveTimer = setInterval(() => {
            if (detectedPortalId) {
              client?.publish(`R/${detectedPortalId}/keepalive`, '');
            }
          }, 30000);
        },
        onMessage: (topic, payload) => {
          if (!detectedPortalId && topic.startsWith('N/')) {
            const portal = topic.split('/')[1];
            if (portal) {
              detectedPortalId = portal;
              client?.publish(`R/${portal}/keepalive`, '');
            }
          }
          const delta = parseVictronVenusMqtt(topic, payload, cfg.id);
          if (delta) {
            this.recordRx(cfg.id, cfg, `${topic} ${payload}`, delta);
          }
        },
        onError: (err) => {
          this.setStatus(cfg.id, { state: 'error', message: err.message });
        },
        onClose: () => {
          if (keepaliveTimer) clearInterval(keepaliveTimer);
          if (!closed) {
            this.setStatus(cfg.id, { state: 'disconnected', message: `Retrying ${host}:${port}…` });
            retry = setTimeout(startClient, 5000);
          }
        },
      });
      client.connect();
    };

    startClient();
    this.runners.set(cfg.id, {
      stop: () => {
        closed = true;
        if (keepaliveTimer) clearInterval(keepaliveTimer);
        if (retry) clearTimeout(retry);
        client?.close();
      },
    });
  }

  private runVictronVrm(cfg: ConnectionConfig): void {
    const token = cfg.vrmToken?.trim();
    const installId = cfg.vrmInstallationId?.trim();
    if (!token || !installId) {
      this.setStatus(cfg.id, {
        state: 'error',
        message: 'Set VRM Installation ID & Access Token to connect',
      });
      return;
    }

    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await fetch(
          `https://vrmapi.victronenergy.com/v2/installations/${encodeURIComponent(installId)}/diagnostics?count=200`,
          {
            headers: {
              'X-Authorization': `Token ${token}`,
              Accept: 'application/json',
            },
          }
        );
        if (!res.ok) {
          this.setStatus(cfg.id, { state: 'error', message: `VRM HTTP ${res.status}` });
          return;
        }
        const json = (await res.json()) as { records?: unknown[] };
        const delta = parseVictronVrmDiagnostics(json as never, cfg.id);
        this.setStatus(cfg.id, { state: 'connected', message: `VRM Site #${installId}` });
        this.recordRx(
          cfg.id,
          cfg,
          `VRM /installations/${installId}/diagnostics (${json.records?.length ?? 0} records)`,
          delta
        );
      } catch (err) {
        this.setStatus(cfg.id, { state: 'error', message: String(err) });
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 10000);
    this.runners.set(cfg.id, {
      stop: () => {
        stopped = true;
        clearInterval(timer);
      },
    });
  }
}
