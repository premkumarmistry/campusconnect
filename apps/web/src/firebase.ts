/// <reference types="vite/client" />
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore/lite';

export function connectIdentity() {
  const env = import.meta.env;
  const emulators = env.DEV && env.VITE_USE_FIREBASE_EMULATORS === 'true';
  const config = emulators ? {
    apiKey: 'demo-campusconnect',
    projectId: 'demo-campusconnect',
  } : {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };

  if (!Object.values(config).every(Boolean)) return null;

  const app = initializeApp(config);
  const auth = getAuth(app);
  const databaseId = emulators ? undefined : env.VITE_FIREBASE_DATABASE_ID?.trim();
  const db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  if (emulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099');
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db };
}

export type Identity = NonNullable<ReturnType<typeof connectIdentity>>;
