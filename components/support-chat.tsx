'use client';
// «Чат с оператором» in the Profile.
import {useEffect,useRef,useState} from 'react';
import {useMyChat,MAX_MESSAGE} from '@/lib/support-chat';

const time=(at:number)=>new Date(at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});

export default function SupportChat({open,name,contact}:{open:boolean;name:string;contact:string}){
 const {ready,messages,failed,send}=useMyChat(open);
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const end=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(open&&messages.length)end.current?.scrollIntoView({block:'end'})},[open,messages.length]);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy||!text.trim())return;
  setBusy(true);setError('');
  try{await send(text,name,contact);setText('')}catch{setError('Не удалось отправить. Проверьте интернет и повторите.')}
  finally{setBusy(false)}
 }
 return <div className="cv-chat">
  <p className="cv-hint">Напишите свой вопрос — оператор ответит здесь. Он увидит ваше сообщение{name?', имя и контакт аккаунта':''}.</p>
  {failed&&<p className="cv-hint cv-bad" role="alert">Чат сейчас недоступен. Проверьте интернет и откройте его снова.</p>}
  <div className="cv-chat-list" aria-live="polite">
   {messages.map(m=><div key={m.id} className={'cv-msg '+m.from}><p data-keep="">{m.text}</p><small>{m.from==='operator'?'Оператор · ':''}{time(m.at)}</small></div>)}
   <div ref={end}/>
  </div>
  {error&&<p className="cv-hint cv-bad" role="alert">{error}</p>}
  <form className="cv-chat-form" onSubmit={submit}>
   <textarea value={text} onChange={e=>setText(e.target.value)} maxLength={MAX_MESSAGE} rows={2} placeholder="Сообщение" aria-label="Сообщение оператору"/>
   <button className="cv-btn primary" disabled={!ready||busy||!text.trim()}>{busy?'…':'Отправить'}</button>
  </form>
 </div>;
}
