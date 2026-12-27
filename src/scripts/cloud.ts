/** Everything that talks to Firebase. Loaded only when someone signs up or already has an account. */
import { initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence, browserPopupRedirectResolver, connectAuthEmulator, deleteUser, GoogleAuthProvider, indexedDBLocalPersistence,
  initializeAuth, reauthenticateWithPopup, signInWithPopup, signOut,
} from 'firebase/auth';
import { connectFirestoreEmulator, deleteDoc, deleteField, doc, getDoc, getFirestore, setDoc } from 'firebase/firestore/lite';
import { EMULATORS } from '../lib/accounts.ts';
import { addVisit, changedEntries, eachEntry, toProgress, withEntries } from '../lib/progress.ts';
import { clearVisit, getAccount, getProgress, setAccount } from './storage.ts';

async function connect() {
  // Firebase Hosting serves the project's public settings at this address, so they aren't in the code.
  // Google's window shows the authDomain, so it's the site's own address instead of the default *.firebaseapp.com.
  const config = EMULATORS ? { projectId: 'demo-between-nodes', apiKey: 'demo', authDomain: 'demo-between-nodes.firebaseapp.com' }
    : { ...await (await fetch('/__/firebase/init.json')).json() as FirebaseOptions, authDomain: new URL(import.meta.env.SITE).host };
  const app = initializeApp(config);
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }), db = getFirestore(app);
  if (EMULATORS) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  await auth.authStateReady();
  return { auth, record: (uid: string) => doc(db, 'progress', uid) };
}
let connection: ReturnType<typeof connect> | undefined;
/** A failed connection isn't kept, so the next attempt starts again. */
export const ready = () => (connection ??= connect().catch((e: unknown) => { connection = undefined; throw e; }));

export async function signIn() {
  const { auth, record } = await ready();
  const { user } = await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
  try {
    const saved = toProgress((await getDoc(record(user.uid))).data()), progress = addVisit(saved, getProgress());
    clearVisit();
    setAccount({ uid: user.uid, name: user.displayName ?? '', email: user.email ?? '', progress, unsaved: changedEntries(saved, progress), checked: Date.now() });
  } catch (e) {
    await signOut(auth); // without the saved progress, this visit could overwrite it
    throw e;
  }
}

/** Sends what isn't saved yet, then takes over what was saved on other devices. */
export async function sync() {
  const { auth, record } = await ready();
  const before = getAccount(), user = auth.currentUser;
  if (!before) return;
  if (user?.uid !== before.uid) return setAccount(null); // signed out in another tab
  try {
    await user.reload();
  } catch (e) {
    if (['auth/user-token-expired', 'auth/user-not-found', 'auth/user-disabled'].includes((e as { code?: string }).code ?? '')) {
      await signOut(auth); // the account was deleted on another device
      return setAccount(null);
    }
    throw e;
  }

  if (before.unsaved.length) {
    const patch: Record<string, Record<string, unknown>> = {};
    eachEntry(before.progress, before.unsaved, (part, key, value) => { (patch[part] ??= {})[key] = value ?? deleteField(); });
    await setDoc(record(user.uid), patch, { merge: true });
  }
  const saved = toProgress((await getDoc(record(user.uid))).data()), now = getAccount();
  if (now?.uid !== before.uid) return;
  // What changed on this page in the meantime is newer than what was just read.
  const newer = changedEntries(before.progress, now.progress);
  setAccount({ ...now, progress: withEntries(saved, now.progress, newer), unsaved: newer, checked: Date.now() });
}

export async function leave() {
  const { auth } = await ready();
  await signOut(auth);
  setAccount(null);
}

/** Google asks the person to confirm first, because this can't be undone. */
export async function deleteAccount() {
  const { auth, record } = await ready(), user = auth.currentUser;
  if (!user) return setAccount(null);
  await reauthenticateWithPopup(user, new GoogleAuthProvider(), browserPopupRedirectResolver);
  await deleteDoc(record(user.uid));
  await deleteUser(user);
  setAccount(null);
}
