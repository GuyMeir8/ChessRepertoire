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
    // Self-update from the website (src/platform/liveUpdate.ts). A new
    // version that does not report "started fine" within 10 s is dropped
    // and the previous one is used again. No Capawesome Cloud is used.
    LiveUpdate: {
      readyTimeout: 10000,
      autoDeleteBundles: true,
      autoBlockRolledBackBundles: true,
    },
  },
};

export default config;
