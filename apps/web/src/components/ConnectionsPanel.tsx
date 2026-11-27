import React, { useState } from 'react';
import type {
  ConnectionConfig,
  ConnectionStatus,
  PathRecord,
  ProtocolType,
  RawPacketEvent,
  SimulatorControls,
} from '@helmsk/core';

interface ConnectionsPanelProps {
  mode: string;
  bridgeConnected: boolean;
  lanUrls: string[];
  configs: ConnectionConfig[];
  statuses: ConnectionStatus[];
  rawLog: RawPacketEvent[];
  records: Record<string, PathRecord>;
  simulatorControls: SimulatorControls;
  onUpsert: (cfg: ConnectionConfig) => void;
  onDelete: (id: string) => void;
  onSimControls: (patch: Partial<SimulatorControls>) => void;
}

const PROTOCOL_LABELS: Record<ProtocolType, string> = {
  signalk: 'Signal K (WebSocket)',
  'nmea0183-tcp': 'NMEA 0183 (TCP)',
  'nmea0183-udp': 'NMEA 0183 (UDP)',
  'actisense-w2k': 'Actisense W2K-1 / W2K-2 (N2K Wi-Fi)',
  'yachtdevices-ydwg': 'Yacht Devices YDWG-02 (N2K RAW)',
  'navico-gofree': 'Navico GoFree (Lowrance / Simrad / B&G)',
  'victron-venus': 'Victron Venus OS / Cerbo GX / CCGX (MQTT)',
  'victron-vrm': 'Victron VRM Cloud API (HTTPS)',
  simulator: 'Built-in Twin-Engine Boat Simulator',
};

