// Firebase wiring: sign-in, family membership, and per-user storage.
// Shared with the Workout Tracker: same project, same accounts, same family list.
// Loaded only when FIREBASE_CONFIG is set in config.js.
//
// Data layout (enforced by firestore.rules):
//   config/family                  { emails: [...], updatedAt }   owner writes, members read
//   users/{uid}/binder/state       { v, cards, settings, watch }  this app
//   users/{uid}/binder/backup-Mon…  a copy of state, one per weekday, written the first time the app opens each day
//   users/{uid}/meta, sessions     the Workout Tracker's data; not touched here
// A signed-in, email-verified family member can only read and write their own users/{uid} tree.

import {
  initializeApp, initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, onAuthStateChanged,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut, updateProfile,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  doc, getDoc, setDoc, updateDoc, deleteField, FieldPath, onSnapshot, serverTimestamp, connectAuthEmulator, connectFirestoreEmulator
} from './vendor/firebase.js';

let auth, db;

export function init(cfg) {
  const app = initializeApp(cfg);
  // initializeAuth instead of getAuth: same saved sign-in (IndexedDB), but without the Google pop-up sign-in frame the
  // app never uses. getAuth loads that frame first, which can hold up opening the app on a weak signal.
  auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  try {
    // Offline cache in IndexedDB: changes save with no signal and sync when back online.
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
// waitMs: give up after this long (then the app uses the answer it saved last time). 0 waits as long as it takes.
export async function membership(user, ownerEmail, waitMs) {
  const email = (user.email || '').toLowerCase();
  if (ownerEmail && email === ownerEmail.toLowerCase()) return 'owner';
  try {
    const get = getDoc(doc(db, 'config', 'family'));
    const s = await (waitMs ? withTimeout(get, waitMs) : get);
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
//
// Saving sends only what changed: put({ full, patch }) where patch is { cards: { slotId: entry | null }, watch: {…},
// settings? }. Each changed card replaces just that card (null removes it), so a phone that was left open for a week
// can't erase cards another device added. The very first save for a new account writes the whole document.
// Writes go to the device cache at once and sync in the background; their promises only settle when the server
// confirms, so they are not awaited.
//
// load() resolves with the first copy available: the one saved on the device if there is one (fast, works with no
// signal), otherwise the server's. It never treats "nothing saved on this device" as an empty binder.
// watch(cb) then reports later changes that came from the server (another device, or this one's saves confirmed).
export function binderStore(uid) {
  const listeners = new Set(), remote = new Set();
  let pending = 0, lastErr = null, exists = false, unsub = null, backedUp = false;
  const emit = () => listeners.forEach(f => f({ pending, err: lastErr }));
  const ref = doc(db, 'users', uid, 'binder', 'state');
  const track = p => { pending++; lastErr = null; emit(); p.then(() => { pending--; emit(); }, e => { pending--; lastErr = e; emit(); }); };
  // A copy of the binder as the server had it, once a day per device, in one of seven weekday slots.
  function backup(data) {
    if (backedUp || !data) return; backedUp = true;
    const now = new Date(), day = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10), key = 'dex-binder:backup:' + uid;   // your local date
    try { if (localStorage.getItem(key) === day) return; localStorage.setItem(key, day); } catch (e) { /* storage blocked: back up anyway */ }
    const slot = doc(db, 'users', uid, 'binder', 'backup-' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date().getDay()]);
    // Another device may already have saved today's copy: keep that one, it's the earliest of the day.
    withTimeout(getDoc(slot), 15000).then(s => { if (s.exists() && s.data().backupDay === day) return; return setDoc(slot, { ...data, backupDay: day, backedUpAt: serverTimestamp() }); })
      .catch(() => { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } });   // try again next time
  }
  return {
    local: false,
    load(waitMs) {
      return new Promise((resolve, reject) => {
        let first = true;
        const tm = setTimeout(() => { if (first) { first = false; reject(Object.assign(new Error('timeout'), { code: 'timeout' })); } }, waitMs || 60000);
        unsub = onSnapshot(ref, { includeMetadataChanges: true }, snap => {
          const { fromCache, hasPendingWrites } = snap.metadata;
          if (!fromCache && !hasPendingWrites && snap.exists()) backup(snap.data());
          if (first) {
            // Not on this device and the server hasn't answered yet: keep waiting rather than show an empty binder.
            if (!snap.exists() && fromCache) return;
            first = false; clearTimeout(tm); exists = snap.exists();
            resolve({ data: snap.exists() ? snap.data() : null, fromCache });
            return;
          }
          if (snap.exists()) exists = true;
          if (hasPendingWrites || !snap.exists()) return;   // our own unconfirmed saves; nothing new from elsewhere
          remote.forEach(f => f(snap.data(), fromCache));
        }, e => { if (first) { first = false; clearTimeout(tm); reject(e); } else { lastErr = e; emit(); } });
      });
    },
    put({ full, patch }) {   // full: () => the whole document, only built when it's needed
      if (!exists) { exists = true; track(setDoc(ref, full())); return; }
      const args = [];
      for (const part of ['cards', 'watch']) for (const id in (patch[part] || {})) args.push(new FieldPath(part, id), patch[part][id] == null ? deleteField() : patch[part][id]);
      if (patch.settings) args.push('settings', patch.settings);
      if (!args.length) return;
      args.push('v', 3);
      track(updateDoc(ref, ...args));
    },
    // Replace the whole document (restoring a backup).
    replace(full) { exists = true; track(setDoc(ref, full)); },
    watch(cb) { remote.add(cb); },
    onStatus(f) { listeners.add(f); },
    close() { if (unsub) unsub(); unsub = null; remote.clear(); listeners.clear(); },
    async backups() {
      const out = [];
      for (const d of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
        try { const s = await withTimeout(getDoc(doc(db, 'users', uid, 'binder', 'backup-' + d)), 10000); if (s.exists()) out.push({ slot: 'backup-' + d, ...s.data() }); }
        catch (e) { if (e.code === 'timeout') throw e; }
      }
      return out.sort((a, b) => String(b.backupDay).localeCompare(String(a.backupDay)));
    }
  };
}
