import type { SignalKDelta, SignalKValueEntry } from '../types.js';

/**
 * Parse a Victron Venus OS / CCGX MQTT message (`N/<portalId>/<service>/<instance>/<path...>`).
 * Payload is JSON: `{"value": 13.24}`.
 */
export function parseVictronVenusMqtt(
  topic: string,
  payloadStr: string,
  sourceLabel = 'victron-venus'
): SignalKDelta | null {
  const parts = topic.split('/');
  // Expect N/<portalId>/<service>/<instance>/<subpath...>
  if (parts.length < 5 || parts[0] !== 'N') return null;

  let value: unknown;
  try {
    const parsed = JSON.parse(payloadStr) as { value?: unknown };
    value = parsed.value;
  } catch {
    return null;
  }
  if (value === null || value === undefined) return null;

  const service = parts[2]!;
  const instance = parts[3]!;
  const subPath = parts.slice(4).join('/');
  const values: SignalKValueEntry[] = [];

  if (service === 'system') {
    if (subPath === 'Dc/Battery/Voltage' && typeof value === 'number') {
      values.push({ path: 'electrical.batteries.house.voltage', value });
    } else if (subPath === 'Dc/Battery/Current' && typeof value === 'number') {
      values.push({ path: 'electrical.batteries.house.current', value });
    } else if (subPath === 'Dc/Battery/Power' && typeof value === 'number') {
      values.push({ path: 'electrical.batteries.house.power', value });
    } else if (subPath === 'Dc/Battery/Soc' && typeof value === 'number') {
      values.push({ path: 'electrical.batteries.house.capacity.stateOfCharge', value: value / 100 });
    } else if (subPath === 'Dc/Battery/TimeToGo' && typeof value === 'number') {
      values.push({ path: 'electrical.batteries.house.capacity.timeRemaining', value });
    } else if (subPath === 'Dc/Pv/Power' && typeof value === 'number') {
      values.push({ path: 'electrical.solar.0.power', value });
    } else if (subPath === 'Dc/Pv/Current' && typeof value === 'number') {
      values.push({ path: 'electrical.solar.0.current', value });
    } else if (subPath === 'Ac/Consumption/L1/Power' && typeof value === 'number') {
      values.push({ path: 'electrical.ac.load.power', value });
    } else if (subPath === 'Ac/Grid/L1/Power' && typeof value === 'number') {
      values.push({ path: 'electrical.ac.shore.power', value });
    }
  } else if (service === 'battery') {
    const bank = instance === '0' ? 'house' : `bank${instance}`;
    if (subPath === 'Dc/0/Voltage' && typeof value === 'number') {
      values.push({ path: `electrical.batteries.${bank}.voltage`, value });
    } else if (subPath === 'Dc/0/Current' && typeof value === 'number') {
      values.push({ path: `electrical.batteries.${bank}.current`, value });
    } else if (subPath === 'Dc/0/Power' && typeof value === 'number') {
      values.push({ path: `electrical.batteries.${bank}.power`, value });
    } else if (subPath === 'Soc' && typeof value === 'number') {
      values.push({ path: `electrical.batteries.${bank}.capacity.stateOfCharge`, value: value / 100 });
    } else if (subPath === 'Dc/0/Temperature' && typeof value === 'number') {
      values.push({ path: `electrical.batteries.${bank}.temperature`, value: value + 273.15 });
    }
  } else if (service === 'solarcharger') {
    if (subPath === 'Yield/Power' && typeof value === 'number') {
      values.push({ path: `electrical.solar.${instance}.power`, value });
    } else if (subPath === 'Dc/0/Current' && typeof value === 'number') {
      values.push({ path: `electrical.solar.${instance}.current`, value });
    } else if (subPath === 'Pv/V' && typeof value === 'number') {
      values.push({ path: `electrical.solar.${instance}.panelVoltage`, value });
    }
  } else if (service === 'vebus') {
    if (subPath === 'Ac/ActiveIn/L1/V' && typeof value === 'number') {
      values.push({ path: 'electrical.ac.shore.voltage', value });
    } else if (subPath === 'Ac/ActiveIn/L1/P' && typeof value === 'number') {
      values.push({ path: 'electrical.ac.shore.power', value });
    } else if (subPath === 'Ac/Out/L1/P' && typeof value === 'number') {
      values.push({ path: 'electrical.ac.load.power', value });
    } else if (subPath === 'State' && typeof value === 'number') {
      const states: Record<number, string> = {
        0: 'Off',
        2: 'Fault',
        3: 'Bulk',
        4: 'Absorption',
        5: 'Float',
        6: 'Storage',
        9: 'Inverting',
        11: 'Power Supply',
      };
      values.push({ path: 'electrical.inverters.0.inverterMode', value: states[value] ?? `State ${value}` });
    }
  } else if (service === 'tank') {
    if (subPath === 'Level' && typeof value === 'number') {
      const ratio = Math.max(0, Math.min(1, value / 100));
      values.push({ path: `tanks.freshWater.${instance}.currentLevel`, value: ratio });
    }
  }

  if (values.length === 0) return null;

  return {
    context: 'vessels.self',
    updates: [
      {
        $source: `${sourceLabel}.${service}.${instance}`,
        source: { label: sourceLabel, type: 'VictronVenus' },
        timestamp: new Date().toISOString(),
        values,
      },
    ],
  };
}

