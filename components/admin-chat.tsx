'use client';
// The administrator's side of «Чат с оператором».
import {useEffect,useRef,useState} from 'react';
import {useChatMessages,replyToChat,deleteChat,MAX_MESSAGE,type Chat} from '@/lib/support-chat';

const time=(at:number)=>new Date(at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});

export default function AdminChat({chats}:{chats:Chat[]}){
 const [uid,setUid]=useState('');
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[asking,setAsking]=useState(false);
 const messages=useChatMessages(uid);
 const chat=chats.find(c=>c.uid===uid);
 const end=useRef<HTMLDivElement>(null);
 useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages.length]);
 useEffect(()=>{setText('');setError('');setAsking(false)},[uid]);
 async function act(task:()=>Promise<void>,done:()=>void){
  if(busy)return;setBusy(true);setError('');
  try{await task();done()}catch(e){setError(e instanceof Error?e.message:'Не удалось отправить')}
  finally{setBusy(false)}
 }
 if(!chat)return <div className="admin-list">
  {chats.map(c=><button type="button" key={c.uid} className="admin-list-item admin-chat-item" onClick={()=>setUid(c.uid)}>
   <span><strong>{c.name}{c.lastFrom==='user'&&<b>ждёт ответа</b>}</strong><small>{c.last}</small><small>{[c.contact,time(c.updatedAt)].filter(Boolean).join(' · ')}</small></span>
  </button>)}
  {!chats.length&&<p className="admin-help">Сообщений пока нет.</p>}
 </div>;
 return <div className="admin-form admin-chat">
  <button type="button" className="admin-button" onClick={()=>setUid('')}>← Все чаты</button>
  <div><strong>{chat.name}</strong><small>{chat.contact||'Без аккаунта'}</small></div>
  <div className="admin-chat-list">
   {messages.map(m=><div key={m.id} className={'admin-msg '+m.from}><p>{m.text}</p><small>{time(m.at)}</small></div>)}
   <div ref={end}/>
  </div>
  <form onSubmit={e=>{e.preventDefault();void act(()=>replyToChat(uid,text),()=>setText(''))}}>
   <label>Ответ<textarea value={text} onChange={e=>setText(e.target.value)} maxLength={MAX_MESSAGE} rows={3}/></label>
   <button className="admin-button primary" disabled={busy||!text.trim()}>Ответить</button>
  </form>
  {error&&<p className="admin-help" role="alert">{error}</p>}
  {asking?<div className="admin-delete-confirm"><p>Удалить переписку? Действие нельзя отменить.</p><div className="admin-row"><button type="button" className="admin-button danger" disabled={busy} onClick={()=>void act(()=>deleteChat(uid),()=>setUid(''))}>Да, удалить</button><button type="button" className="admin-button" onClick={()=>setAsking(false)}>Отмена</button></div></div>
  :<button type="button" className="admin-button danger subtle" onClick={()=>setAsking(true)}>Удалить переписку</button>}
 </div>;
}
