// Firebase client (browser only). Config comes from VITE_FIREBASE_* env vars in .env.local (git-ignored).
// The app runs with SSR, so Firebase is initialized lazily and never on the server.
import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

const env = import.meta.env;

const firebaseConfig: FirebaseOptions = {
  apiKey: env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: env.VITE_FIREBASE_PROJECT_ID ?? '',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: env.VITE_FIREBASE_APP_ID ?? '',
};

const isPlaceholder = (v: string | undefined) => !v || v.startsWith('YOUR_');

/** True when the real keys were filled in (not the placeholders). */
export const isFirebaseConfigured = !isPlaceholder(firebaseConfig.apiKey) && !isPlaceholder(firebaseConfig.appId) && !isPlaceholder(firebaseConfig.projectId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

function getFirebaseApp(): FirebaseApp | null {
  if (typeof window === 'undefined' || !isFirebaseConfigured) return null;
  if (!app) app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return app;
}

/** Auth instance in the browser, or null on the server / when not configured. */
export function getFirebaseAuth(): Auth | null {
  const a = getFirebaseApp();
  if (!a) return null;
  if (!auth) auth = getAuth(a);
  return auth;
}

/** Firestore instance in the browser, or null on the server / when not configured. */
export function getFirebaseDb(): Firestore | null {
  const a = getFirebaseApp();
  if (!a) return null;
  if (!db) db = getFirestore(a);
  return db;
}

const codeOf = (error: unknown) => (typeof error === 'object' && error && 'code' in error ? String((error as { code: unknown }).code) : '');

/** Romanian, user-facing text for common Firebase Auth error codes. */
export function authErrorText(error: unknown): string {
  const map: Record<string, string> = {
    'auth/email-already-in-use': 'Există deja un cont cu acest e-mail. Folosește „Am deja cont”.',
    'auth/invalid-email': 'Adresa de e-mail nu este validă.',
    'auth/weak-password': 'Parola trebuie să aibă cel puțin 6 caractere.',
    'auth/invalid-credential': 'E-mail sau parolă greșită.',
    'auth/wrong-password': 'E-mail sau parolă greșită.',
    'auth/user-not-found': 'Nu există un cont cu acest e-mail.',
    'auth/too-many-requests': 'Prea multe încercări. Încearcă din nou peste câteva minute.',
    'auth/network-request-failed': 'Nu există conexiune la internet.',
    'auth/popup-closed-by-user': 'Ai închis fereastra Google înainte de autentificare.',
    'auth/cancelled-popup-request': 'Autentificarea a fost anulată.',
    'auth/popup-blocked': 'Browserul a blocat fereastra Google. Permite pop-up-urile pentru acest site.',
    'auth/unauthorized-domain': 'Domeniul nu este autorizat. Deschide site-ul pe http://localhost:8080 sau adaugă domeniul în Firebase Console → Authentication → Settings → Authorized domains.',
    'auth/operation-not-allowed': 'Metoda de autentificare nu este activată în Firebase Console (Authentication → Sign-in method).',
    'auth/configuration-not-found': 'Authentication nu este pornit în Firebase Console (Authentication → Get started).',
    'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'Cheia API din .env.local nu este validă.',
    'auth/invalid-api-key': 'Cheia API din .env.local nu este validă.',
  };
  return map[codeOf(error)] ?? 'Nu am putut finaliza autentificarea. Încearcă din nou.';
}

/** Romanian, user-facing text for common Firestore error codes. */
export function firestoreErrorText(error: unknown): string {
  const code = codeOf(error);
  const message = typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : '';
  if (code === 'permission-denied') return 'Firestore a refuzat accesul. Publică regulile din firestore.rules în Firebase Console → Firestore → Rules.';
  if (code === 'not-found' || code === 'failed-precondition' || /database .*does not exist/i.test(message)) return 'Baza de date Firestore nu a fost creată încă (Firebase Console → Firestore Database → Create database).';
  if (code === 'unavailable') return 'Nu există conexiune la Firestore. Verifică internetul.';
  return 'Nu am putut sincroniza datele cu Firestore.';
}
