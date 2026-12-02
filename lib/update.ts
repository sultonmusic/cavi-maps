// A new version of the site: the build leaves its number in version.json (vite.config.ts), the
// running page carries the number it was built with. «Скачать обновление» in the Profile installs
// the new one at once instead of waiting for the app to be reopened.
import {useCallback,useEffect,useState} from 'react';
import {siteUrl} from '@/lib/site-url';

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
 // No new worker took over: drop the old one and its files, so the reload can only come from the server.
 if(!ready){
  if(registration)await registration.unregister().catch(()=>false);
  if('caches' in window)for(const name of await caches.keys())if(name.startsWith('atlas-'))await caches.delete(name);
 }
 // The page itself may still sit in the browser's own cache.
 await fetch(location.href,{cache:'reload'}).catch(()=>{});
 location.reload();
}

export type Update={available:boolean;checking:boolean;installing:boolean;failed:string;check():Promise<void>;install():Promise<void>};

/** Asks for a newer build at start, on coming back to the app and every half hour. */
export function useUpdate():Update{
 const [available,setAvailable]=useState(false),[checking,setChecking]=useState(false),[installing,setInstalling]=useState(false),[failed,setFailed]=useState('');
 const look=useCallback(async()=>{const build=await serverBuild();if(build&&BUILD_ID)setAvailable(build!==BUILD_ID);return build},[]);
 useEffect(()=>{
  void look();
  const back=()=>{if(document.visibilityState==='visible')void look()};
  const timer=setInterval(back,30*60*1000);
  document.addEventListener('visibilitychange',back);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',back)};
 },[look]);
 const check=useCallback(async()=>{setChecking(true);setFailed('');if(!await look())setFailed('Не удалось проверить: нет связи с сервером.');setChecking(false)},[look]);
 const install=useCallback(async()=>{setInstalling(true);setFailed('');
  try{await applyUpdate()}catch{setInstalling(false);setFailed('Не удалось скачать обновление. Проверьте интернет и попробуйте ещё раз.')}},[]);
 return {available,checking,installing,failed,check,install};
}
