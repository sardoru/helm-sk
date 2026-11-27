import React from 'react';
import {
  convertSI,
  inferQuantityKind,
  type PathRecord,
  type UnitPreference,
} from '@helmsk/core';
import type { WidgetConfig } from '../layouts';

interface WidgetProps {
  widget: WidgetConfig;
  records: Record<string, PathRecord>;
  units: UnitPreference;
  isAlarm: boolean;
}

function getNum(records: Record<string, PathRecord>, path?: string): number | undefined {
  if (!path) return undefined;
  const v = records[path]?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const Sparkline: React.FC<{ history?: Array<{ t: number; v: number }>; color?: string }> = ({
  history,
  color = 'var(--accent)',
}) => {
  if (!history || history.length < 2) {
    return <div style={{ height: 34 }} />;
  }
  const vals = history.map((h) => h.v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const w = 220;
  const h = 34;

  const points = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 34, overflow: 'visible' }}>
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};

export const DialWidget: React.FC<WidgetProps> = ({ widget, records, units }) => {
  const raw = getNum(records, widget.path);
  const kind = widget.quantity ?? inferQuantityKind(widget.path);
  const conv = raw !== undefined ? convertSI(raw, kind, units, widget.decimals) : null;
  const secRaw = getNum(records, widget.secondaryPath);
  const secConv =
    secRaw !== undefined && widget.secondaryPath
      ? convertSI(secRaw, inferQuantityKind(widget.secondaryPath), units, 1)
      : null;

  // Adjust scale for metric vs imperial if temp/pressure
  let min = widget.min ?? 0;
  let max = widget.max ?? 100;
  let warnHigh = widget.warnHigh;
  let redHigh = widget.redHigh;
  let warnLow = widget.warnLow;
  let redLow = widget.redLow;

  if (units === 'metric' && kind === 'temperature' && max > 180) {
    min = 40;
    max = 120;
    warnHigh = 90;
    redHigh = 96;
  } else if (units === 'metric' && kind === 'pressure' && max > 40) {
    min = 0;
    max = 6;
    warnLow = 1.7;
    redLow = 1.2;
  }

  const startAngle = -125;
  const endAngle = 125;
  const totalSweep = endAngle - startAngle;
  const valToAngle = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    return startAngle + ((clamped - min) / (max - min || 1)) * totalSweep;
  };

  const currentAngle = conv ? valToAngle(conv.value) : startAngle;
  const isDanger =
    conv !== null &&
    ((redHigh !== undefined && conv.value >= redHigh) ||
      (redLow !== undefined && conv.value <= redLow));
  const isWarn =
    !isDanger &&
    conv !== null &&
    ((warnHigh !== undefined && conv.value >= warnHigh) ||
      (warnLow !== undefined && conv.value <= warnLow));

  const valueColor = isDanger ? 'var(--danger)' : isWarn ? 'var(--warn)' : 'var(--text)';

  const ticks = 6;
  const tickEls = [];
  for (let i = 0; i <= ticks; i++) {
    const v = min + (i / ticks) * (max - min);
    const a = valToAngle(v);
    const p1 = polarToCartesian(100, 100, 74, a);
    const p2 = polarToCartesian(100, 100, 82, a);
    const pt = polarToCartesian(100, 100, 61, a);
    const label = max >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `${Math.round(v)}`;
    tickEls.push(
      <g key={i}>
        <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--text-muted)" strokeWidth="2" />
        <text
          x={pt.x}
          y={pt.y + 3}
          textAnchor="middle"
          fontSize="9.5"
          fill="var(--text-dim)"
          className="mono"
        >
          {label}
        </text>
      </g>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <svg viewBox="0 0 200 175" style={{ width: '100%', maxWidth: 215, height: 'auto' }}>
        {/* Base track */}
        <path
          d={describeArc(100, 100, 82, startAngle, endAngle)}
          fill="none"
          stroke="var(--dial-track)"
          strokeWidth="10"
          strokeLinecap="round"
        />
        {/* Active progress arc */}
        {conv && (
          <path
            d={describeArc(100, 100, 82, startAngle, Math.max(startAngle + 1, currentAngle))}
            fill="none"
            stroke={isDanger ? 'var(--danger)' : isWarn ? 'var(--warn)' : 'var(--accent)'}
            strokeWidth="10"
            strokeLinecap="round"
          />
        )}
        {/* Warning / Red zones */}
        {warnHigh !== undefined && redHigh !== undefined && (
          <path
            d={describeArc(100, 100, 82, valToAngle(warnHigh), valToAngle(redHigh))}
            fill="none"
            stroke="var(--warn)"
            strokeWidth="4"
            opacity="0.7"
          />
        )}
        {redHigh !== undefined && (
          <path
            d={describeArc(100, 100, 82, valToAngle(redHigh), endAngle)}
            fill="none"
            stroke="var(--danger)"
            strokeWidth="5"
          />
        )}
        {redLow !== undefined && (
          <path
            d={describeArc(100, 100, 82, startAngle, valToAngle(redLow))}
            fill="none"
            stroke="var(--danger)"
            strokeWidth="5"
          />
        )}
        {tickEls}
        {/* Needle */}
        <g transform={`rotate(${currentAngle.toFixed(1)} 100 100)`} style={{ transition: 'transform 0.18s linear' }}>
          <line x1="100" y1="108" x2="100" y2="28" stroke="var(--needle)" strokeWidth="3" strokeLinecap="round" />
          <circle cx="100" cy="100" r="7" fill="var(--needle)" />
        </g>
        {/* Digital center readout */}
        <text
          x="100"
          y="142"
          textAnchor="middle"
          fontSize="24"
          fontWeight="700"
          fill={valueColor}
          className="mono"
        >
          {conv ? conv.formatted : '—'}
        </text>
        <text x="100" y="158" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--text-dim)">
          {conv ? conv.unit : ''}
        </text>
      </svg>
      {secConv && (
        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: -4 }}>
          {secConv.formatted} {secConv.unit}
        </div>
      )}
    </div>
  );
};

