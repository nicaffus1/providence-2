// PMBC Firebase client setup (public web configuration; not an admin secret).
// This file initializes the real Firebase project but does not grant member access.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDdetjPouoWJRQJc3E81S49DQTGgXY-d3s",
  authDomain: "providence-2.firebaseapp.com",
  projectId: "providence-2",
  storageBucket: "providence-2.firebasestorage.app",
  messagingSenderId: "830986368993",
  appId: "1:830986368993:web:9806c092abd7f6cd6d84a0"
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
// Analytics is intentionally not initialized in this phase.
