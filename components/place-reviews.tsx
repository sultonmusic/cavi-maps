// Ratings of a place in its card. Stars count at once for everyone; written reviews wait for the admin.
// The author of a review can change or delete it; a changed one is checked again.
import {useState} from 'react';
import {useUser} from '@/lib/user-auth';
import type {Review} from '@/lib/live-store';

const stars=(n:number)=>'★'.repeat(n)+'☆'.repeat(5-n);
const plain=(text:string)=>!!text.trim()&&!/[<>]/.test(text);

function Own({review,onEdit,onDelete}:{review:Review;onEdit:(id:string,text:string,rating:number)=>Promise<unknown>;onDelete:(id:string)=>Promise<unknown>}){
 const [draft,setDraft]=useState<{text:string;rating:number}|null>(null),[sure,setSure]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const run=async(work:()=>Promise<unknown>,done?:()=>void)=>{if(busy)return;setBusy(true);setNote('');try{await work();done?.()}catch{setNote('Не удалось. Проверьте интернет и повторите.')}finally{setBusy(false)}};
 return <article className="cv-rv">
  <header><b>Ваш отзыв{review.status==='pending'?' — на проверке':review.status==='rejected'?' — не опубликован':''}</b><span aria-label={`${review.rating} из 5`}>{stars(review.rating)}</span></header>
  {draft?<form onSubmit={e=>{e.preventDefault();if(!plain(draft.text)){setNote('Напишите отзыв обычным текстом.');return}void run(()=>onEdit(review.id,draft.text.trim(),draft.rating),()=>setDraft(null))}}>
   <div className="cv-rv-stars" role="radiogroup" aria-label="Оценка отзыва">{[1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={draft.rating===n} aria-label={`${n} из 5`} className={n<=draft.rating?'on':''} onClick={()=>setDraft({...draft,rating:n})}>★</button>)}</div>
   <textarea value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})} maxLength={2000} rows={3} aria-label="Текст отзыва"/>
   <div className="cv-rv-acts"><button type="submit" disabled={busy||!draft.text.trim()}>{busy?'Сохраняем…':'Сохранить'}</button><button type="button" onClick={()=>setDraft(null)}>Отмена</button></div>
  </form>:<><p>{review.text}</p><small>{new Date(review.createdAt).toLocaleDateString('ru-RU')}</small>
   <div className="cv-rv-acts"><button type="button" onClick={()=>{setSure(false);setDraft({text:review.text,rating:review.rating})}}>Изменить</button>
    <button type="button" className="danger" disabled={busy} onClick={()=>{if(!sure){setSure(true);return}void run(()=>onDelete(review.id))}}>{sure?'Точно удалить?':'Удалить'}</button></div></>}
  {note&&<p className="cv-rv-note" role="status">{note}</p>}
 </article>;
}

export default function PlaceReviews({mine,reviews,uid,onRate,onComment,onEdit,onDelete,onSignIn}:{place:string;mine:number;reviews:Review[];uid:string;onRate:(rating:number)=>Promise<unknown>;onComment:(name:string,text:string,rating:number)=>Promise<unknown>;onEdit:(id:string,text:string,rating:number)=>Promise<unknown>;onDelete:(id:string)=>Promise<unknown>;onSignIn:()=>void}){
 const {user}=useUser();
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const own=user?reviews.filter(r=>r.authorUid===uid):[],others=reviews.filter(r=>!own.includes(r)&&r.status==='approved');
 const failed=()=>setNote('Не удалось отправить. Проверьте интернет и повторите.');
 const rate=(n:number)=>{setNote('');onRate(n).catch(failed)};
 async function send(e:React.FormEvent){e.preventDefault();if(!user||busy)return;
  if(!mine){setNote('Сначала поставьте оценку звёздами.');return}
  if(!plain(text)){setNote('Напишите отзыв обычным текстом.');return}
  setBusy(true);setNote('');
  try{await onComment((user.displayName||'Пользователь').replace(/[<>]/g,'').slice(0,100)||'Пользователь',text.trim(),mine);setText('');setNote('Спасибо! Отзыв появится после проверки.')}catch{failed()}finally{setBusy(false)}}
 return <>
  <b className="cv-block-h">Отзывы</b>
  {user===null&&<><p className="cv-rv-note">Войдите, чтобы поставить оценку и написать отзыв.</p><button type="button" className="cv-rv-send" onClick={onSignIn}>Войти</button></>}
  {user&&<form onSubmit={send}>
   <div className="cv-rv-stars" role="radiogroup" aria-label="Ваша оценка">{[1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={mine===n} aria-label={`${n} из 5`} className={n<=mine?'on':''} onClick={()=>rate(n)}>★</button>)}</div>
   <textarea onFocus={e=>{const form=e.currentTarget.form;window.setTimeout(()=>form?.scrollIntoView({block:'center',behavior:'smooth'}),300)}} value={text} onChange={e=>setText(e.target.value)} maxLength={2000} rows={3} placeholder="Расскажите об этом месте" aria-label="Текст отзыва"/>
   <button className="cv-rv-send" disabled={busy||!text.trim()}>{busy?'Отправляем…':'Отправить отзыв'}</button>
  </form>}
  {note&&<p className="cv-rv-note" role="status">{note}</p>}
  {own.map(r=><Own key={r.id} review={r} onEdit={onEdit} onDelete={onDelete}/>)}
  {others.map(r=><article className="cv-rv" key={r.id}><header><b>{r.name}</b><span aria-label={`${r.rating} из 5`}>{stars(r.rating)}</span></header><p>{r.text}</p><small>{new Date(r.createdAt).toLocaleDateString('ru-RU')}</small></article>)}
  {!others.length&&!own.length&&<p className="cv-rv-note">Текстовых отзывов пока нет.</p>}
 </>
}
