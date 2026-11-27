import type { PathRecord, SignalKDelta } from './types.js';

export type DeltaListener = (delta: SignalKDelta) => void;
export type PathListener = (record: PathRecord) => void;

const MAX_HISTORY_POINTS = 90;

export class SignalKStore {
  private readonly records = new Map<string, PathRecord>();
  private readonly deltaListeners = new Set<DeltaListener>();
  private readonly pathListeners = new Map<string, Set<PathListener>>();

  applyDelta(delta: SignalKDelta): string[] {
    const touched: string[] = [];
    for (const update of delta.updates ?? []) {
      const source =
        update.$source ??
        update.source?.label ??
        update.source?.type ??
        'unknown';
      const ts = update.timestamp || new Date().toISOString();
      const nowMs = Date.parse(ts) || Date.now();

      for (const entry of update.values ?? []) {
        if (!entry || typeof entry.path !== 'string' || !entry.path) continue;
        const existing = this.records.get(entry.path);
        const history = existing ? existing.history : [];

        if (typeof entry.value === 'number' && Number.isFinite(entry.value)) {
          const last = history[history.length - 1];
          // Throttle history sparkline sampling to ~1 Hz max
          if (!last || nowMs - last.t >= 900) {
            history.push({ t: nowMs, v: entry.value });
            if (history.length > MAX_HISTORY_POINTS) {
              history.shift();
            }
          }
        }

        const record: PathRecord = {
          path: entry.path,
          value: entry.value,
          timestamp: ts,
          source,
          history,
        };
        this.records.set(entry.path, record);
        touched.push(entry.path);

        const exact = this.pathListeners.get(entry.path);
        if (exact) {
          for (const fn of exact) fn(record);
        }
        const wildcard = this.pathListeners.get('*');
        if (wildcard) {
          for (const fn of wildcard) fn(record);
        }
      }
    }

    if (touched.length > 0) {
      for (const fn of this.deltaListeners) fn(delta);
    }
    return touched;
  }

  get(path: string): PathRecord | undefined {
    return this.records.get(path);
  }

  getNumber(path: string): number | undefined {
    const val = this.records.get(path)?.value;
    return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
  }

  getAll(): PathRecord[] {
    return Array.from(this.records.values()).sort((a, b) =>
      a.path.localeCompare(b.path)
    );
  }

  getSnapshotObject(): Record<string, PathRecord> {
    const out: Record<string, PathRecord> = {};
    for (const [k, v] of this.records.entries()) {
      out[k] = v;
    }
    return out;
  }

  clear(): void {
    this.records.clear();
  }

  onDelta(listener: DeltaListener): () => void {
    this.deltaListeners.add(listener);
    return () => this.deltaListeners.delete(listener);
  }

  subscribe(path: string, listener: PathListener): () => void {
    let set = this.pathListeners.get(path);
    if (!set) {
      set = new Set();
      this.pathListeners.set(path, set);
    }
    set.add(listener);
    const existing = this.records.get(path);
    if (existing) listener(existing);
    return () => {
      set?.delete(listener);
    };
  }
}
