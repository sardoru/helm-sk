import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Anchor,
  Compass,
  Gauge,
  Moon,
  Plus,
  RotateCcw,
  Settings,
  Sliders,
  Sun,
  Zap,
} from 'lucide-react';
import type { UnitPreference } from '@helmsk/core';
import { DEFAULT_PAGES, type DashboardPage, type GridSpan, type WidgetConfig } from './layouts';
import { HelmClient, type HelmClientState } from './lib/transport';
import { WidgetRenderer } from './components/Widgets';
import { ConnectionsPanel } from './components/ConnectionsPanel';
import { AddWidgetModal } from './components/AddWidgetModal';

type ThemeMode = 'bridge' | 'day' | 'night';

const STORAGE_PAGES_KEY = 'helmsk.pages.v1';
const STORAGE_UNITS_KEY = 'helmsk.units.v1';
const STORAGE_THEME_KEY = 'helmsk.theme.v1';

function loadPages(): DashboardPage[] {
  try {
    const raw = localStorage.getItem(STORAGE_PAGES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DashboardPage[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return DEFAULT_PAGES;
}

function initialTab(): string {
  const q = new URLSearchParams(window.location.search).get('tab');
  return q || 'engines';
}

function initialTheme(): ThemeMode {
  const q = new URLSearchParams(window.location.search).get('theme');
  if (q === 'bridge' || q === 'day' || q === 'night') return q;
  return (localStorage.getItem(STORAGE_THEME_KEY) as ThemeMode) || 'bridge';
}

export const App: React.FC = () => {
  const client = useMemo(() => new HelmClient(), []);
  const [state, setState] = useState<HelmClientState>(() => client.getState());
  const [pages, setPages] = useState<DashboardPage[]>(loadPages);
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [editMode, setEditMode] = useState(false);
  const [addingWidget, setAddingWidget] = useState(false);
  const [units, setUnits] = useState<UnitPreference>(
    () => (localStorage.getItem(STORAGE_UNITS_KEY) as UnitPreference) || 'imperial-us'
  );
  const [theme, setTheme] = useState<ThemeMode>(initialTheme);

  useEffect(() => {
    const unsub = client.subscribe(setState);
    client.start();
    return () => {
      unsub();
      client.stop();
    };
  }, [client]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(STORAGE_UNITS_KEY, units);
  }, [units]);

  useEffect(() => {
    localStorage.setItem(STORAGE_PAGES_KEY, JSON.stringify(pages));
  }, [pages]);

  const currentPage = pages.find((p) => p.id === activeTab);
  const activeConnCount = state.statuses.filter((s) => s.state === 'connected').length;
  const alarmPaths = new Set(state.alarms.map((a) => a.path));

  const cycleTheme = () => {
    setTheme((t) => (t === 'bridge' ? 'day' : t === 'day' ? 'night' : 'bridge'));
  };

  const cycleUnits = () => {
    setUnits((u) => (u === 'imperial-us' ? 'nautical' : u === 'nautical' ? 'metric' : 'imperial-us'));
  };

  const mutateCurrentWidgets = (fn: (widgets: WidgetConfig[]) => WidgetConfig[]) => {
    setPages((prev) =>
      prev.map((p) => (p.id === activeTab ? { ...p, widgets: fn(p.widgets) } : p))
    );
  };

  const cycleSpan = (id: string) => {
    const order: GridSpan[] = [3, 4, 6, 12];
    mutateCurrentWidgets((ws) =>
      ws.map((w) => {
        if (w.id !== id) return w;
        const next = order[(order.indexOf(w.span) + 1) % order.length]!;
        return { ...w, span: next };
      })
    );
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    mutateCurrentWidgets((ws) => {
      const target = index + delta;
      if (target < 0 || target >= ws.length) return ws;
      const copy = [...ws];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item!);
      return copy;
    });
  };

  const removeWidget = (id: string) => {
    mutateCurrentWidgets((ws) => ws.filter((w) => w.id !== id));
  };

  const resetLayouts = () => {
    setPages(DEFAULT_PAGES);
    localStorage.removeItem(STORAGE_PAGES_KEY);
  };

  const unacked = state.alarms.some((a) => !a.acknowledged);

  return (
    <div className="app-shell">
      {/* Top Marine Command Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Anchor size={18} />
          </div>
          <div>
            <div className="brand-title">HelmSK</div>
            <div className="brand-sub">
              <span
                className={`status-dot ${activeConnCount > 0 ? 'connected' : 'disconnected'}`}
                style={{ marginRight: 5 }}
              />
              {activeConnCount} active source{activeConnCount === 1 ? '' : 's'} ·{' '}
              {state.bridgeConnected ? 'Native Bridge' : 'Standalone'}
            </div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Dashboard pages">
          {pages.map((p) => (
            <button
              key={p.id}
              className={`nav-tab ${activeTab === p.id ? 'active' : ''}`}
              onClick={() => setActiveTab(p.id)}
            >
              {p.id === 'engines' && <Gauge size={14} />}
              {p.id === 'navigation' && <Compass size={14} />}
              {p.id === 'electrical' && <Zap size={14} />}
              {p.name}
            </button>
          ))}
          <button
            className={`nav-tab ${activeTab === 'connections' ? 'active' : ''}`}
            onClick={() => {
              setEditMode(false);
              setActiveTab('connections');
            }}
          >
            <Activity size={14} />
            Sources &amp; Bus
          </button>
        </nav>

        <div className="topbar-controls">
          <button className="pill-btn" onClick={cycleUnits} title="Switch display unit system">
            <Settings size={13} />
            {units === 'imperial-us' ? 'US (MPH/°F/ft)' : units === 'nautical' ? 'Naut (kn/°F/m)' : 'Metric (°C/bar/m)'}
          </button>
          <button className="pill-btn" onClick={cycleTheme} title="Switch marine lighting theme">
            {theme === 'day' ? <Sun size={13} /> : <Moon size={13} />}
            {theme === 'bridge' ? 'Bridge' : theme === 'day' ? 'Daylight' : 'Night Red'}
          </button>
          {currentPage && (
            <button
              className={`pill-btn ${editMode ? 'active' : ''}`}
              onClick={() => setEditMode(!editMode)}
            >
              <Sliders size={13} />
              {editMode ? 'Done' : 'Customize'}
            </button>
          )}
        </div>
      </header>

      {/* Active Alarms Banner */}
      {state.alarms.length > 0 && (
        <div className={`alarm-banner ${unacked ? '' : 'acked'}`}>
          <div className="alarm-items">
            <AlertTriangle size={16} />
            {state.alarms.map((al) => (
              <span
                key={al.ruleId}
                className={`alarm-chip ${al.severity === 'warn' ? 'warn' : ''}`}
                onClick={() => client.ackAlarm(al.ruleId)}
                style={{ cursor: 'pointer' }}
                title="Click to acknowledge"
              >
                {al.name}
              </span>
            ))}
          </div>
          <button className="pill-btn" onClick={() => client.ackAllAlarms()}>
            {unacked ? 'ACK / Mute All' : 'Acknowledged'}
          </button>
        </div>
      )}

      {/* Edit Mode Toolbar */}
      {editMode && currentPage && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '8px 16px',
            background: 'var(--accent-soft)',
            borderBottom: '1px solid var(--border-strong)',
            fontSize: 12.5,
          }}
        >
          <span>
            <strong>Customize Mode:</strong> Resize, reorder, remove, or add widgets bound to any Signal K path.
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="pill-btn active" onClick={() => setAddingWidget(true)}>
              <Plus size={13} /> Add Widget
            </button>
            <button className="pill-btn" onClick={resetLayouts}>
              <RotateCcw size={13} /> Reset Defaults
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="main-content">
        {activeTab === 'connections' ? (
          <ConnectionsPanel
            mode={state.mode}
            bridgeConnected={state.bridgeConnected}
            lanUrls={state.lanUrls}
            configs={state.configs}
            statuses={state.statuses}
            rawLog={state.rawLog}
            records={state.records}
            simulatorControls={state.simulatorControls}
            onUpsert={(cfg) => client.upsertConnection(cfg)}
            onDelete={(id) => client.deleteConnection(id)}
            onSimControls={(patch) => client.setSimulatorControls(patch)}
          />
        ) : currentPage ? (
          <div className="widget-grid">
            {currentPage.widgets.map((widget, idx) => {
              const isAlarm = alarmPaths.has(widget.path);
              return (
                <section
                  key={widget.id}
                  className={`widget-card span-${widget.span} ${isAlarm ? 'alarm-active' : ''} ${
                    editMode ? 'editing' : ''
                  }`}
                >
                  <div className="widget-head">
                    <span className="widget-title">{widget.title}</span>
                    {editMode ? (
                      <div className="widget-edit-bar">
                        <button className="icon-btn" onClick={() => moveWidget(idx, -1)} title="Move left">
                          ◀
                        </button>
                        <button className="icon-btn" onClick={() => moveWidget(idx, 1)} title="Move right">
                          ▶
                        </button>
                        <button className="icon-btn" onClick={() => cycleSpan(widget.id)} title="Resize width">
                          {widget.span}c
                        </button>
                        <button
                          className="icon-btn"
                          onClick={() => removeWidget(widget.id)}
                          style={{ color: 'var(--danger)' }}
                          title="Delete widget"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      isAlarm && (
                        <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--danger)' }}>
                          ALARM
                        </span>
                      )
                    )}
                  </div>
                  <WidgetRenderer
                    widget={widget}
                    records={state.records}
                    units={units}
                    isAlarm={isAlarm}
                  />
                </section>
              );
            })}
          </div>
        ) : null}
      </main>

      {addingWidget && (
        <AddWidgetModal
          records={state.records}
          onAdd={(w) => mutateCurrentWidgets((ws) => [...ws, w])}
          onClose={() => setAddingWidget(false)}
        />
      )}
    </div>
  );
};

export default App;
