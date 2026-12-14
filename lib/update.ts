// A new version of the site: the build leaves its number in version.json (vite.config.ts), the
// running page carries the number it was built with. A newer one is downloaded in the background and
// the page moves to it while it is out of sight; «Скачать обновление» in the Profile does it at once.
import {useCallback,useEffect,useRef,useState} from 'react';
import {siteUrl} from '@/lib/site-url';
import {dropAppFiles,savingMaps} from '@/lib/offline-maps';

declare const __BUILD_ID__:string|undefined;
export const BUILD_ID=typeof __BUILD_ID__==='string'?__BUILD_ID__:'';

/** The build now on the server, or null when it cannot be asked (offline, or a dev server). */
export async function serverBuild():Promise<string|null>{
 try{
  const response=await fetch(`${siteUrl('/version.json')}?t=${Date.now()}`,{cache:'no-store'});
  if(!response.ok)return null;
  const data=await response.json();
  return typeof data?.build==='string'?data.build:null;
 }catch{return null}
}

const wait=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));
/** Resolves true once the new service worker has saved its files and taken over. */
function installed(worker:ServiceWorker){return new Promise<boolean>(done=>{
 const check=()=>{if(worker.state==='activated')done(true);else if(worker.state==='redundant')done(false)};
 worker.addEventListener('statechange',check);check();
})}

/** Saves the new version next to the running one, deleting nothing. Throws when it is not ready to be moved to. */
async function download():Promise<void>{
 if(!await serverBuild())throw Error('offline');
 const registration='serviceWorker' in navigator?await navigator.serviceWorker.getRegistration():undefined;
 if(registration){
  await registration.update();
  // No worker on its way means the new one has already taken over.
  const worker=registration.installing||registration.waiting;
  if(worker&&!await Promise.race([installed(worker),wait(5*60_000).then(()=>false)]))throw Error('not ready');
 }
 await fetch(location.href,{cache:'reload'});
}

/** Downloads the new version and reloads into it. Throws, changing nothing, when the server is out of reach. */
export async function applyUpdate():Promise<void>{
 if(!await serverBuild())throw Error('offline');
 let ready=false;
 const registration='serviceWorker' in navigator?await navigator.serviceWorker.getRegistration().catch(()=>undefined):undefined;
 if(registration){
  try{
   await registration.update();
   const worker=registration.installing||registration.waiting;
   if(worker)ready=await Promise.race([installed(worker),wait(90000).then(()=>false)]);
  }catch{/* the forced way below */}
 }
 // No new worker took over: drop the old one and the app's files, so the reload can only come from the server.
 if(!ready){
  if(registration)await registration.unregister().catch(()=>false);
  await dropAppFiles();
 }
 // The page itself may still sit in the browser's own cache.
 await fetch(location.href,{cache:'reload'}).catch(()=>{});
 location.reload();
}

// The same build is not tried twice within ten minutes, so a stale copy on the way cannot make the page reload in a circle.
const TRIED='cavi:update-tried';
function triedLately(build:string){try{const last=JSON.parse(localStorage.getItem(TRIED)||'null');return last?.build===build&&Date.now()-last.at<10*60_000}catch{return false}}
/** Something a reload would lose: a text half written, a sign-in code awaited, offline maps downloading.
 *  Words left in the search field do not count, or the update would wait for ever. */
function typing(){
 const active=document.activeElement;
 const writing=(active instanceof HTMLInputElement||active instanceof HTMLTextAreaElement)&&!!active.value;
 return writing||savingMaps()||!!document.querySelector('.cv-resend')||[...document.querySelectorAll('textarea')].some(field=>!!field.value);
}
// A map nobody has touched for this long counts as out of sight: not every app shell says when it is hidden.
const IDLE=3*60_000;

export type Update={available:boolean;checking:boolean;installing:boolean;failed:string;check():Promise<void>;install():Promise<void>};

/** Asks for a newer build at start, on coming back to the app and every five minutes. It is downloaded
 *  without a word; the page reloads into it while hidden or left alone, and not when the caller (`busy`:
 *  a route on screen) or an open field has something a reload would lose. */
export function useUpdate(busy=false):Update{
 const [newer,setNewer]=useState(''),busyNow=useRef(busy);busyNow.current=busy;
 const [available,setAvailable]=useState(false),[checking,setChecking]=useState(false),[installing,setInstalling]=useState(false),[failed,setFailed]=useState('');
 const look=useCallback(async()=>{const build=await serverBuild();if(build&&BUILD_ID){setAvailable(build!==BUILD_ID);setNewer(build!==BUILD_ID?build:'')}return build},[]);
 useEffect(()=>{
  void look();
  const back=()=>{if(document.visibilityState==='visible')void look()};
  const timer=setInterval(back,5*60*1000);
  document.addEventListener('visibilitychange',back);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',back)};
 },[look]);
 const check=useCallback(async()=>{setChecking(true);setFailed('');if(!await look())setFailed('Не удалось проверить: нет связи с сервером.');setChecking(false)},[look]);
 const install=useCallback(async()=>{setInstalling(true);setFailed('');
  try{await applyUpdate()}catch{setInstalling(false);setFailed('Не удалось скачать обновление. Проверьте интернет и попробуйте ещё раз.')}},[]);
 useEffect(()=>{
  if(!newer)return;
  let fetching=false,ready=false,touched=Date.now();
  const touch=()=>{touched=Date.now()};
  const move=()=>{
   if(!ready||(document.visibilityState!=='hidden'&&Date.now()-touched<IDLE)||busyNow.current||typing()||triedLately(newer))return;
   try{localStorage.setItem(TRIED,JSON.stringify({build:newer,at:Date.now()}))}catch{/* private mode: the page still updates */}
   location.reload();
  };
  const fetchIt=async()=>{
   if(ready||fetching)return;fetching=true;
   try{await download();ready=true;move()}catch{/* asked again in a minute */}
   fetching=false;
  };
  void fetchIt();
  const timer=setInterval(()=>{if(ready)move();else void fetchIt()},20_000);
  document.addEventListener('visibilitychange',move);window.addEventListener('pagehide',move);
  window.addEventListener('pointerdown',touch,true);window.addEventListener('keydown',touch,true);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',move);window.removeEventListener('pagehide',move);
   window.removeEventListener('pointerdown',touch,true);window.removeEventListener('keydown',touch,true)};
 },[newer]);
 return {available,checking,installing,failed,check,install};
}
