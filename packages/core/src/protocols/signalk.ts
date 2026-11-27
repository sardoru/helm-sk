import type { SignalKDelta } from '../types.js';

export function buildSignalKSubscribeAll(periodMs = 250): string {
  return JSON.stringify({
    context: 'vessels.self',
    subscribe: [
      {
        path: '*',
        period: periodMs,
        format: 'delta',
        policy: 'ideal',
        minPeriod: 100,
      },
    ],
  });
}

export function normalizeSignalKMessage(raw: string): SignalKDelta | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SignalKDelta> & { name?: string; version?: string };
    if (Array.isArray(parsed.updates) && parsed.updates.length > 0) {
      return {
        context: parsed.context ?? 'vessels.self',
        updates: parsed.updates,
      };
    }
    return null;
  } catch {
    return null;
  }
}