export const DigitalWidget: React.FC<WidgetProps> = ({ widget, records, units }) => {
  const rec = records[widget.path];
  const raw = typeof rec?.value === 'number' ? rec.value : undefined;
  const kind = widget.quantity ?? inferQuantityKind(widget.path);
  const conv = raw !== undefined ? convertSI(raw, kind, units, widget.decimals) : null;

  const secRaw = getNum(records, widget.secondaryPath);
  const secConv =
    secRaw !== undefined && widget.secondaryPath
      ? convertSI(secRaw, inferQuantityKind(widget.secondaryPath), units, 1)
      : null;

  return (
    <div>
      <div className="big-readout">
        <span className="big-num mono">{conv ? conv.formatted : '—'}</span>
        <span className="big-unit">{conv?.unit ?? ''}</span>
        {secConv && (
          <span className="mono" style={{ marginLeft: 'auto', fontSize: 14, color: 'var(--text-dim)', fontWeight: 600 }}>
            {secConv.formatted} {secConv.unit}
          </span>
        )}
      </div>
      <Sparkline history={rec?.history} />
      <div className="widget-sub mono" style={{ marginTop: 4 }}>
        {rec?.source ?? widget.path}
      </div>
    </div>
  );
};

export const TankWidget: React.FC<WidgetProps> = ({ widget, records, units }) => {
  const raw = getNum(records, widget.path);
  const pct = raw !== undefined ? Math.max(0, Math.min(100, raw * 100)) : null;

  const secRaw = getNum(records, widget.secondaryPath);
  const secConv =
    secRaw !== undefined && widget.secondaryPath
      ? convertSI(secRaw, inferQuantityKind(widget.secondaryPath), units, 1)
      : null;

  let fill = 'var(--accent)';
  if (pct !== null) {
    if ((widget.redLow !== undefined && pct <= widget.redLow) || (widget.redHigh !== undefined && pct >= widget.redHigh)) {
      fill = 'var(--danger)';
    } else if (
      (widget.warnLow !== undefined && pct <= widget.warnLow) ||
      (widget.warnHigh !== undefined && pct >= widget.warnHigh)
    ) {
      fill = 'var(--warn)';
    } else {
      fill = 'var(--ok)';
    }
  }

  return (
    <div>
      <div className="big-readout">
        <span className="big-num mono">{pct !== null ? Math.round(pct) : '—'}</span>
        <span className="big-unit">%</span>
        {secConv && (
          <span className="mono" style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--text-dim)' }}>
            {secConv.formatted} {secConv.unit}
          </span>
        )}
      </div>
      <div className="bar-track">
        <div className="bar-fill" style={{ width: `${pct ?? 0}%`, background: fill }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
        <span>E</span>
        <span>1/2</span>
        <span>F</span>
      </div>
    </div>
  );
};

