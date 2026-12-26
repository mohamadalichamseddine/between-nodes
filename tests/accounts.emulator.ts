/** The access rules of the database, against the Firebase emulators: `npm run test:accounts`. All people are made up. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { collection, connectFirestoreEmulator, deleteDoc, deleteField, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore/lite';

const [HOST, PORT] = (process.env['FIRESTORE_EMULATOR_HOST'] ?? '').split(':');
assert.ok(HOST && PORT && process.env['FIREBASE_AUTH_EMULATOR_HOST'], 'Run this with `npm run test:accounts`, which starts the emulators.');

const apps: FirebaseApp[] = [];
async function visitor(name?: string) {
  const app = initializeApp({ projectId: 'demo-between-nodes', apiKey: 'demo' }, `app-${apps.length}`);
  apps.push(app);
  const auth = getAuth(app), db = getFirestore(app);
  connectAuthEmulator(auth, `http://${process.env['FIREBASE_AUTH_EMULATOR_HOST']}`, { disableWarnings: true });
  connectFirestoreEmulator(db, HOST!, Number(PORT));
  if (!name) return { db, uid: '' };
  const token = JSON.stringify({ sub: name, email: `${name}@example.com`, email_verified: true, name });
  return { db, uid: (await signInWithCredential(auth, GoogleAuthProvider.credential(token))).user.uid };
}
const record = (db: Firestore, uid: string) => doc(db, 'progress', uid);
const refused = (action: Promise<unknown>) => assert.rejects(action, { code: 'permission-denied' });

let ana: { db: Firestore; uid: string }, bob: typeof ana, stranger: typeof ana;
before(async () => { [ana, bob, stranger] = await Promise.all([visitor('ana'), visitor('bob'), visitor()]); });
after(() => Promise.all(apps.map((a) => deleteApp(a))));

const answers = { answers: [true, null, false], explanations: ['because', '', ''], submitted: false, right: 0 };

test('people save, change and read their own progress', async () => {
  const mine = record(ana.db, ana.uid);
  await setDoc(mine, { lessons: { redis: true, mongodb: true }, modules: { M1: answers } }, { merge: true });
  await setDoc(mine, { snippets: { 3: 'wrong' }, lessons: { redis: deleteField() } }, { merge: true });
  assert.deepEqual((await getDoc(mine)).data(), { lessons: { mongodb: true }, snippets: { 3: 'wrong' }, modules: { M1: answers } });
});

test('nobody reaches the progress of someone else', async () => {
  await setDoc(record(ana.db, ana.uid), { snippets: { 3: 'right' } }, { merge: true });
  for (const { db } of [bob, stranger]) {
    await refused(getDoc(record(db, ana.uid)));
    await refused(setDoc(record(db, ana.uid), { snippets: {} }));
    await refused(deleteDoc(record(db, ana.uid)));
    await refused(getDocs(collection(db, 'progress')));
  }
});

test('nothing else can be stored', async () => {
  const mine = record(bob.db, bob.uid);
  await refused(setDoc(mine, { notes: 'x' }));
  await refused(setDoc(mine, { snippets: 'x' }));
  await refused(setDoc(mine, { modules: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`M${i}`, answers])) }));
  await refused(setDoc(doc(bob.db, 'other', bob.uid), { lessons: {} }));
});

test('people delete their own progress', async () => {
  const mine = record(ana.db, ana.uid);
  await deleteDoc(mine);
  assert.equal((await getDoc(mine)).exists(), false);
});
