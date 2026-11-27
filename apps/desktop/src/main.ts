import { app, BrowserWindow, powerSaveBlocker } from 'electron';
import path from 'node:path';

let mainWindow: BrowserWindow | null = null;
let bridgeClose: (() => Promise<void>) | null = null;
let wakeLockId: number | null = null;

async function boot(): Promise<void> {
  // Dynamically import the ESM bridge server into Electron's main process
  const bridgeMod = (await import('@helmsk/bridge')) as {
    startBridgeServer: (opts: { port: number; webDistDir: string }) => Promise<{
      port: number;
      urls: string[];
      close: () => Promise<void>;
    }>;
  };

  const webDistDir = path.resolve(__dirname, '../../web/dist');
  const handle = await bridgeMod.startBridgeServer({
    port: Number(process.env.HELMSK_PORT || 3080),
    webDistDir,
  });
  bridgeClose = handle.close;

  // Prevent screen sleep while monitoring underway
  wakeLockId = powerSaveBlocker.start('prevent-display-sleep');

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'HelmSK — Marine Instrument Suite',
    backgroundColor: '#07111e',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.HELMSK_DEV_URL;
  await mainWindow.loadURL(devUrl || `http://localhost:${handle.port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => void boot());

app.on('window-all-closed', async () => {
  if (wakeLockId !== null && powerSaveBlocker.isStarted(wakeLockId)) {
    powerSaveBlocker.stop(wakeLockId);
  }
  if (bridgeClose) {
    await bridgeClose();
    bridgeClose = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
