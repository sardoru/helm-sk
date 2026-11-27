import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.helmsk.marine',
  appName: 'HelmSK',
  webDir: '../web/dist',
  ios: {
    contentInset: 'automatic',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
  },
  server: {
    // Allow direct ws:// and http:// connections to onboard marine Wi-Fi gateways (192.168.4.1, venus.local, etc.)
    cleartext: true,
    allowNavigation: ['*'],
  },
};

export default config;
