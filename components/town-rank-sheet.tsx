// What the «№1» beside a town's name means: a small sheet over a quarter of the screen that pulls up to the whole of it.
import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useBackLayer} from '@/lib/back';
import {OFFICIAL_DATE,FIRST_YEAR,type TownRank} from '@/lib/town-rank';

const day=(at:number)=>new Date(at).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});

export default function TownRankSheet({name,info,close}:{name:string;info:TownRank;close:()=>void}){
 const [full,setFull]=useState(false),[history,setHistory]=useState(false),from=useRef<number|null>(null);
 useBackLayer(true,close);
 const {town,official}=info;
 return createPortal(<div className="cv-rank-layer" onClick={e=>{if(e.target===e.currentTarget)close()}} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close()}}>
  <section className={'cv-rank-sheet'+(full?' full':'')} role="dialog" aria-modal="true" aria-label="О рейтинге">
   <button type="button" autoFocus className="cv-rank-grip" aria-label={full?'Свернуть':'Развернуть'}
    onPointerDown={e=>{from.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId)}}
    onPointerUp={e=>{const start=from.current;from.current=null;if(start===null)return;const moved=e.clientY-start;if(moved<-30)setFull(true);else if(moved>60){if(full)setFull(false);else close()}else setFull(!full)}}
    onClick={e=>{if(e.detail===0)setFull(!full)}}/>
   <div className="cv-rank-body">
    <h3>№{info.rank} · {name}</h3>
    <p>Место в топ-10 городов и сёл Cavi Maps.</p>
    <dl>
     <dt>Откуда</dt><dd>Из оценок и отзывов людей на этой карте.</dd>
     <dt>Когда присвоено</dt><dd>{official?`${day(official.at)} — рейтинг ${official.year} года.`:`Пока предварительно, на сегодня. Первый официальный рейтинг — ${OFFICIAL_DATE(FIRST_YEAR)}.`}</dd>
     <dt>Сейчас в расчёте</dt><dd>Средняя оценка {town.average.toFixed(1)} из 5 · оценок: {town.votes} · отзывов: {town.reviews}</dd>
     <dt>Как считается</dt><dd>Учитываются средняя оценка, число оценок, письменные отзывы и активность за последние 30 дней. Пока оценок мало, средняя сдвигается к 3,5, чтобы одна пятёрка не обгоняла много оценок. Города с низкой оценкой в список не входят.</dd>
     <dt>Когда обновляется</dt><dd>Один раз в год: с 1 по 5 декабря идёт подсчёт, с 6 декабря назначаются новые места.</dd>
    </dl>
    <button type="button" className="cv-rank-more" aria-expanded={history} onClick={()=>{setHistory(!history);setFull(true)}}>{history?'Скрыть историю':'История рейтинга'}</button>
    {history&&(info.history.length?info.history.map(list=><div className="cv-rank-year" key={list.year}><b>{list.year}</b><small>присвоено {day(list.at)}</small>
      <ol>{list.places.map(p=><li key={p.key} className={p.key===town.key?'on':''}><span>№{p.rank}</span>{p.name}<em>{p.average.toFixed(1)}★ · {p.votes}</em></li>)}</ol></div>)
     :<p className="cv-rank-empty">Истории пока нет: она начнётся {OFFICIAL_DATE(FIRST_YEAR)}. Здесь будет видно, какой город получил первое место и кто был дальше в каждом году.</p>)}
   </div>
  </section>
 </div>,document.body);
}
