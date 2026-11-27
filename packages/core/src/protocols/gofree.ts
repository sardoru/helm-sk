import type { SignalKDelta, SignalKValueEntry } from '../types.js';

export const GOFREE_MULTICAST_ADDR = '239.2.1.1';
export const GOFREE_MULTICAST_PORT = 2052;

export interface GoFreeBeacon {
  Name: string;
  IP: string;
  Model?: string;
  Services: Array<{
    Service: string;
    Version: number;
    Port: number;
  }>;
}

export interface GoFreeEndpoint {
  name: string;
  model?: string;
  ip: string;
  wsPort: number;
  wsUrl: string;
}

/**
 * Standard Navico GoFree Data IDs mapped to Signal K paths + SI conversions.
 * Values from GoFree WebSocket `Data` JSON are typically in SI or standard marine units
 * depending on MFD settings; `sysVal` provides the MFD's raw canonical value.
 */
interface GoFreeDataDef {
  id: number;
  path: string;
  convert: (v: number) => number;
}

const DEG_TO_RAD = Math.PI / 180;
const KNOTS_TO_MS = 0.514444;
const FEET_TO_M = 0.3048;

export const GOFREE_SUBSCRIPTIONS: GoFreeDataDef[] = [
  // Navigation & Depth (GoFree Tier-1 IDs)
  { id: 1, path: 'environment.depth.belowTransducer', convert: (v) => v * FEET_TO_M }, // Depth (ft in sysVal on US MFDs; meters on metric - overrideable)
  { id: 34, path: 'navigation.speedThroughWater', convert: (v) => v * KNOTS_TO_MS },
  { id: 41, path: 'navigation.speedOverGround', convert: (v) => v * KNOTS_TO_MS },
  { id: 37, path: 'navigation.courseOverGroundTrue', convert: (v) => v * DEG_TO_RAD },
  { id: 40, path: 'navigation.headingMagnetic', convert: (v) => v * DEG_TO_RAD },
  { id: 33, path: 'environment.water.temperature', convert: (v) => ((v - 32) * 5) / 9 + 273.15 },
  { id: 44, path: 'environment.wind.speedApparent', convert: (v) => v * KNOTS_TO_MS },
  { id: 46, path: 'environment.wind.angleApparent', convert: (v) => v * DEG_TO_RAD },
  { id: 52, path: 'steering.rudderAngle', convert: (v) => v * DEG_TO_RAD },
  { id: 109, path: 'electrical.batteries.house.voltage', convert: (v) => v },
  // Engine Instance 0 (Port)
  { id: 112, path: 'propulsion.port.revolutions', convert: (v) => v / 60 },
  { id: 113, path: 'propulsion.port.oilPressure', convert: (v) => v * 6894.757 },
  { id: 114, path: 'propulsion.port.coolantTemperature', convert: (v) => ((v - 32) * 5) / 9 + 273.15 },
  { id: 115, path: 'propulsion.port.alternatorVoltage', convert: (v) => v },
  { id: 116, path: 'tanks.fuel.port.currentLevel', convert: (v) => Math.max(0, Math.min(1, v / 100)) },
  // Engine Instance 1 (Starboard)
  { id: 120, path: 'propulsion.starboard.revolutions', convert: (v) => v / 60 },
  { id: 121, path: 'propulsion.starboard.oilPressure', convert: (v) => v * 6894.757 },
  { id: 122, path: 'propulsion.starboard.coolantTemperature', convert: (v) => ((v - 32) * 5) / 9 + 273.15 },
  { id: 123, path: 'propulsion.starboard.alternatorVoltage', convert: (v) => v },
  { id: 124, path: 'tanks.fuel.starboard.currentLevel', convert: (v) => Math.max(0, Math.min(1, v / 100)) },
];

const BY_ID = new Map<number, GoFreeDataDef>(GOFREE_SUBSCRIPTIONS.map((d) => [d.id, d]));

/**
 * Parse a Navico GoFree UDP multicast announcement packet (239.2.1.1:2052).
 */
export function parseGoFreeBeacon(raw: string): GoFreeEndpoint | null {
  try {
    const parsed = JSON.parse(raw) as Partial<GoFreeBeacon>;
    if (!parsed.IP || !Array.isArray(parsed.Services)) return null;
    const wsSvc = parsed.Services.find(
      (s) => s.Service === 'navico-nav-ws' || s.Service === 'navico-gofree-ws'
    );
    if (!wsSvc) return null;
    return {
      name: parsed.Name ?? 'Navico MFD',
      model: parsed.Model,
      ip: parsed.IP,
      wsPort: wsSvc.Port,
      wsUrl: `ws://${parsed.IP}:${wsSvc.Port}`,
    };
  } catch {
    return null;
  }
}

/**
 * Build the GoFree JSON WebSocket DataReq payload for standard navigation + twin-engine telemetry.
 */
export function buildGoFreeDataRequest(ids?: number[]): string {
  const list = ids ?? GOFREE_SUBSCRIPTIONS.map((s) => s.id);
  return JSON.stringify({
    DataReq: list.map((id) => ({ id, repeat: true, inst: 0 })),
  });
}

export interface GoFreeDataItem {
  id: number;
  inst?: number;
  val?: number;
  sysVal?: number;
  valStr?: string;
  valid?: boolean;
}

/**
 * Parse a GoFree WebSocket `{"Data": [...]}` message into a Signal K Delta.
 */
export function parseGoFreeMessage(
  raw: string,
  sourceLabel = 'navico-gofree'
): SignalKDelta | null {
  try {
    const msg = JSON.parse(raw) as { Data?: GoFreeDataItem[] };
    if (!Array.isArray(msg.Data)) return null;

    const values: SignalKValueEntry[] = [];
    for (const item of msg.Data) {
      if (item.valid === false) continue;
      const numeric = typeof item.sysVal === 'number' ? item.sysVal : item.val;
      if (typeof numeric !== 'number' || !Number.isFinite(numeric)) continue;

      const def = BY_ID.get(item.id);
      if (!def) continue;

      // Handle instance override if MFD sends engine instance 1 on base IDs (112..116)
      let path = def.path;
      if (item.inst === 1 && path.includes('.port.')) {
        path = path.replace('.port.', '.starboard.');
      }

      values.push({ path, value: def.convert(numeric) });
    }

    if (values.length === 0) return null;

    return {
      context: 'vessels.self',
      updates: [
        {
          $source: sourceLabel,
          source: { label: sourceLabel, type: 'NavicoGoFree' },
          timestamp: new Date().toISOString(),
          values,
        },
      ],
    };
  } catch {
    return null;
  }
}
