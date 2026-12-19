// Firebase project for sync (SPEC §7.4). These values only identify the
// project; they are not secret. The data is protected by the Firestore rules
// in firestore.rules (only the owner's account can read or write).
// Set to null to turn sync off (the Settings section is then hidden).
import type { FirebaseOptions } from 'firebase/app'

export const firebaseConfig: FirebaseOptions | null = {
  apiKey: 'AIzaSyD32g4TYVs5zvb-W-8RjYOkbOWHGLy6xWo',
  authDomain: 'chess-repertoire-69203.firebaseapp.com',
  projectId: 'chess-repertoire-69203',
  storageBucket: 'chess-repertoire-69203.firebasestorage.app',
  messagingSenderId: '908334791653',
  appId: '1:908334791653:web:3e98ee795877fc32044d0c',
}
