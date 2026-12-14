// A new version of the site: the build leaves its number in version.json (vite.config.ts), the
// running page carries the number it was built with. A newer one is installed by itself as soon as
// the person is not in the middle of something; «Скачать обновление» in the Profile does it at once.
import {useCallback,useEffect,useRef,useState} from 'react';
import {siteUrl} from '@/lib/site-url';
import {savingMaps} from '@/lib/offline-maps';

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

/** Downloads the new version and reloads into it. Throws, changing nothing, when the server is out of reach.
 *  A gentle update (the automatic one) never deletes saved files: if the new worker is not ready it waits for another time. */
export async function applyUpdate(gentle=false):Promise<void>{
 if(!await serverBuild())throw Error('offline');
 let ready=false;
 const registration='serviceWorker' in navigator?await navigator.serviceWorker.getRegistration().catch(()=>undefined):undefined;
 if(registration){
  try{
   await registration.update();
   const worker=registration.installing||registration.waiting;
   if(worker)ready=await Promise.race([installed(worker),wait(90000).then(()=>false)]);
   // No worker on its way means the new one already took over while this old page stayed open.
   else if(gentle)ready=true;
  }catch{/* the forced way below */}
 }
 if(gentle&&registration&&!ready)throw Error('not ready');
 // No new worker took over: drop the old one and its files, so the reload can only come from the server.
 if(!ready){
  if(registration)await registration.unregister().catch(()=>false);
  if('caches' in window)for(const name of await caches.keys())if(name.startsWith('atlas-'))await caches.delete(name);
 }
 // The page itself may still sit in the browser's own cache.
 await fetch(location.href,{cache:'reload'}).catch(()=>{});
 location.reload();
}

// The same build is not tried twice within ten minutes, so a stale copy on the way cannot make the page reload in a circle.
const TRIED='cavi:update-tried';
function triedLately(build:string){try{const last=JSON.parse(localStorage.getItem(TRIED)||'null');return last?.build===build&&Date.now()-last.at<10*60_000}catch{return false}}
/** Something a reload would lose: text being typed, a sign-in code awaited, offline maps downloading. */
function typing(){
 const fields=document.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('textarea,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])');
 return savingMaps()||!!document.querySelector('.cv-resend')||[...fields].some(field=>field===document.activeElement||!!field.value);
}

export type Update={available:boolean;checking:boolean;installing:boolean;failed:string;check():Promise<void>;install():Promise<void>};

/** Asks for a newer build at start, on coming back to the app and every five minutes, and installs it
 *  once neither the caller (`busy`: a route on screen) nor an open field stands in the way. */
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
  let running=false;
  const go=async()=>{
   if(running||document.visibilityState!=='visible'||busyNow.current||typing()||triedLately(newer))return;
   running=true;setInstalling(true);
   try{localStorage.setItem(TRIED,JSON.stringify({build:newer,at:Date.now()}))}catch{/* private mode: the page still updates */}
   try{await applyUpdate(true)}catch{setInstalling(false);running=false}
  };
  void go();
  const timer=setInterval(()=>void go(),15000);
  return()=>clearInterval(timer);
 },[newer]);
 return {available,checking,installing,failed,check,install};
}
