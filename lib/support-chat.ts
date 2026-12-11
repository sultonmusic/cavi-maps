'use client';
// Chat between a reader and the operator, in the map's own Firebase project. A reader has one chat,
// named after the same anonymous identity that votes on places (lib/live-store.ts); the operator is
// the administrator. Who may read and write what is in firestore.rules (supportChats).
import {useEffect,useState} from 'react';
import {initializeApp,getApps} from 'firebase/app';
import {getAuth,signInAnonymously} from 'firebase/auth';
import {collection,doc,getDocs,getFirestore,limitToLast,onSnapshot,orderBy,query,serverTimestamp,writeBatch} from 'firebase/firestore';
import {getRuntimeConfig} from '@/lib/live-store';

export type Chat={uid:string;name:string;contact:string;last:string;lastFrom:'user'|'operator';updatedAt:number};
export type ChatMessage={id:string;from:'user'|'operator';text:string;at:number};
export const MAX_MESSAGE=1000;

async function server(){
 const config=await getRuntimeConfig();
 if(!config.firebase?.apiKey)throw new Error('Чат доступен только онлайн');
 const app=getApps().find(a=>a.name==='atlas-live')??initializeApp(config.firebase,'atlas-live');
 return {db:getFirestore(app),auth:getAuth(app)};
}
const millis=(value:unknown)=>(value as {toMillis?():number}|null)?.toMillis?.()??Date.now();
const clean=(value:string,max:number)=>value.replace(/[<>]/g,'').trim().slice(0,max);

/** The messages of one chat, newest last, as they arrive. */
function watchMessages(uid:string,show:(messages:ChatMessage[])=>void,failed:()=>void){
 let stop=()=>{},cancelled=false;
 server().then(({db})=>{
  if(cancelled)return;
  stop=onSnapshot(query(collection(db,'supportChats',uid,'messages'),orderBy('at'),limitToLast(200)),snap=>show(snap.docs.map(d=>{const data=d.data({serverTimestamps:'estimate'});return {id:d.id,from:data.from,text:String(data.text),at:millis(data.at)} as ChatMessage})),failed);
 }).catch(failed);
 return()=>{cancelled=true;stop()};
}

/** The reader's own chat while it is on screen. */
export function useMyChat(open:boolean){
 const [uid,setUid]=useState(''),[messages,setMessages]=useState<ChatMessage[]>([]),[failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let cancelled=false;setFailed(false);
  server().then(async({auth})=>{await auth.authStateReady();const user=auth.currentUser??(await signInAnonymously(auth)).user;if(!cancelled)setUid(user.uid)}).catch(()=>{if(!cancelled)setFailed(true)});
  return()=>{cancelled=true};
 },[open]);
 useEffect(()=>{if(!open||!uid)return;return watchMessages(uid,setMessages,()=>setFailed(true))},[open,uid]);
 async function send(text:string,name:string,contact:string){
  const value=text.trim().slice(0,MAX_MESSAGE);
  if(!value)return;
  if(!uid||!navigator.onLine)throw new Error('offline');
  const {db}=await server(),batch=writeBatch(db);
  batch.set(doc(db,'supportChats',uid),{uid,name:clean(name,100)||'Гость',contact:clean(contact,200),last:value.slice(0,200),lastFrom:'user',updatedAt:serverTimestamp()});
  batch.set(doc(collection(db,'supportChats',uid,'messages')),{from:'user',text:value,at:serverTimestamp()});
  await batch.commit();
 }
 return {ready:!!uid,messages,failed,send};
}

/** Every chat, newest first, for the administrator. */
export function useChats(admin:boolean){
 const [chats,setChats]=useState<Chat[]>([]);
 useEffect(()=>{
  if(!admin){setChats([]);return}
  let stop=()=>{},cancelled=false;
  server().then(({db})=>{
   if(cancelled)return;
   stop=onSnapshot(query(collection(db,'supportChats'),orderBy('updatedAt','desc')),snap=>setChats(snap.docs.map(d=>{const data=d.data({serverTimestamps:'estimate'});return {...data,uid:d.id,updatedAt:millis(data.updatedAt)} as Chat})),()=>setChats([]));
  }).catch(()=>{});
  return()=>{cancelled=true;stop()};
 },[admin]);
 return chats;
}

export function useChatMessages(uid:string){
 const [messages,setMessages]=useState<ChatMessage[]>([]);
 useEffect(()=>{setMessages([]);if(!uid)return;return watchMessages(uid,setMessages,()=>{})},[uid]);
 return messages;
}

export async function replyToChat(uid:string,text:string){
 const value=text.trim().slice(0,MAX_MESSAGE);
 if(!value)return;
 if(!navigator.onLine)throw new Error('Нет соединения с сервером');
 const {db}=await server(),batch=writeBatch(db);
 batch.update(doc(db,'supportChats',uid),{last:value.slice(0,200),lastFrom:'operator',updatedAt:serverTimestamp()});
 batch.set(doc(collection(db,'supportChats',uid,'messages')),{from:'operator',text:value,at:serverTimestamp()});
 await batch.commit();
}

/** Removes a chat with its messages, for a reader who asked to be forgotten. */
export async function deleteChat(uid:string){
 const {db}=await server();
 const all=await getDocs(collection(db,'supportChats',uid,'messages'));
 for(let from=0;from<all.docs.length;from+=400){const batch=writeBatch(db);all.docs.slice(from,from+400).forEach(d=>batch.delete(d.ref));await batch.commit()}
 const last=writeBatch(db);last.delete(doc(db,'supportChats',uid));await last.commit();
}
