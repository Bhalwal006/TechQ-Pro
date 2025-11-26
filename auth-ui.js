import { signup, login, logout, onAuth } from './auth.js';


const modal = document.getElementById('auth-modal');
const title = document.getElementById('auth-title');
const email = document.getElementById('auth-email');
const password = document.getElementById('auth-password');
const displayName = document.getElementById('auth-displayname');
const role = document.getElementById('auth-role');
const submit = document.getElementById('auth-submit');
const switcher = document.getElementById('auth-switch');
const closeBtn = document.getElementById('auth-close');


let mode = 'login';


export function openAuth(){ modal.classList.remove('hidden'); }
export function closeAuth(){ modal.classList.add('hidden'); }


switcher.addEventListener('click', ()=>{
mode = mode === 'login' ? 'signup' : 'login';
if(mode === 'signup'){
title.textContent = 'Signup';
displayName.classList.remove('hidden');
role.classList.remove('hidden');
} else {
title.textContent = 'Login';
displayName.classList.add('hidden');
role.classList.add('hidden');
}
});


closeBtn.addEventListener('click', closeAuth);


submit.addEventListener('click', async ()=>{
if(mode === 'login'){
await login(email.value, password.value);
closeAuth();
} else {
await signup(email.value, password.value, role.value, displayName.value);
closeAuth();
}
});