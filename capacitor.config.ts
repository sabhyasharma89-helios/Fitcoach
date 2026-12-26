import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.fitos.personal',
  appName: 'FitOS',
  webDir: 'dist',
  backgroundColor: '#f6f5f0',
  android: {
    // the web assets are bundled in the APK; no remote server
    allowMixedContent: false,
  },
  plugins: {
    // dark icons on the light page; the camera screen switches to light icons while it is open
    SystemBars: { style: 'LIGHT', initialViewportFitValueHint: 'cover' },
  },
};

export default config;
