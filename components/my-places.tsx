'use client';
// «Мои места»: home, work, favourites and history in one tab, for a guest too. Everything is kept
// on this device (lib/profile-store.ts).
import {useEffect,useState} from 'react';
import Icon from '@/components/cv-icons';
import {placeTitle,placeKind,placeAddress,RemoveAddress} from '@/components/profile-page';
import {recentPlaces,recentRoutes,clearHistory,homePlace,setHomePlace,onProfileChange,type HomeSlot,type StoredPlace} from '@/lib/profile-store';
import type {SearchPlace} from '@/lib/place-search';

type Props={
 open:boolean;
 /** Ids of the favourites, oldest first. */
 saved:string[];placeById(id:string):SearchPlace|undefined;
 onOpenPlace(p:SearchPlace):void;onRoute(p:SearchPlace):void;onToggleSaved(p:SearchPlace):void;onPickHome(slot:HomeSlot):void;
};
const read=()=>({home:homePlace('home'),work:homePlace('work'),places:recentPlaces(),routes:recentRoutes()});

export default function MyPlaces({open,saved,placeById,onOpenPlace,onRoute,onToggleSaved,onPickHome}:Props){
 const [snap,setSnap]=useState(read);
 const [tab,setTab]=useState<'saved'|'history'>('saved');
 useEffect(()=>onProfileChange(()=>setSnap(read())),[]);
 useEffect(()=>{if(open)setSnap(read())},[open]);
 // The map's current name for a stored place, at the point the reader chose.
 const fresh=(p:SearchPlace):SearchPlace=>{const now=placeById(p.id);if(!now)return p;return p.id.startsWith('business:')?now:{...p,tags:now.tags}};
 const favourites=saved.slice().reverse().map(id=>placeById(id)).filter((p):p is SearchPlace=>!!p);
 // Places opened and places a route was built to, newest first, each once.
 const history=[...snap.places.map(p=>({p:p as SearchPlace,at:p.at})),...snap.routes.map(r=>({p:r.to,at:r.at}))]
  .sort((a,b)=>b.at-a.at).filter((x,i,all)=>all.findIndex(y=>y.p.id===x.p.id)===i).map(x=>x.p);

 function tile(slot:HomeSlot,icon:string,title:string,p:StoredPlace|null){
  if(!p)return <button type="button" className="cv-tile" onClick={()=>onPickHome(slot)}><span className="pt-ic"><Icon name={icon} size={18}/></span><b>{title}</b><small className="blue">Указать</small></button>;
  return <div className="cv-tile">
   <button type="button" className="cv-tile-main" onClick={()=>onOpenPlace(fresh(p))}><span className="pt-ic"><Icon name={icon} size={18}/></span><b>{title}</b><small>{placeTitle(p)}</small></button>
   <span className="cv-tile-acts"><button type="button" onClick={()=>onRoute(fresh(p))}>Маршрут</button><RemoveAddress title={title} onRemove={()=>setHomePlace(slot,null)}/></span>
  </div>;
 }
 const row=(p:SearchPlace,favourite:boolean)=><div className="cv-row cv-mine" key={p.id}>
  <button type="button" className="tx" onClick={()=>onOpenPlace(fresh(p))}><b>{placeTitle(p)}</b><small>{[placeKind(p),placeAddress(p)].filter(Boolean).join(' · ')}</small></button>
  <button type="button" className="cv-pill soft" onClick={()=>onRoute(fresh(p))}>Маршрут</button>
  {favourite&&<button type="button" className="cv-mine-x" aria-label={`Убрать «${placeTitle(p)}» из избранного`} onClick={()=>onToggleSaved(p)}><Icon name="x" size={16}/></button>}
 </div>;
 const list=tab==='saved'?favourites:history;

 return <section className={'cv-page'+(open?' on':'')} aria-hidden={!open} aria-label="Мои места">
  <div className="cv-pf-head"><h1>Мои места</h1></div>
  <div className="cv-page-in">
   <div className="cv-tiles">{tile('home','home','Дом',snap.home)}{tile('work','work','Работа',snap.work)}</div>
   <div className="cv-group cv-gap12"><div className="cv-seg" role="tablist">
    <button type="button" role="tab" aria-selected={tab==='saved'} className={tab==='saved'?'on':''} onClick={()=>setTab('saved')}>Избранное · {favourites.length}</button>
    <button type="button" role="tab" aria-selected={tab==='history'} className={tab==='history'?'on':''} onClick={()=>setTab('history')}>История · {history.length}</button>
   </div></div>
   {list.length?<div className="cv-group cv-gap12">{list.map(p=>row(p,tab==='saved'))}</div>
   :<p className="cv-hint">{tab==='saved'?'Сохраняйте места кнопкой «Сохранить» в карточке места.':'Здесь появятся места, которые вы открывали.'}</p>}
   {tab==='history'&&history.length>0&&<div className="cv-group cv-gap12"><button type="button" className="cv-row danger" onClick={()=>clearHistory()}><span className="ic"><Icon name="trash" size={18}/></span><span className="tx"><b>Очистить историю</b></span></button></div>}
  </div>
 </section>;
}
