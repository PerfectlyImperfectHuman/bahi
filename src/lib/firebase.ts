import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { initializeFirestore } from "firebase/firestore";

// These keys are safe to be public — security is enforced by Firestore Rules
// (see firestore.rules in the repo root; they MUST be deployed).
const firebaseConfig = {
  apiKey: "AIzaSyC_ZdQwxBp8suZWwvoZW62pftFTzhPLunU",
  authDomain: "bahi---digital-khata.firebaseapp.com",
  projectId: "bahi---digital-khata",
  storageBucket: "bahi---digital-khata.firebasestorage.app",
  messagingSenderId: "186107264085",
  appId: "1:186107264085:web:107879ea6cb3bae6f0e8dc",
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

// ignoreUndefinedProperties: a field set to `undefined` (e.g. an optional
// cheque partyId) used to make every write of that record fail, so it never
// reached the cloud. The local outbox (db.ts) is the offline store, so the
// default in-memory Firestore cache is intentional.
export const firestore = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
});