export interface VrmDiagnosticRecord {
  code?: string;
  description?: string;
  rawValue?: number | string;
  formattedValue?: string;
  dbusPath?: string;
  dbusServiceType?: string;
  instance?: number;
}

/**
 * Parse a Victron VRM API v2 `/installations/:id/diagnostics` response into a Signal K Delta.
 */
export function parseVictronVrmDiagnostics(
  response: { records?: VrmDiagnosticRecord[] },
  sourceLabel = 'victron-vrm'
): SignalKDelta | null {
  if (!Array.isArray(response.records)) return null;
  const values: SignalKValueEntry[] = [];

  for (const rec of response.records) {
    const raw = typeof rec.rawValue === 'number' ? rec.rawValue : parseFloat(String(rec.rawValue ?? ''));
    if (!Number.isFinite(raw)) continue;

    const code = (rec.code ?? '').toLowerCase();
    const dbus = rec.dbusPath ?? '';

    if (dbus === '/Dc/Battery/Voltage' || code === 'bv' || rec.description === 'Battery voltage') {
      values.push({ path: 'electrical.batteries.house.voltage', value: raw });
    } else if (dbus === '/Dc/Battery/Current' || code === 'bc' || rec.description === 'Battery current') {
      values.push({ path: 'electrical.batteries.house.current', value: raw });
    } else if (dbus === '/Dc/Battery/Power' || code === 'bp') {
      values.push({ path: 'electrical.batteries.house.power', value: raw });
    } else if (dbus === '/Dc/Battery/Soc' || code === 'bs' || rec.description === 'Battery state of charge') {
      values.push({ path: 'electrical.batteries.house.capacity.stateOfCharge', value: raw / 100 });
    } else if (dbus === '/Dc/Pv/Power' || code === 'pvp' || rec.description === 'PV power') {
      values.push({ path: 'electrical.solar.0.power', value: raw });
    } else if (dbus === '/Ac/Consumption/L1/Power' || code === 'ac1') {
      values.push({ path: 'electrical.ac.load.power', value: raw });
    } else if (dbus === '/Ac/Grid/L1/Power' || code === 'ag1') {
      values.push({ path: 'electrical.ac.shore.power', value: raw });
    }
  }

  if (values.length === 0) return null;

  return {
    context: 'vessels.self',
    updates: [
      {
        $source: sourceLabel,
        source: { label: sourceLabel, type: 'VictronVRM' },
        timestamp: new Date().toISOString(),
        values,
      },
    ],
  };
}
