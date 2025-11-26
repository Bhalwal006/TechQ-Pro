import { auth } from './firebase.js';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js';
import { doc, setDoc, getDoc } from 'https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore.js';
import { db } from './firebase.js';


// Simple auth UI helpers. Use forms in pages where you want login/signup. Example usage below.
export async function signup(email, password, role="player", displayName=""){
const cred = await createUserWithEmailAndPassword(auth, email, password);
// Save user role + display name in Firestore
await setDoc(doc(db, 'users', cred.user.uid), { role, displayName, email });
return cred.user;
}


export async function login(email, password){
const cred = await signInWithEmailAndPassword(auth, email, password);
return cred.user;
}


export async function logout(){
await signOut(auth);
}


export function onAuth(cb){
onAuthStateChanged(auth, async (user)=>{
if(!user) return cb(null);
// fetch role
const snap = await getDoc(doc(db, 'users', user.uid));
const data = snap.exists() ? snap.data() : { role: 'player', email: user.email };
cb({ uid: user.uid, email: user.email, ...data });
});
}