export const ConnectionsPanel: React.FC<ConnectionsPanelProps> = ({
  mode,
  bridgeConnected,
  lanUrls,
  configs,
  statuses,
  rawLog,
  records,
  simulatorControls,
  onUpsert,
  onDelete,
  onSimControls,
}) => {
  const [syncLevers, setSyncLevers] = useState(true);
  const [pathFilter, setPathFilter] = useState('');
  const [newProto, setNewProto] = useState<ProtocolType>('actisense-w2k');

  const statusMap = new Map(statuses.map((s) => [s.id, s]));

  const addConnection = () => {
    const id = `${newProto}-${Date.now().toString(36)}`;
    const defaults: Record<ProtocolType, Partial<ConnectionConfig>> = {
      signalk: { url: 'ws://localhost:3000/signalk/v1/stream?subscribe=all' },
      'nmea0183-tcp': { host: '192.168.1.10', port: 10110, protocol: 'tcp' },
      'nmea0183-udp': { port: 10110, protocol: 'udp' },
      'actisense-w2k': { host: '192.168.4.1', port: 60001, protocol: 'tcp', format: 'n2k-ascii' },
      'yachtdevices-ydwg': { host: '192.168.4.1', port: 1457, protocol: 'tcp', format: 'ydwg-raw' },
      'navico-gofree': { autoDiscover: true, host: '', port: 2053 },
      'victron-venus': { host: 'venus.local', port: 1883 },
      'victron-vrm': { vrmInstallationId: '', vrmToken: '' },
      simulator: { simulatorPreset: 'dam-beaver-twin-454' },
    };
    onUpsert({
      id,
      name: PROTOCOL_LABELS[newProto],
      type: newProto,
      enabled: false,
      ...defaults[newProto],
    });
  };

  const filteredPaths = Object.values(records)
    .filter((r) => !pathFilter || r.path.toLowerCase().includes(pathFilter.toLowerCase()))
    .sort((a, b) => a.path.localeCompare(b.path));

  return (
    <div>
      {/* Runtime Mode & Boat Wi-Fi Access Card */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">HelmSK Runtime &amp; Multi-Device Access</div>
            <div className="widget-sub">
              {bridgeConnected
                ? 'Connected to HelmSK Native Bridge (raw TCP / UDP / Multicast / MQTT / VRM enabled)'
                : `Running in ${mode} mode — start HelmSK Bridge or Desktop/iOS shell for direct raw TCP/UDP sockets`}
            </div>
          </div>
          {lanUrls.length > 0 && (
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent)' }}>
              Open on iPad / iPhone: {lanUrls[lanUrls.length - 1]}
            </div>
          )}
        </div>
      </div>

      {/* Interactive Twin-Engine Simulator Controls */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">Twin-Engine Simulator &amp; Alarm Fault Tester (M/V The Dam Beaver)</div>
            <div className="widget-sub">
              Test RPM sync, coolant/oil gauges, Victron shore/solar power, and live alarm banners without being on the boat
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className="pill-btn"
              onClick={() => onSimControls({ portThrottle: 0.02, stbdThrottle: 0.02 })}
            >
              Idle (650 RPM)
            </button>
            <button
              className="pill-btn"
              onClick={() => onSimControls({ portThrottle: 0.78, stbdThrottle: 0.78 })}
            >
              Cruise (3,400 RPM)
            </button>
            <button
              className="pill-btn"
              onClick={() => onSimControls({ portThrottle: 1.0, stbdThrottle: 1.0 })}
            >
              WOT (4,200 RPM)
            </button>
            <button
              className={`pill-btn ${syncLevers ? 'active' : ''}`}
              onClick={() => setSyncLevers(!syncLevers)}
            >
              {syncLevers ? 'Levers Locked' : 'Independent Levers'}
            </button>
          </div>
        </div>

        <div className="field-row" style={{ marginBottom: 12 }}>
          <div className="field">
            <label>Port Crusader 454 Throttle ({Math.round(simulatorControls.portThrottle * 100)}%)</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={simulatorControls.portThrottle}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onSimControls(syncLevers ? { portThrottle: v, stbdThrottle: v } : { portThrottle: v });
              }}
            />
          </div>
          <div className="field">
            <label>Stbd Crusader 454 Throttle ({Math.round(simulatorControls.stbdThrottle * 100)}%)</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={simulatorControls.stbdThrottle}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onSimControls(syncLevers ? { portThrottle: v, stbdThrottle: v } : { stbdThrottle: v });
              }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className={`pill-btn ${simulatorControls.faultPortOil ? 'danger' : ''}`}
            onClick={() => onSimControls({ faultPortOil: !simulatorControls.faultPortOil })}
          >
            {simulatorControls.faultPortOil ? 'Clear' : 'Inject'} Port Low Oil (11 PSI)
          </button>
          <button
            className={`pill-btn ${simulatorControls.faultStbdTemp ? 'danger' : ''}`}
            onClick={() => onSimControls({ faultStbdTemp: !simulatorControls.faultStbdTemp })}
          >
            {simulatorControls.faultStbdTemp ? 'Clear' : 'Inject'} Stbd Overheat (214°F)
          </button>
          <button
            className={`pill-btn ${simulatorControls.faultShallow ? 'danger' : ''}`}
            onClick={() => onSimControls({ faultShallow: !simulatorControls.faultShallow })}
          >
            {simulatorControls.faultShallow ? 'Clear' : 'Inject'} Shallow Water (3.8 ft)
          </button>
          <button
            className={`pill-btn ${simulatorControls.shoreConnected ? 'active' : ''}`}
            onClick={() => onSimControls({ shoreConnected: !simulatorControls.shoreConnected })}
          >
            Victron Shore Power: {simulatorControls.shoreConnected ? 'PLUGGED IN' : 'UNPLUGGED'}
          </button>
        </div>
      </div>

      {/* Multi-Protocol Connection Manager */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">Marine Data Connections (All 6 Protocols)</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              value={newProto}
              onChange={(e) => setNewProto(e.target.value as ProtocolType)}
              style={{
                background: 'var(--bg)',
                color: 'var(--text)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '6px 8px',
                fontSize: 12,
              }}
            >
              {Object.entries(PROTOCOL_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
            <button className="pill-btn active" onClick={addConnection}>
              + Add Source
            </button>
          </div>
        </div>

        <div className="conn-grid">
          {configs.map((cfg) => {
            const st = statusMap.get(cfg.id);
            return (
              <ConnectionCard
                key={cfg.id}
                cfg={cfg}
                status={st}
                onSave={onUpsert}
                onDelete={() => onDelete(cfg.id)}
              />
            );
          })}
        </div>
      </div>

      {/* Raw Bus Monitor */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">Live Bus Monitor (NMEA 2000 PGNs / NMEA 0183 / GoFree / Victron MQTT)</div>
          <span className="widget-sub mono">{rawLog.length} recent frames</span>
        </div>
        <div className="raw-log mono">
          {rawLog.length === 0 ? (
            <div style={{ color: 'var(--text-muted)' }}>Waiting for bus frames…</div>
          ) : (
            rawLog.map((ev, i) => (
              <div key={`${ev.timestamp}-${i}`} className="raw-line">
                <span style={{ color: 'var(--text-muted)', flex: 'none' }}>
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </span>
                <span style={{ color: 'var(--accent)', flex: 'none', minWidth: 112 }}>[{ev.protocol}]</span>
                <span style={{ color: 'var(--text)' }}>{ev.raw}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Signal K Live Data Tree */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">Signal K Live Path Tree ({filteredPaths.length} paths)</div>
          <input
            placeholder="Filter paths (e.g. propulsion, electrical, tanks)…"
            value={pathFilter}
            onChange={(e) => setPathFilter(e.target.value)}
            style={{
              background: 'var(--bg)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '6px 10px',
              minWidth: 260,
              fontSize: 12,
            }}
          />
        </div>
        <div style={{ maxHeight: 300, overflowY: 'auto' }}>
          <table className="data-table mono">
            <thead>
              <tr>
                <th>Signal K Path</th>
                <th>SI / Raw Value</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {filteredPaths.map((rec) => (
                <tr key={rec.path}>
                  <td style={{ color: 'var(--accent)' }}>{rec.path}</td>
                  <td>
                    {typeof rec.value === 'number'
                      ? rec.value.toFixed(4)
                      : typeof rec.value === 'object'
                      ? JSON.stringify(rec.value)
                      : String(rec.value)}
                  </td>
                  <td style={{ color: 'var(--text-dim)' }}>{rec.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

const ConnectionCard: React.FC<{
  cfg: ConnectionConfig;
  status?: ConnectionStatus;
  onSave: (cfg: ConnectionConfig) => void;
  onDelete: () => void;
}> = ({ cfg, status, onSave, onDelete }) => {
  const [draft, setDraft] = useState<ConnectionConfig>(cfg);

  const toggle = () => {
    const next = { ...draft, enabled: !draft.enabled };
    setDraft(next);
    onSave(next);
  };

  return (
    <div className={`conn-card ${draft.enabled ? 'enabled' : ''}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className={`status-dot ${status?.state ?? 'disconnected'}`} />
          <strong style={{ fontSize: 13 }}>{draft.name}</strong>
        </div>
        <button className={`pill-btn ${draft.enabled ? 'active' : ''}`} onClick={toggle}>
          {draft.enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-dim)' }}>
        <span>{status?.message ?? PROTOCOL_LABELS[draft.type]}</span>
        <span className="mono">{status ? `${status.rxRate}/s` : '0/s'}</span>
      </div>

      {draft.type === 'signalk' && (
        <div className="field">
          <label>Signal K WebSocket URL</label>
          <input
            value={draft.url ?? ''}
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            placeholder="ws://192.168.1.50:3000/signalk/v1/stream?subscribe=all"
          />
        </div>
      )}

      {(draft.type === 'actisense-w2k' ||
        draft.type === 'yachtdevices-ydwg' ||
        draft.type === 'nmea0183-tcp' ||
        draft.type === 'victron-venus' ||
        draft.type === 'navico-gofree') && (
        <div className="field-row">
          <div className="field">
            <label>{draft.type === 'navico-gofree' ? 'MFD IP (blank=auto)' : 'Host / IP'}</label>
            <input
              value={draft.host ?? ''}
              onChange={(e) => setDraft({ ...draft, host: e.target.value })}
              placeholder={draft.type === 'navico-gofree' ? '239.2.1.1 auto' : '192.168.4.1'}
            />
          </div>
          <div className="field">
            <label>Port</label>
            <input
              type="number"
              value={draft.port ?? ''}
              onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
            />
          </div>
        </div>
      )}

      {draft.type === 'nmea0183-udp' && (
        <div className="field">
          <label>UDP Listen Port</label>
          <input
            type="number"
            value={draft.port ?? 10110}
            onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
          />
        </div>
      )}

      {draft.type === 'victron-vrm' && (
        <div className="field-row">
          <div className="field">
            <label>VRM Installation ID</label>
            <input
              value={draft.vrmInstallationId ?? ''}
              onChange={(e) => setDraft({ ...draft, vrmInstallationId: e.target.value })}
              placeholder="e.g. 123456"
            />
          </div>
          <div className="field">
            <label>VRM Access Token</label>
            <input
              type="password"
              value={draft.vrmToken ?? ''}
              onChange={(e) => setDraft({ ...draft, vrmToken: e.target.value })}
              placeholder="Token"
            />
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
        <button className="icon-btn" onClick={() => onSave(draft)}>
          Apply Settings
        </button>
        {draft.type !== 'simulator' && (
          <button className="icon-btn" onClick={onDelete} style={{ color: 'var(--danger)' }}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
};
