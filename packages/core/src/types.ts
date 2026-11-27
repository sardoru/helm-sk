export type ProtocolType =
  | 'signalk'
  | 'nmea0183-tcp'
  | 'nmea0183-udp'
  | 'actisense-w2k'
  | 'yachtdevices-ydwg'
  | 'navico-gofree'
  | 'victron-venus'
  | 'victron-vrm'
  | 'simulator';

export interface SignalKSource {
  label: string;
  type?: string;
  src?: string;
  pgn?: number;
  sentence?: string;
}

export interface SignalKValueEntry {
  path: string;
  value: unknown;
}

export interface SignalKUpdate {
  source?: SignalKSource;
  $source?: string;
  timestamp: string;
  values: SignalKValueEntry[];
}

export interface SignalKDelta {
  context?: string;
  updates: SignalKUpdate[];
}

export interface PathRecord {
  path: string;
  value: unknown;
  timestamp: string;
  source: string;
  history: Array<{ t: number; v: number }>;
}

export interface ConnectionConfig {
  id: string;
  name: string;
  type: ProtocolType;
  enabled: boolean;
  host?: string;
  port?: number;
  protocol?: 'tcp' | 'udp' | 'ws' | 'wss' | 'http' | 'https';
  /** Signal K WS/REST URL or full endpoint */
  url?: string;
  /** Actisense W2K format ('n2k-ascii' | 'raw' | 'nmea0183') or YDWG ('ydwg-raw' | 'nmea0183') */
  format?: string;
  /** Victron Venus portal ID (optional; auto-discovered via N/+/system/0/Serial) */
  portalId?: string;
  /** Victron VRM API token & installation ID */
  vrmToken?: string;
  vrmInstallationId?: string;
  /** Navico GoFree multicast auto-discovery */
  autoDiscover?: boolean;
  /** Simulator preset */
  simulatorPreset?: 'dam-beaver-twin-454' | 'single-diesel-cruiser' | 'offshore-sail';
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ConnectionStatus {
  id: string;
  name: string;
  type: ProtocolType;
  state: ConnectionState;
  message?: string;
  rxCount: number;
  rxRate: number;
  lastRxAt?: number;
  discoveredEndpoint?: string;
}

export interface RawPacketEvent {
  connectionId: string;
  protocol: ProtocolType;
  timestamp: number;
  direction: 'rx' | 'tx';
  raw: string;
  decodedPaths?: string[];
}

export type AlarmSeverity = 'warn' | 'alert' | 'emergency';

export interface AlarmRule {
  id: string;
  name: string;
  path: string;
  condition: 'gt' | 'lt' | 'truthy';
  /** Threshold in Signal K SI units */
  threshold?: number;
  severity: AlarmSeverity;
  enabled: boolean;
  /** Human-readable unit hint for display */
  displayHint?: string;
}

export interface ActiveAlarm {
  ruleId: string;
  name: string;
  path: string;
  severity: AlarmSeverity;
  value: unknown;
  triggeredAt: number;
  acknowledged: boolean;
  message: string;
}

export type UnitPreference = 'imperial-us' | 'nautical' | 'metric';
