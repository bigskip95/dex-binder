// App settings. This is the only file you edit to connect your own Firebase project.

export const APP_NAME = 'Skipper-Dex';

// Paste the web app config from Firebase console > Project settings > General > Your apps.
// These values are not secrets: Firebase web config is meant to ship in the page.
// Access to data is enforced by firestore.rules on the server.
// Leave as null to run in local mode (no sign-in, data stays on one device).
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyD8RxhR1ULfB0bG-F_Dz5lXPlq7mipWcLA',
  authDomain: 'skipper-workout-tracker.firebaseapp.com',
  projectId: 'skipper-workout-tracker',
  storageBucket: 'skipper-workout-tracker.firebasestorage.app',
  messagingSenderId: '804074298934',
  appId: '1:804074298934:web:87ca873214297c0973c297'
};
// Example:
// export const FIREBASE_CONFIG = {
//   apiKey: 'AIza...',
//   authDomain: 'your-project.firebaseapp.com',
//   projectId: 'your-project',
//   appId: '1:123:web:abc'
// };

// The family admin. Must match OWNER_EMAIL in firestore.rules exactly (lowercase).
// This person can add and remove family members in the app.
export const OWNER_EMAIL = 'stevenskipper01@gmail.com';
