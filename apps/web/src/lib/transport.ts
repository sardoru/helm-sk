import {
  AlarmEngine,
  MarineSimulator,
  SignalKStore,
  type ActiveAlarm,
  type ConnectionConfig,
  type ConnectionStatus,
  type PathRecord,
  type RawPacketEvent,
  type SignalKDelta,
  type SimulatorControls,
} from '@helmsk/core';

export type TransportMode = 'bridge' | 'capacitor-native' | 'browser-standalone';

export interface HelmClientState {
  mode: TransportMode;
  bridgeConnected: boolean;
  lanUrls: string[];
  records: Record<string, PathRecord>;
  configs: ConnectionConfig[];
  statuses: ConnectionStatus[];
  alarms: ActiveAlarm[];
  rawLog: RawPacketEvent[];
  simulatorControls: SimulatorControls;
}

type Listener = (state: HelmClientState) => void;

const FALLBACK_CONFIGS: ConnectionConfig[] = [
  {
    id: 'sim-dam-beaver',
    name: 'M/V The Dam Beaver (In-Browser Simulator)',
    type: 'simulator',
    enabled: true,
  },
  {
    id: 'actisense-w2k-2',
    name: 'Actisense W2K-2 (NMEA 2000 Wi-Fi)',
    type: 'actisense-w2k',
    enabled: false,
    host: '192.168.4.1',
    port: 60001,
    protocol: 'tcp',
  },
  {
    id: 'yachtdevices-ydwg',
    name: 'Yacht Devices YDWG-02 (N2K RAW)',
    type: 'yachtdevices-ydwg',
    enabled: false,
    host: '192.168.4.1',
    port: 1457,
    protocol: 'tcp',
  },
  {
    id: 'signalk-main',
    name: 'Signal K Server',
    type: 'signalk',
    enabled: false,
    url: 'ws://localhost:3000/signalk/v1/stream?subscribe=all',
  },
  {
    id: 'navico-gofree-mfd',
    name: 'Navico GoFree (Simrad / Lowrance / B&G)',
    type: 'navico-gofree',
    enabled: false,
    autoDiscover: true,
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

/**
 * Unified client transport:
 * 1. Connects to HelmSK Bridge (Node.js / Electron embedded server) over WebSocket `/ws/helmsk`
 *    for full native TCP/UDP/Multicast/MQTT/VRM access.
 * 2. Falls back seamlessly to an in-browser engine (live simulator + direct WebSocket Signal K)
 *    if opened without a bridge so the dashboard works instantly anywhere.
 */
export class HelmClient {
  private readonly store = new SignalKStore();
  private readonly alarmEngine = new AlarmEngine();
  private readonly localSim = new MarineSimulator();
  private readonly listeners = new Set<Listener>();
  private ws: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private localAlarmTimer: ReturnType<typeof setInterval> | null = null;
  private renderTimer: ReturnType<typeof setInterval> | null = null;
  private dirty = false;

  private state: HelmClientState = {
    mode: 'browser-standalone',
    bridgeConnected: false,
    lanUrls: [],
    records: {},
    configs: FALLBACK_CONFIGS,
    statuses: FALLBACK_CONFIGS.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      state: c.enabled ? 'connected' : 'disconnected',
      message: c.enabled ? 'Running local simulator' : 'Start HelmSK Bridge for raw TCP/UDP',
      rxCount: 0,
      rxRate: 0,
    })),
    alarms: [],
    rawLog: [],
    simulatorControls: { ...this.localSim.controls },
  };

  start(): void {
    this.connectBridge();
    // Batch React re-renders to ~5 Hz max for buttery smooth iPad/mobile performance
    this.renderTimer = setInterval(() => {
      if (this.dirty) {
        this.dirty = false;
        this.emit();
      }
    }, 200);
  }

  stop(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.localAlarmTimer) clearInterval(this.localAlarmTimer);
    if (this.renderTimer) clearInterval(this.renderTimer);
    this.localSim.stop();
    this.ws?.close();
  }

  getState(): HelmClientState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  upsertConnection(cfg: ConnectionConfig): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'connection:upsert', payload: cfg }));
      return;
    }
    const idx = this.state.configs.findIndex((c) => c.id === cfg.id);
    const next = [...this.state.configs];
    if (idx >= 0) next[idx] = cfg;
    else next.push(cfg);
    this.state = { ...this.state, configs: next };
    if (cfg.type === 'simulator') {
      if (cfg.enabled) this.startLocalFallback();
      else this.localSim.stop();
    }
    this.emit();
  }

  deleteConnection(id: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'connection:delete', payload: id }));
      return;
    }
    this.state = {
      ...this.state,
      configs: this.state.configs.filter((c) => c.id !== id),
    };
    this.emit();
  }

  setSimulatorControls(patch: Partial<SimulatorControls>): void {
    this.state = {
      ...this.state,
      simulatorControls: { ...this.state.simulatorControls, ...patch },
    };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'simulator:controls', payload: patch }));
    } else {
      this.localSim.controls = { ...this.localSim.controls, ...patch };
    }
    this.emit();
  }

  ackAlarm(ruleId: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'alarm:ack', payload: ruleId }));
    } else {
      this.alarmEngine.acknowledge(ruleId);
      this.state = { ...this.state, alarms: this.alarmEngine.evaluate(this.store) };
      this.emit();
    }
  }

  ackAllAlarms(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'alarm:ackAll' }));
    } else {
      this.alarmEngine.acknowledgeAll();
      this.state = { ...this.state, alarms: this.alarmEngine.evaluate(this.store) };
      this.emit();
    }
  }

  private connectBridge(): void {
    if (window.location.protocol === 'file:') {
      this.startLocalFallback();
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/helmsk`;

    let opened = false;
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const fallbackTimeout = setTimeout(() => {
        if (!opened) {
          this.startLocalFallback();
        }
      }, 1200);

      ws.onopen = () => {
        opened = true;
        clearTimeout(fallbackTimeout);
        this.stopLocalFallback();
        this.state = {
          ...this.state,
          mode: 'bridge',
          bridgeConnected: true,
        };
        this.emit();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            snapshot?: Record<string, PathRecord>;
            delta?: SignalKDelta;
            configs?: ConnectionConfig[];
            statuses?: ConnectionStatus[];
            alarms?: ActiveAlarm[];
            raw?: RawPacketEvent;
            packet?: RawPacketEvent;
            simulatorControls?: SimulatorControls;
            controls?: SimulatorControls;
            urls?: string[];
          };

          if (msg.type === 'init') {
            this.store.clear();
            if (msg.snapshot) {
              for (const rec of Object.values(msg.snapshot)) {
                this.store.applyDelta({
                  updates: [{ $source: rec.source, timestamp: rec.timestamp, values: [{ path: rec.path, value: rec.value }] }],
                });
              }
            }
            this.state = {
              ...this.state,
              mode: 'bridge',
              bridgeConnected: true,
              records: this.store.getSnapshotObject(),
              configs: msg.configs ?? this.state.configs,
              statuses: msg.statuses ?? this.state.statuses,
              alarms: msg.alarms ?? [],
              simulatorControls: msg.simulatorControls ?? this.state.simulatorControls,
              lanUrls: msg.urls ?? [],
            };
            this.emit();
          } else if (msg.type === 'delta' && msg.delta) {
            this.store.applyDelta(msg.delta);
            this.state = { ...this.state, records: this.store.getSnapshotObject() };
            this.dirty = true;
          } else if (msg.type === 'statuses' && msg.statuses) {
            this.state = { ...this.state, statuses: msg.statuses };
            this.emit();
          } else if (msg.type === 'configs') {
            this.state = {
              ...this.state,
              configs: msg.configs ?? this.state.configs,
              statuses: msg.statuses ?? this.state.statuses,
            };
            this.emit();
          } else if (msg.type === 'alarms' && msg.alarms) {
            this.state = { ...this.state, alarms: msg.alarms };
            this.emit();
          } else if (msg.type === 'raw' && msg.packet) {
            const nextLog = [msg.packet, ...this.state.rawLog].slice(0, 80);
            this.state = { ...this.state, rawLog: nextLog };
            this.dirty = true;
          } else if (msg.type === 'simulatorControls' && msg.controls) {
            this.state = { ...this.state, simulatorControls: msg.controls };
            this.emit();
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        clearTimeout(fallbackTimeout);
        this.ws = null;
        if (this.state.bridgeConnected) {
          this.state = { ...this.state, bridgeConnected: false };
          this.emit();
        }
        this.startLocalFallback();
        this.retryTimer = setTimeout(() => this.connectBridge(), 5000);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.startLocalFallback();
    }
  }

  private startLocalFallback(): void {
    if (this.localAlarmTimer) return;
    this.localSim.start(
      (delta) => {
        this.store.applyDelta(delta);
        this.state = {
          ...this.state,
          mode: 'browser-standalone',
          records: this.store.getSnapshotObject(),
        };
        this.dirty = true;
      },
      (packet) => {
        this.state = {
          ...this.state,
          rawLog: [packet, ...this.state.rawLog].slice(0, 80),
        };
        this.dirty = true;
      },
      500
    );
    this.localAlarmTimer = setInterval(() => {
      this.state = {
        ...this.state,
        alarms: this.alarmEngine.evaluate(this.store),
      };
      this.dirty = true;
    }, 1000);
  }

  private stopLocalFallback(): void {
    this.localSim.stop();
    if (this.localAlarmTimer) {
      clearInterval(this.localAlarmTimer);
      this.localAlarmTimer = null;
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }
}
