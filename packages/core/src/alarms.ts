import type { ActiveAlarm, AlarmRule } from './types.js';
import type { SignalKStore } from './store.js';

export const DEFAULT_ALARM_RULES: AlarmRule[] = [
  {
    id: 'port-overtemp',
    name: 'Port Coolant High Temp (>200°F)',
    path: 'propulsion.port.coolantTemperature',
    condition: 'gt',
    threshold: 366.48, // 200°F in Kelvin
    severity: 'emergency',
    enabled: true,
    displayHint: '> 200°F',
  },
  {
    id: 'stbd-overtemp',
    name: 'Stbd Coolant High Temp (>200°F)',
    path: 'propulsion.starboard.coolantTemperature',
    condition: 'gt',
    threshold: 366.48,
    severity: 'emergency',
    enabled: true,
    displayHint: '> 200°F',
  },
  {
    id: 'port-low-oil',
    name: 'Port Low Oil Pressure (<18 PSI)',
    path: 'propulsion.port.oilPressure',
    condition: 'lt',
    threshold: 124105, // 18 PSI in Pa
    severity: 'emergency',
    enabled: true,
    displayHint: '< 18 PSI',
  },
  {
    id: 'stbd-low-oil',
    name: 'Stbd Low Oil Pressure (<18 PSI)',
    path: 'propulsion.starboard.oilPressure',
    condition: 'lt',
    threshold: 124105,
    severity: 'emergency',
    enabled: true,
    displayHint: '< 18 PSI',
  },
  {
    id: 'shallow-water',
    name: 'Shallow Water (<5.0 ft)',
    path: 'environment.depth.belowTransducer',
    condition: 'lt',
    threshold: 1.524, // 5 ft in meters
    severity: 'alert',
    enabled: true,
    displayHint: '< 5.0 ft',
  },
  {
    id: 'low-house-batt',
    name: 'House Battery Low (<11.8V)',
    path: 'electrical.batteries.house.voltage',
    condition: 'lt',
    threshold: 11.8,
    severity: 'warn',
    enabled: true,
    displayHint: '< 11.8 V',
  },
  {
    id: 'low-port-fuel',
    name: 'Port Fuel Low (<15%)',
    path: 'tanks.fuel.port.currentLevel',
    condition: 'lt',
    threshold: 0.15,
    severity: 'warn',
    enabled: true,
    displayHint: '< 15%',
  },
  {
    id: 'low-stbd-fuel',
    name: 'Stbd Fuel Low (<15%)',
    path: 'tanks.fuel.starboard.currentLevel',
    condition: 'lt',
    threshold: 0.15,
    severity: 'warn',
    enabled: true,
    displayHint: '< 15%',
  },
];

export class AlarmEngine {
  private rules: AlarmRule[];
  private readonly active = new Map<string, ActiveAlarm>();

  constructor(initialRules: AlarmRule[] = DEFAULT_ALARM_RULES) {
    this.rules = initialRules.map((r) => ({ ...r }));
  }

  getRules(): AlarmRule[] {
    return this.rules;
  }

  setRules(rules: AlarmRule[]): void {
    this.rules = rules.map((r) => ({ ...r }));
  }

  evaluate(store: SignalKStore): ActiveAlarm[] {
    const now = Date.now();

    for (const rule of this.rules) {
      if (!rule.enabled) {
        this.active.delete(rule.id);
        continue;
      }

      const rec = store.get(rule.path);
      if (!rec) {
        this.active.delete(rule.id);
        continue;
      }

      // Only trigger oil pressure alarms if engine is actually running (> 250 RPM)
      if (rule.id === 'port-low-oil') {
        const rpm = (store.getNumber('propulsion.port.revolutions') ?? 0) * 60;
        if (rpm < 250) {
          this.active.delete(rule.id);
          continue;
        }
      }
      if (rule.id === 'stbd-low-oil') {
        const rpm = (store.getNumber('propulsion.starboard.revolutions') ?? 0) * 60;
        if (rpm < 250) {
          this.active.delete(rule.id);
          continue;
        }
      }

      let triggered = false;
      if (rule.condition === 'gt' && typeof rec.value === 'number' && rule.threshold !== undefined) {
        triggered = rec.value > rule.threshold;
      } else if (rule.condition === 'lt' && typeof rec.value === 'number' && rule.threshold !== undefined) {
        triggered = rec.value < rule.threshold;
      } else if (rule.condition === 'truthy') {
        triggered = Boolean(rec.value);
      }

      if (triggered) {
        const existing = this.active.get(rule.id);
        if (!existing) {
          this.active.set(rule.id, {
            ruleId: rule.id,
            name: rule.name,
            path: rule.path,
            severity: rule.severity,
            value: rec.value,
            triggeredAt: now,
            acknowledged: false,
            message: `${rule.name}`,
          });
        } else {
          existing.value = rec.value;
        }
      } else {
        this.active.delete(rule.id);
      }
    }

    // Also inspect NMEA 2000 discrete notification paths
    for (const rec of store.getAll()) {
      if (!rec.path.startsWith('notifications.')) continue;
      const obj = rec.value as { state?: string; message?: string } | null;
      const key = `n2k:${rec.path}`;
      if (obj && (obj.state === 'alarm' || obj.state === 'emergency' || obj.state === 'warn')) {
        if (!this.active.has(key)) {
          this.active.set(key, {
            ruleId: key,
            name: obj.message || rec.path,
            path: rec.path,
            severity: obj.state === 'warn' ? 'warn' : 'emergency',
            value: obj.state,
            triggeredAt: now,
            acknowledged: false,
            message: obj.message || rec.path,
          });
        }
      } else {
        this.active.delete(key);
      }
    }

    return Array.from(this.active.values());
  }

  acknowledge(ruleId: string): void {
    const alarm = this.active.get(ruleId);
    if (alarm) alarm.acknowledged = true;
  }

  acknowledgeAll(): void {
    for (const alarm of this.active.values()) {
      alarm.acknowledged = true;
    }
  }
}
