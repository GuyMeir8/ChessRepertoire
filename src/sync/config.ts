// Firebase project for sync (SPEC §7.4). These values only identify the
// project; they are not secret. The data is protected by the Firestore rules
// in firestore.rules (each person can reach only users/<their id>/...).
// null until the project exists: the app then shows sync as not set up.
import type { FirebaseOptions } from 'firebase/app'

export const firebaseConfig: FirebaseOptions | null = null