export const SyncWidget: React.FC<WidgetProps> = ({ widget, records }) => {
  const portHz = getNum(records, widget.path);
  const stbdHz = getNum(records, widget.secondaryPath);
  const portRpm = portHz !== undefined ? portHz * 60 : null;
  const stbdRpm = stbdHz !== undefined ? stbdHz * 60 : null;
  const delta = portRpm !== null && stbdRpm !== null ? stbdRpm - portRpm : 0;

  // Map -400..+400 RPM delta to 5%..95%
  const clamped = Math.max(-400, Math.min(400, delta));
  const pct = 50 + (clamped / 400) * 45;
  const synced = Math.abs(delta) <= 50;

  return (
    <div className="sync-wrap">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div>
          <div className="widget-sub">PORT</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
            {portRpm !== null ? Math.round(portRpm) : '—'}
          </div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div
            className="mono"
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 99,
              background: synced ? 'rgba(34,197,94,0.16)' : 'rgba(245,158,11,0.16)',
              color: synced ? 'var(--ok)' : 'var(--warn)',
            }}
          >
            {synced ? 'SYNCED' : `${delta > 0 ? '+' : ''}${Math.round(delta)} RPM`}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="widget-sub">STBD</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
            {stbdRpm !== null ? Math.round(stbdRpm) : '—'}
          </div>
        </div>
      </div>

      <div className="sync-track">
        <div className="sync-center" />
        <div
          className="sync-thumb"
          style={{
            left: `${pct}%`,
            background: synced ? 'var(--ok)' : 'var(--warn)',
          }}
        />
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
        <span>◄ PORT FAST</span>
        <span>0 ΔRPM</span>
        <span>STBD FAST ►</span>
      </div>
    </div>
  );
};

export const CompassWidget: React.FC<WidgetProps> = ({ widget, records, units }) => {
  const hdgRad = getNum(records, widget.path);
  const cogRad = getNum(records, widget.secondaryPath);
  const hdgDeg = hdgRad !== undefined ? convertSI(hdgRad, 'angle', units).value : 0;
  const cogDeg = cogRad !== undefined ? convertSI(cogRad, 'angle', units).value : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <svg viewBox="0 0 200 185" style={{ width: '100%', maxWidth: 210 }}>
        <circle cx="100" cy="95" r="72" fill="none" stroke="var(--dial-track)" strokeWidth="8" />
        {/* North-up compass ticks & cardinals */}
        {Array.from({ length: 12 }).map((_, idx) => {
          const deg = idx * 30;
          const p1 = polarToCartesian(100, 95, 67, deg);
          const p2 = polarToCartesian(100, 95, 76, deg);
          return <line key={deg} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--text-muted)" strokeWidth="2" />;
        })}
        {[
          { d: 0, l: 'N', c: 'var(--danger)' },
          { d: 90, l: 'E', c: 'var(--text)' },
          { d: 180, l: 'S', c: 'var(--text)' },
          { d: 270, l: 'W', c: 'var(--text)' },
        ].map((pt) => {
          const pos = polarToCartesian(100, 95, 55, pt.d);
          return (
            <text
              key={pt.l}
              x={pos.x}
              y={pos.y + 4}
              textAnchor="middle"
              fontSize="13"
              fontWeight="700"
              fill={pt.c}
            >
              {pt.l}
            </text>
          );
        })}
        {/* Rotating heading bug on bezel */}
        {hdgRad !== undefined && (
          <g transform={`rotate(${hdgDeg.toFixed(1)} 100 95)`}>
            <polygon points="100,15 93,28 107,28" fill="var(--accent)" />
            <line x1="100" y1="28" x2="100" y2="42" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
          </g>
        )}
        <text x="100" y="96" textAnchor="middle" fontSize="26" fontWeight="700" fill="var(--text)" className="mono">
          {hdgRad !== undefined ? `${Math.round(hdgDeg).toString().padStart(3, '0')}°` : '—'}
        </text>
        <text x="100" y="114" textAnchor="middle" fontSize="10" fill="var(--text-dim)" className="mono">
          {cogDeg !== null ? `COG ${Math.round(cogDeg).toString().padStart(3, '0')}°` : 'HDG MAG'}
        </text>
      </svg>
    </div>
  );
};

export const RudderWidget: React.FC<WidgetProps> = ({ widget, records, units }) => {
  const rad = getNum(records, widget.path);
  const deg = rad !== undefined ? convertSI(rad, 'angle-signed', units).value : 0;
  const clamped = Math.max(-35, Math.min(35, deg));
  const pct = 50 + (clamped / 35) * 45;

  return (
    <div className="sync-wrap">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger)' }}>PORT 35°</span>
        <span className="mono" style={{ fontSize: 28, fontWeight: 700 }}>
          {rad !== undefined ? `${deg > 0 ? '+' : ''}${deg.toFixed(0)}°` : '—'}
        </span>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ok)' }}>35° STBD</span>
      </div>
      <div className="sync-track">
        <div className="sync-center" />
        <div
          className="sync-thumb"
          style={{
            left: `${pct}%`,
            background: deg < -1 ? 'var(--danger)' : deg > 1 ? 'var(--ok)' : 'var(--accent)',
          }}
        />
      </div>
    </div>
  );
};

