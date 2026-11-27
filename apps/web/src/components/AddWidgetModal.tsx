import React, { useState } from 'react';
import type { PathRecord } from '@helmsk/core';
import type { GridSpan, WidgetConfig, WidgetKind } from '../layouts';

interface AddWidgetModalProps {
  records: Record<string, PathRecord>;
  onAdd: (widget: WidgetConfig) => void;
  onClose: () => void;
}

export const AddWidgetModal: React.FC<AddWidgetModalProps> = ({ records, onAdd, onClose }) => {
  const paths = Object.keys(records).sort();
  const [title, setTitle] = useState('Custom Gauge');
  const [kind, setKind] = useState<WidgetKind>('dial');
  const [path, setPath] = useState(paths[0] ?? 'propulsion.port.revolutions');
  const [span, setSpan] = useState<GridSpan>(4);
  const [min, setMin] = useState(0);
  const [max, setMax] = useState(100);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onAdd({
      id: `w-${Date.now().toString(36)}`,
      kind,
      title: title.trim() || path,
      path,
      span,
      min,
      max,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="panel-title">Add Instrument Widget</div>

        <div className="field">
          <label>Widget Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>

        <div className="field-row">
          <div className="field">
            <label>Widget Type</label>
            <select value={kind} onChange={(e) => setKind(e.target.value as WidgetKind)}>
              <option value="dial">Analog Dial Gauge</option>
              <option value="digital">Digital + Sparkline</option>
              <option value="tank">Tank / Level Bar</option>
              <option value="compass">Compass Rose</option>
              <option value="rudder">Rudder Angle</option>
              <option value="victron-flow">Victron Power Flow</option>
              <option value="position">GNSS Position</option>
            </select>
          </div>
          <div className="field">
            <label>Grid Width</label>
            <select value={span} onChange={(e) => setSpan(Number(e.target.value) as GridSpan)}>
              <option value={3}>Quarter (3 cols)</option>
              <option value={4}>Third (4 cols)</option>
              <option value={6}>Half (6 cols)</option>
              <option value={12}>Full Width (12 cols)</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label>Signal K Data Path</label>
          <input
            list="sk-paths"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="e.g. propulsion.port.oilPressure"
            required
          />
          <datalist id="sk-paths">
            {paths.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>

        {kind === 'dial' && (
          <div className="field-row">
            <div className="field">
              <label>Dial Min (display units)</label>
              <input type="number" value={min} onChange={(e) => setMin(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Dial Max (display units)</label>
              <input type="number" value={max} onChange={(e) => setMax(Number(e.target.value))} />
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button type="button" className="pill-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="pill-btn active">
            Add Widget
          </button>
        </div>
      </form>
    </div>
  );
};
