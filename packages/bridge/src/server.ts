import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  AlarmEngine,
  SignalKStore,
  type ConnectionConfig,
  type SimulatorControls,
} from '@helmsk/core';
import { ConnectionManager } from './connectionManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface BridgeServerHandle {
  port: number;
  urls: string[];
  close: () => Promise<void>;
}

function getLocalLanUrls(port: number): string[] {
  const urls = [`http://localhost:${port}`];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

export async function startBridgeServer(options?: {
  port?: number;
  webDistDir?: string;
}): Promise<BridgeServerHandle> {
  const port = options?.port ?? Number(process.env.PORT || 3080);
  const webDistDir =
    options?.webDistDir ??
    path.resolve(__dirname, '../../../apps/web/dist');

  const store = new SignalKStore();
  const alarms = new AlarmEngine();
  const manager = new ConnectionManager(store);

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    // REST APIs
    if (reqUrl.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          name: 'HelmSK Bridge',
          version: '1.0.0',
          urls: getLocalLanUrls(port),
          connections: manager.getStatuses().length,
        })
      );
      return;
    }

    if (reqUrl.pathname === '/api/snapshot' || reqUrl.pathname === '/signalk/v1/api/vessels/self') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(store.getSnapshotObject()));
      return;
    }

    if (reqUrl.pathname === '/api/connections' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          configs: manager.getConfigs(),
          statuses: manager.getStatuses(),
        })
      );
      return;
    }

    if (reqUrl.pathname === '/api/connections' && (req.method === 'POST' || req.method === 'PUT')) {
      const body = await readJsonBody<ConnectionConfig>(req);
      const configs = manager.upsertConnection(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ configs, statuses: manager.getStatuses() }));
      return;
    }

    if (reqUrl.pathname.startsWith('/api/connections/') && req.method === 'DELETE') {
      const id = decodeURIComponent(reqUrl.pathname.slice('/api/connections/'.length));
      const configs = manager.deleteConnection(id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ configs, statuses: manager.getStatuses() }));
      return;
    }

    if (reqUrl.pathname === '/api/simulator' && req.method === 'POST') {
      const body = await readJsonBody<Partial<SimulatorControls>>(req);
      const controls = manager.updateSimulatorControls(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ controls }));
      return;
    }

    // Serve static web dashboard bundle if built
    if (fs.existsSync(webDistDir)) {
      const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
      let filePath = path.join(webDistDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(webDistDir, 'index.html');
      }
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('HelmSK Bridge running. Build @helmsk/web to serve UI here.');
  });

  // WebSockets:
  // 1) /signalk/v1/stream -> Standard Signal K Delta Stream (compatible with any Signal K client!)
  // 2) /ws/helmsk         -> Rich HelmSK UI control/telemetry channel
  const skWss = new WebSocketServer({ noServer: true });
  const uiWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/signalk/v1/stream') {
      skWss.handleUpgrade(req, socket, head, (ws) => skWss.emit('connection', ws, req));
    } else if (pathname === '/ws/helmsk') {
      uiWss.handleUpgrade(req, socket, head, (ws) => uiWss.emit('connection', ws, req));
    } else {
      socket.destroy();
    }
  });

  skWss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        name: 'HelmSK Bridge',
        version: '1.0.0',
        self: 'vessels.self',
        roles: ['main'],
        timestamp: new Date().toISOString(),
      })
    );
  });

  uiWss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'init',
        snapshot: store.getSnapshotObject(),
        configs: manager.getConfigs(),
        statuses: manager.getStatuses(),
        alarms: alarms.evaluate(store),
        alarmRules: alarms.getRules(),
        simulatorControls: manager.simulator.controls,
        urls: getLocalLanUrls(port),
      })
    );

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as { type: string; payload?: unknown };
        if (msg.type === 'connection:upsert' && msg.payload) {
          const configs = manager.upsertConnection(msg.payload as ConnectionConfig);
          broadcastUi({ type: 'configs', configs, statuses: manager.getStatuses() });
        } else if (msg.type === 'connection:delete' && typeof msg.payload === 'string') {
          const configs = manager.deleteConnection(msg.payload);
          broadcastUi({ type: 'configs', configs, statuses: manager.getStatuses() });
        } else if (msg.type === 'simulator:controls' && msg.payload) {
          const controls = manager.updateSimulatorControls(msg.payload as Partial<SimulatorControls>);
          broadcastUi({ type: 'simulatorControls', controls });
        } else if (msg.type === 'alarm:ack' && typeof msg.payload === 'string') {
          alarms.acknowledge(msg.payload);
          broadcastUi({ type: 'alarms', alarms: alarms.evaluate(store) });
        } else if (msg.type === 'alarm:ackAll') {
          alarms.acknowledgeAll();
          broadcastUi({ type: 'alarms', alarms: alarms.evaluate(store) });
        }
      } catch {
        // ignore malformed commands
      }
    });
  });

  const broadcastUi = (obj: unknown) => {
    const serialized = JSON.stringify(obj);
    for (const client of uiWss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  store.onDelta((delta) => {
    const deltaStr = JSON.stringify(delta);
    for (const client of skWss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(deltaStr);
      }
    }
    broadcastUi({ type: 'delta', delta });
  });

  manager.onRaw((packet) => {
    broadcastUi({ type: 'raw', packet });
  });

  manager.onStatus((statuses) => {
    broadcastUi({ type: 'statuses', statuses });
  });

  const alarmTimer = setInterval(() => {
    broadcastUi({ type: 'alarms', alarms: alarms.evaluate(store) });
  }, 1000);

  manager.startAll();

  await new Promise<void>((resolve) => {
    server.listen(port, '0.0.0.0', () => resolve());
  });

  const urls = getLocalLanUrls(port);
  return {
    port,
    urls,
    close: async () => {
      clearInterval(alarmTimer);
      manager.stopAll();
      skWss.close();
      uiWss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

// Direct CLI entrypoint
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  startBridgeServer().then(({ port, urls }) => {
    console.log(`\n⚓ HelmSK Bridge listening on port ${port}`);
    for (const u of urls) {
      console.log(`   → ${u}`);
    }
    console.log(`   Signal K stream: ws://localhost:${port}/signalk/v1/stream\n`);
  });
}
