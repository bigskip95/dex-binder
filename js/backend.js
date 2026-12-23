// Firebase wiring: sign-in, family membership, and per-user storage.
// Shared with the Workout Tracker: same project, same accounts, same family list.
// Loaded only when FIREBASE_CONFIG is set in config.js.
//
// Data layout (enforced by firestore.rules):
//   config/family                  { emails: [...], updatedAt }   owner writes, members read
//   users/{uid}/meta/main          { v, bw: [...], runs: [...], flags: {...} }
//   users/{uid}/sessions/{date_day} one workout: { k, d, day, ex: { exerciseId: [{ w, r, x }] }, feel, eff, note }
// A signed-in, email-verified family member can only read and write their own users/{uid} tree.

import {
  initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, updateProfile,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  doc, getDoc, setDoc, getDocs, collection, serverTimestamp, connectAuthEmulator, connectFirestoreEmulator
} from './vendor/firebase.js';

let auth, db;

export function init(cfg) {
  const app = initializeApp(cfg);
  auth = getAuth(app);
  try {
    // Offline cache in IndexedDB: workouts log with no signal and sync when back online.
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, { localCache: memoryLocalCache() });
  }
  // Local development against `firebase emulators:start` (see README). Never set in production.
  if (cfg.useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
}

export const onUser = cb => onAuthStateChanged(auth, cb);
export const signIn = (email, pw) => signInWithEmailAndPassword(auth, email.trim(), pw);
export async function signUp(name, email, pw) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), pw);
  if (name) await updateProfile(cred.user, { displayName: name.trim().slice(0, 40) });
  await sendEmailVerification(cred.user);
  return cred.user;
}
export const resendVerification = () => sendEmailVerification(auth.currentUser);
export const resetPassword = email => sendPasswordResetEmail(auth, email.trim());
export const signOutUser = () => signOut(auth);
export const setName = name => updateProfile(auth.currentUser, { displayName: name.trim().slice(0, 40) });

// After the person clicks the email link, the cached ID token still says email_verified=false.
// Reload the user and force a fresh token so the security rules see the verified claim.
export async function refreshUser() {
  const u = auth.currentUser;
  if (!u) return null;
  await u.reload();
  if (u.emailVerified) await u.getIdToken(true);
  return auth.currentUser;
}

// 'owner' | 'member' | 'none'. Throws on network trouble so the caller can fall back to the offline flag.
export async function membership(user, ownerEmail) {
  const email = (user.email || '').toLowerCase();
  if (ownerEmail && email === ownerEmail.toLowerCase()) return 'owner';
  try {
    const s = await getDoc(doc(db, 'config', 'family'));
    const list = s.exists() ? (s.data().emails || []) : [];
    return list.includes(email) ? 'member' : 'none';
  } catch (e) {
    if (e && e.code === 'permission-denied') return 'none';
    throw e;
  }
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms))]);
}
export async function getFamily() {
  const s = await withTimeout(getDoc(doc(db, 'config', 'family')), 10000);
  return s.exists() ? (s.data().emails || []).slice() : [];
}
export async function setFamily(emails) {
  await withTimeout(setDoc(doc(db, 'config', 'family'), { emails, updatedAt: serverTimestamp() }), 10000);
}

// One document per user for this app: users/{uid}/binder/state. Same family rules as the workout app.
export function binderStore(uid) {
  const listeners = new Set();
  let pending = 0, lastErr = null;
  const emit = () => listeners.forEach(f => f({ pending, err: lastErr }));
  const ref = doc(db, 'users', uid, 'binder', 'state');
  return {
    local: false,
    async load() { const s = await getDoc(ref); return s.exists() ? s.data() : null; },
    put(body) {
      pending++; lastErr = null; emit();
      setDoc(ref, body).then(() => { pending--; emit(); }, e => { pending--; lastErr = e; emit(); });
    },
    onStatus(f) { listeners.add(f); }
  };
}

// Per-user store. put() writes to the local cache at once and syncs in the background;
// Firestore write promises only settle when the server confirms, so they are not awaited.
export function userStore(uid) {
  const listeners = new Set();
  let pending = 0, lastErr = null;
  const emit = () => listeners.forEach(f => f({ pending, err: lastErr }));
  const ref = key => key === 'meta' ? doc(db, 'users', uid, 'meta', 'main') : doc(db, 'users', uid, 'sessions', key);
  return {
    local: false,
    async loadAll() {
      const m = await getDoc(ref('meta'));
      const qs = await getDocs(collection(db, 'users', uid, 'sessions'));
      const sessions = {};
      qs.forEach(d => { sessions[d.id] = d.data(); });
      return { meta: m.exists() ? m.data() : null, sessions };
    },
    put(key, body) {
      pending++; lastErr = null; emit();
      setDoc(ref(key), body).then(
        () => { pending--; emit(); },
        e => { pending--; lastErr = e; emit(); }
      );
    },
    onStatus(f) { listeners.add(f); }
  };
}
