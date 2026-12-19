import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chessrepertoire.app',
  appName: 'Chess Repertoire',
  webDir: 'dist',
  plugins: {
    // Google sign-in for sync goes through Android; the session itself is
    // kept by the Firebase web code (src/sync/engine.ts).
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ['google.com'],
    },
  },
};

export default config;
