// Accounts of the people who use the map: sign-in with an e-mail and password, or with Google.
// They live in the Firebase project cavi-go, shared with Cavi Go, so one account works in both apps.
// The map's own data (lib/live-store.ts) stays in its project; this is a second, separate Firebase app.
// The config below is the public web config of cavi-go (it is in every page of cavi-go.web.app too).
import {useEffect,useState} from 'react';
import {initializeApp,getApps} from 'firebase/app';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendPasswordResetEmail,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,signInWithCredential,updateProfile,signOut,type Auth,type User} from 'firebase/auth';

const CONFIG={
 apiKey:'AIzaSyAHjq01XCdiBQE5MddxYnycaibza2avYgo',
 authDomain:'cavi-go.firebaseapp.com',
 projectId:'cavi-go',
 messagingSenderId:'794587999302',
 appId:'1:794587999302:web:7e79a0d06ed6ed4cd52e47',
};

let authRef:Auth|null=null;
function auth():Auth{
 if(authRef)return authRef;
 const app=getApps().find(a=>a.name==='users')??initializeApp(CONFIG,'users');
 authRef=getAuth(app);authRef.languageCode='ru';
 // Coming back from a Google redirect (a browser that blocked the pop-up): finish quietly.
 getRedirectResult(authRef).catch(()=>{});
 return authRef;
}

/** Whether the last visit ended signed in: while Firebase is still checking, the Profile shows this instead of guessing signed out. */
export const wasSignedIn=()=>{try{return localStorage.getItem('cavi:signed-in')==='1'}catch{return false}};

/** The signed-in person, null when signed out, undefined while Firebase is still checking. */
export function useUser(){
 const [user,setUser]=useState<User|null|undefined>(()=>authRef?.currentUser??undefined);
 const [,setTick]=useState(0);
 useEffect(()=>onAuthStateChanged(auth(),u=>{try{localStorage.setItem('cavi:signed-in',u?'1':'0')}catch{}setUser(u);setTick(t=>t+1)}),[]);
 return {user,refresh:()=>setTick(t=>t+1)};
}

export function prettyPhone(e164:string){
 const m=/^\+992(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(e164);
 return m?`+992 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`:e164;
}

export async function signInWithEmail(email:string,password:string){
 await signInWithEmailAndPassword(auth(),email.trim(),password);
}
/** A new account; the name goes in at once, so no second step asks for it. */
export async function signUpWithEmail(name:string,email:string,password:string){
 const {user}=await createUserWithEmailAndPassword(auth(),email.trim(),password);
 if(name.trim())await updateProfile(user,{displayName:name.trim().slice(0,30)});
}
export const resetPassword=(email:string)=>sendPasswordResetEmail(auth(),email.trim());

type NativeBridge={googleSignIn():void};
const bridge=()=>(window as unknown as {CaviNative?:NativeBridge}).CaviNative;

/** Google sign-in. Inside the Android app Google refuses web sign-in, so the app does it natively and hands back a token. */
export async function signInWithGoogle():Promise<User|null>{
 const native=bridge();
 if(native)return new Promise((resolve,reject)=>{
  const w=window as unknown as {__caviGoogle?:(token:string,error:string)=>void};
  const timer=setTimeout(()=>finish('','timeout'),120000);
  function finish(token:string,error:string){
   clearTimeout(timer);delete w.__caviGoogle;
   if(token)signInWithCredential(auth(),GoogleAuthProvider.credential(token)).then(c=>resolve(c.user),reject);
   else if(/CANCEL|INTERRUPTED/i.test(error))resolve(null);
   else reject(new Error('google-native:'+error));
  }
  w.__caviGoogle=finish;native.googleSignIn();
 });
 const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
 try{return (await signInWithPopup(auth(),provider)).user}
 catch(error){
  const code=(error as {code?:string}).code;
  if(code==='auth/popup-blocked'||code==='auth/operation-not-supported-in-this-environment'){await signInWithRedirect(auth(),provider);return null}
  if(code==='auth/popup-closed-by-user'||code==='auth/cancelled-popup-request')return null;
  throw error;
 }
}

export async function setName(name:string){
 const user=auth().currentUser;if(!user)return;
 await updateProfile(user,{displayName:name.trim().slice(0,30)});
}
export const signOutUser=()=>signOut(auth());

/** How the person signed in, for the line under the name. */
export function signInLabel(user:User){
 if(user.phoneNumber)return prettyPhone(user.phoneNumber);
 if(user.email)return user.email;
 return user.providerData.some(p=>p.providerId==='google.com')?'через Google':'';
}

/** Firebase's error codes in words. */
export function authError(error:unknown){
 const code=(error as {code?:string})?.code??String((error as Error)?.message??'');
 if(!navigator.onLine||code.includes('network'))return 'Нет интернета. Подключитесь и повторите.';
 if(code.includes('invalid-credential')||code.includes('wrong-password')||code.includes('user-not-found'))return 'Неверная почта или пароль.';
 if(code.includes('invalid-email')||code.includes('missing-email'))return 'Проверьте адрес почты.';
 if(code.includes('email-already-in-use'))return 'Эта почта уже зарегистрирована. Войдите.';
 if(code.includes('weak-password'))return 'Пароль слишком короткий: не меньше 6 символов.';
 if(code.includes('too-many-requests')||code.includes('quota'))return 'Слишком много попыток. Повторите позже.';
 if(code.includes('captcha'))return 'Проверка не пройдена. Повторите.';
 if(code.includes('unauthorized-domain')||code.includes('operation-not-allowed'))return 'Вход с этого адреса пока недоступен.';
 if(code.includes('google-native'))return 'Не удалось войти через Google.';
 return 'Не удалось войти. Повторите.';
}
