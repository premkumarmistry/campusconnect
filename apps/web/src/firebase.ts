/// <reference types="vite/client" />
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth, initializeAuth, inMemoryPersistence,
  sendEmailVerification, sendPasswordResetEmail,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore/lite';

const authEmulatorUrl = 'http://127.0.0.1:9099';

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
    connectAuthEmulator(auth, authEmulatorUrl);
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db };
}

export type Identity = NonNullable<ReturnType<typeof connectIdentity>>;

export function generateStaffPassword() {
  const random = crypto.getRandomValues(new Uint8Array(24));
  return `Aa9!${Array.from(random, value => value.toString(16).padStart(2, '0')).join('')}`;
}

export async function createStaffLogin(identity: Identity, email: string, initialPassword?: string) {
  // Account creation signs in the new user. Use a disposable in-memory Auth instance.
  const app = initializeApp(identity.auth.app.options, `staff-setup-${crypto.randomUUID()}`);
  try {
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    if (identity.auth.emulatorConfig) connectAuthEmulator(auth, authEmulatorUrl);
    const { user } = await createUserWithEmailAndPassword(auth, email, initialPassword ?? generateStaffPassword());
    const [verification, setup] = await Promise.allSettled([
      sendEmailVerification(user), initialPassword ? Promise.resolve() : sendPasswordResetEmail(auth, email),
    ]);
    return { verifiedEmailSent: verification.status === 'fulfilled', setupEmailSent: setup.status === 'fulfilled' };
  } finally {
    await deleteApp(app).catch(() => undefined);
  }
}
