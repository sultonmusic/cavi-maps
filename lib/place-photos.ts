'use client';
// Photographs the administrator puts on a place's card. Each one is scaled down in the browser and kept
// in the map's own database as a small JPEG, so no file storage or paid plan is needed. Everyone may read
// them; only the administrator adds or removes them (firestore.rules, placePhotos).
import {useEffect,useState} from 'react';
import {initializeApp,getApps} from 'firebase/app';
import {addDoc,collection,deleteDoc,doc,getDocs,getFirestore,limit,onSnapshot,orderBy,query,serverTimestamp,where,type DocumentData,type QueryDocumentSnapshot} from 'firebase/firestore';
import {getRuntimeConfig} from '@/lib/live-store';

export type PlacePhoto={id:string;place:string;title:string;data:string;at:number};
/** The longest data URL a photograph may take, about 100 KB of JPEG. */
export const MAX_PHOTO=140000;

/** The key a place's photographs are filed under; '' for what carries none (a road, a bare point). */
export function photoKey(p:{id:string;tags:Record<string,string>}):string{
 const type=p.tags['atlas:type'];
 if(type==='city'||(type==='label'&&['city','town','village','hamlet'].includes(p.tags['atlas:place'])))return ('town:'+p.tags.name).slice(0,150);
 if(type==='street'||type==='route'||type==='house'||p.tags['atlas:road-id']||/^(point|label|house):/.test(p.id))return '';
 return p.id.replace(/\//g,'~').slice(0,150);
}

async function database(){
 const config=await getRuntimeConfig();
 if(!config.firebase?.apiKey)throw new Error('Фото доступны только онлайн');
 return getFirestore(getApps().find(a=>a.name==='atlas-live')??initializeApp(config.firebase,'atlas-live'));
}
const read=(d:QueryDocumentSnapshot<DocumentData>):PlacePhoto=>{const v=d.data({serverTimestamps:'estimate'});return {id:d.id,place:String(v.place),title:String(v.title),data:String(v.data),at:v.at?.toMillis?.()??Date.now()}};
const safe=(p:PlacePhoto)=>p.data.startsWith('data:image/jpeg;base64,');

// Photographs found are kept for a few minutes, so opening the same place again costs no further reads.
// A place with none is asked every time: one may have been added while the map stood open.
const seen=new Map<string,{photos:PlacePhoto[];at:number}>(),FRESH=5*60_000;
/** The photographs of the place on a card, oldest first. */
export function usePlacePhotos(key:string){
 const [found,setFound]=useState<{key:string;photos:PlacePhoto[]}>({key:'',photos:[]});
 useEffect(()=>{
  if(!key)return;
  const known=seen.get(key);
  if(known&&Date.now()-known.at<FRESH){setFound({key,photos:known.photos});return}
  let cancelled=false;
  database().then(db=>getDocs(query(collection(db,'placePhotos'),where('place','==',key),limit(8)))).then(snap=>{
   const photos=snap.docs.map(read).filter(safe).sort((a,b)=>a.at-b.at);
   if(photos.length&&!snap.metadata.fromCache)seen.set(key,{photos,at:Date.now()});
   if(!cancelled)setFound({key,photos});
  }).catch(()=>{});
  return()=>{cancelled=true};
 },[key]);
 return found.key===key?found.photos:[];
}

/** For the administrator, as they change: one place's photographs, or the latest ones of all places. */
export function useAdminPhotos(key:string){
 const [photos,setPhotos]=useState<PlacePhoto[]>([]),[failed,setFailed]=useState('');
 useEffect(()=>{
  let stop=()=>{},cancelled=false;setPhotos([]);setFailed('');
  database().then(db=>{
   if(cancelled)return;
   const all=collection(db,'placePhotos');
   stop=onSnapshot(key?query(all,where('place','==',key)):query(all,orderBy('at','desc'),limit(20)),
    snap=>{const list=snap.docs.map(read).filter(safe);setPhotos(key?list.sort((a,b)=>a.at-b.at):list)},()=>setFailed('Не удалось загрузить фото'));
  }).catch(()=>setFailed('Не удалось загрузить фото'));
  return()=>{cancelled=true;stop()};
 },[key]);
 return {photos,failed};
}

/** Scales a picture from the phone down until it fits the database: at most 1000 px on the long side. */
export async function shrinkPhoto(file:File):Promise<string>{
 const image=await createImageBitmap(file,{imageOrientation:'from-image'}).catch(()=>{throw new Error('Не удалось открыть файл. Выберите фото в формате JPG, PNG или WEBP.')});
 const canvas=document.createElement('canvas');
 try{
  for(const side of [1000,800,640,480]){
   const scale=Math.min(1,side/Math.max(image.width,image.height));
   canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
   const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
   for(const quality of [0.8,0.7,0.6]){const data=canvas.toDataURL('image/jpeg',quality);if(data.length<=MAX_PHOTO)return data}
  }
  throw new Error('Фото слишком большое. Выберите другое.');
 }finally{image.close()}
}

export async function addPhoto(place:string,title:string,data:string){
 await addDoc(collection(await database(),'placePhotos'),{place,title:title.replace(/[<>]/g,'').slice(0,200)||'Место',data,at:serverTimestamp()});
 seen.delete(place);
}
export async function removePhoto(photo:PlacePhoto){
 await deleteDoc(doc(await database(),'placePhotos',photo.id));
 seen.delete(photo.place);
}