export const VictronFlowWidget: React.FC<WidgetProps> = ({ records }) => {
  const soc = getNum(records, 'electrical.batteries.house.capacity.stateOfCharge');
  const battV = getNum(records, 'electrical.batteries.house.voltage');
  const battA = getNum(records, 'electrical.batteries.house.current');
  const battW = getNum(records, 'electrical.batteries.house.power');
  const solarW = getNum(records, 'electrical.solar.0.power');
  const shoreW = getNum(records, 'electrical.ac.shore.power');
  const acLoadW = getNum(records, 'electrical.ac.load.power');
  const invMode = records['electrical.inverters.0.inverterMode']?.value;

  return (
    <div className="victron-grid">
      <div className="victron-node">
        <span className="widget-title">House Battery (SOC)</span>
        <div className="big-readout">
          <span className="big-num mono" style={{ fontSize: 32, color: 'var(--ok)' }}>
            {soc !== undefined ? `${Math.round(soc * 100)}` : '—'}
          </span>
          <span className="big-unit">%</span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--text-dim)' }}>
          {battV !== undefined ? `${battV.toFixed(2)}V` : '—'} ·{' '}
          {battA !== undefined ? `${battA >= 0 ? '+' : ''}${battA.toFixed(1)}A` : '—'} ·{' '}
          {battW !== undefined ? `${Math.round(battW)}W` : '—'}
        </div>
      </div>

      <div className="victron-node">
        <span className="widget-title">Solar MPPT PV</span>
        <div className="big-readout">
          <span className="big-num mono" style={{ fontSize: 32, color: 'var(--gold)' }}>
            {solarW !== undefined ? Math.round(solarW) : '—'}
          </span>
          <span className="big-unit">W</span>
        </div>
        <div className="widget-sub">SmartSolar / Venus OS</div>
      </div>

      <div className="victron-node">
        <span className="widget-title">Shore Power Input</span>
        <div className="big-readout">
          <span className="big-num mono" style={{ fontSize: 32, color: shoreW && shoreW > 10 ? 'var(--accent)' : 'var(--text-muted)' }}>
            {shoreW !== undefined ? Math.round(shoreW) : '0'}
          </span>
          <span className="big-unit">W</span>
        </div>
        <div className="widget-sub">{shoreW && shoreW > 10 ? 'Connected (AC In)' : 'Unplugged / Underway'}</div>
      </div>

      <div className="victron-node">
        <span className="widget-title">AC Loads / MultiPlus</span>
        <div className="big-readout">
          <span className="big-num mono" style={{ fontSize: 32 }}>
            {acLoadW !== undefined ? Math.round(acLoadW) : '—'}
          </span>
          <span className="big-unit">W</span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>
          {typeof invMode === 'string' ? invMode : 'Standby'}
        </div>
      </div>
    </div>
  );
};

function fmtDdm(val: number, posHemi: string, negHemi: string): string {
  const hemi = val >= 0 ? posHemi : negHemi;
  const abs = Math.abs(val);
  const deg = Math.floor(abs);
  const min = (abs - deg) * 60;
  return `${deg}° ${min.toFixed(3)}′ ${hemi}`;
}

export const PositionWidget: React.FC<WidgetProps> = ({ widget, records }) => {
  const pos = records[widget.path]?.value as { latitude?: number; longitude?: number } | undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
      <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
        {pos?.latitude !== undefined ? fmtDdm(pos.latitude, 'N', 'S') : '—'}
      </div>
      <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
        {pos?.longitude !== undefined ? fmtDdm(pos.longitude, 'E', 'W') : '—'}
      </div>
      <div className="widget-sub">WGS-84 · Signal K navigation.position</div>
    </div>
  );
};

export const WidgetRenderer: React.FC<WidgetProps> = (props) => {
  switch (props.widget.kind) {
    case 'dial':
      return <DialWidget {...props} />;
    case 'tank':
      return <TankWidget {...props} />;
    case 'sync':
      return <SyncWidget {...props} />;
    case 'compass':
      return <CompassWidget {...props} />;
    case 'rudder':
      return <RudderWidget {...props} />;
    case 'victron-flow':
      return <VictronFlowWidget {...props} />;
    case 'position':
      return <PositionWidget {...props} />;
    default:
      return <DigitalWidget {...props} />;
  }
};
