import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ro.facepass.festival',
  appName: 'FacePass',
  webDir: 'dist-app',
  // placa e în rețeaua locală pe HTTP: aplicația se servește tot pe http ca cererile să nu fie blocate
  server: { androidScheme: 'http', cleartext: true },
  android: { allowMixedContent: true },
};

export default config;
