// Ratings of a place in its card. Stars count at once for everyone; written reviews wait for the admin.
import {useState} from 'react';
import {useUser} from '@/lib/user-auth';
import type {Review} from '@/lib/live-store';

export default function PlaceReviews({place,mine,reviews,onRate,onComment,onSignIn}:{place:string;mine:number;reviews:Review[];onRate:(rating:number)=>Promise<unknown>;onComment:(name:string,text:string,rating:number)=>Promise<unknown>;onSignIn:()=>void}){
 const {user}=useUser();
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 // A sent review is not shown to others until checked: its author still sees it waiting on this phone.
 const waitingKey=user?`cavi:review-waiting:${user.uid}:${place}`:'';
 let waiting='';try{waiting=waitingKey?localStorage.getItem(waitingKey)||'':''}catch{}
 if(reviews.some(r=>r.text===waiting))waiting='';
 const failed=()=>setNote('Не удалось отправить. Проверьте интернет и повторите.');
 const rate=(n:number)=>{setNote('');onRate(n).catch(failed)};
 async function send(e:React.FormEvent){e.preventDefault();if(!user||busy)return;
  if(!mine){setNote('Сначала поставьте оценку звёздами.');return}
  if(!text.trim()||/[<>]/.test(text)){setNote('Напишите отзыв обычным текстом.');return}
  setBusy(true);setNote('');
  try{await onComment((user.displayName||'Пользователь').replace(/[<>]/g,'').slice(0,100)||'Пользователь',text.trim(),mine);try{localStorage.setItem(waitingKey,text.trim())}catch{}setText('');setNote('Спасибо! Отзыв появится после проверки.')}catch{failed()}finally{setBusy(false)}}
 return <>
  <b className="cv-block-h">Отзывы</b>
  {user===null&&<><p className="cv-rv-note">Войдите, чтобы поставить оценку и написать отзыв.</p><button type="button" className="cv-rv-send" onClick={onSignIn}>Войти</button></>}
  {user&&<form onSubmit={send}>
   <div className="cv-rv-stars" role="radiogroup" aria-label="Ваша оценка">{[1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={mine===n} aria-label={`${n} из 5`} className={n<=mine?'on':''} onClick={()=>rate(n)}>★</button>)}</div>
   <textarea onFocus={e=>{const form=e.currentTarget.form;window.setTimeout(()=>form?.scrollIntoView({block:'center',behavior:'smooth'}),300)}} value={text} onChange={e=>setText(e.target.value)} maxLength={2000} rows={3} placeholder="Расскажите об этом месте" aria-label="Текст отзыва"/>
   <button className="cv-rv-send" disabled={busy||!text.trim()}>{busy?'Отправляем…':'Отправить отзыв'}</button>
  </form>}
  {note&&<p className="cv-rv-note" role="status">{note}</p>}
  {waiting&&<article className="cv-rv"><header><b>Ваш отзыв — на проверке</b></header><p>{waiting}</p></article>}
  {reviews.map(r=><article className="cv-rv" key={r.id}><header><b>{r.name}</b><span aria-label={`${r.rating} из 5`}>{'★'.repeat(r.rating)}{'☆'.repeat(5-r.rating)}</span></header><p>{r.text}</p><small>{new Date(r.createdAt).toLocaleDateString('ru-RU')}</small></article>)}
  {!reviews.length&&!waiting&&<p className="cv-rv-note">Текстовых отзывов пока нет.</p>}
 </>
}
